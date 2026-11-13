// @axis twin-agent-axis@1 surface channel
import { createHash } from "node:crypto";
import { DateTime } from "luxon";
import { ThreadType } from "zca-js";
import { MESSENGER } from "../channel-hook/channel-store.js";
import { listAccountsOfTenant } from "../config/account-store.js";
import { env } from "../config/env.js";
import { botTimeZone } from "../config/runtime-tuning-settings.js";
import { appendMessage } from "../conversation/history-store.js";
import { getDb, nowIso } from "../db/index.js";
import { deliverProactively } from "../scheduler/proactive-send-queue.js";
import { createLogger } from "../shared/logger.js";
import { claimOutbound, completeOutbound, failOutbound } from "../wp-surface/outbound-idempotency-store.js";
import { wpRuntime } from "../wp-surface/runtime.js";
import { dinhDangNeuBat } from "../zalo/prepare-outgoing-text.js";
import { sendScheduledReplyInParts } from "../zalo/send-reply-in-parts.js";
import { composioEnabled } from "./composio-client.js";
import { bizcityCountPollsSince, bizcityListComposioPages, type ComposioPage } from "./composio-store.js";

const log = createLogger("composio-report");

/**
 * PHASE-0.114 S114-R1..R5 — the DAILY FANPAGE REPORT: once a day, at the hour the owner chose (default 20:00 bot time), the cell sends the owner's
 * Zalo ONE message with one block per selected page. The owner changes the hour or cancels it from the setup screen (site) or by chatting
 * (`connected_apps_report`), so the report is never a thing that cannot be switched off.
 *
 *   - numbers only from the cell's own trail: `channel_turn_trace` (customers, turns, replied / handed to a person / failed) and `composio_actions`
 *     (public comment replies, drafts waiting, refused sends). No money and no token amount (R-ACTIVITY: activity, not cost) — the one "cost" line is
 *     how many times the cell asked Composio, which the owner needs to see the daily cap coming.
 *   - one report per bot-time day per tenant (`composio_report.last_day` + the outbound idempotency claim): a restart or a second cell never repeats it.
 *   - it goes to the account OWNER's 1-1 Zalo thread through the same proactive queue as every other proactive message (the daily proactive cap applies).
 *   - a report that could not be delivered is retried every 5 minutes until 3 hours after the chosen hour, then dropped (a 11 pm "daily" report at 2 am is noise).
 *   - never throws.
 */
// [2026-10-16 10:57 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-R1

export type ReportSettings = { enabled: boolean; hour: number; custom: boolean; lastDay: string; defaultHour: number };

const WINDOW_MS = 24 * 3600_000;
const RETRY_MS = 5 * 60_000;
const LATE_MINUTES = 180;

type Row = { enabled: number; hour: number; last_day: string };

export async function bizcityGetReportSettings(tenantId: number): Promise<ReportSettings> {
  const r = await getDb().get<Row>("SELECT enabled, hour, last_day FROM composio_report WHERE tenant_id = ?", [tenantId]);
  if (!r) return { enabled: env.COMPOSIO_REPORT === "on", hour: env.COMPOSIO_REPORT_HOUR, custom: false, lastDay: "", defaultHour: env.COMPOSIO_REPORT_HOUR };
  return { enabled: Number(r.enabled) === 1 && env.COMPOSIO_REPORT === "on", hour: Number(r.hour), custom: true, lastDay: r.last_day, defaultHour: env.COMPOSIO_REPORT_HOUR };
}

/** the owner's choice; `hour: null` = back to the cell default. The off switch of the cell (COMPOSIO_REPORT=off) still wins at read time. */
export async function bizcitySetReportSettings(tenantId: number, patch: { enabled?: boolean; hour?: number | null }, actor: string): Promise<ReportSettings> {
  const db = getDb();
  const cur = await db.get<Row>("SELECT enabled, hour, last_day FROM composio_report WHERE tenant_id = ?", [tenantId]);
  const enabled = patch.enabled ?? (cur ? Number(cur.enabled) === 1 : true);
  const hour = patch.hour === undefined ? (cur ? Number(cur.hour) : env.COMPOSIO_REPORT_HOUR) : (patch.hour ?? env.COMPOSIO_REPORT_HOUR);
  if (cur) await db.run("UPDATE composio_report SET enabled = ?, hour = ?, updated_by = ?, updated_at = ? WHERE tenant_id = ?", [enabled ? 1 : 0, hour, actor.slice(0, 64), nowIso(), tenantId]);
  else await db.run("INSERT INTO composio_report (tenant_id, enabled, hour, last_day, updated_by, updated_at) VALUES (?, ?, ?, '', ?, ?)", [tenantId, enabled ? 1 : 0, hour, actor.slice(0, 64), nowIso()]);
  return bizcityGetReportSettings(tenantId);
}

async function markDay(tenantId: number, day: string): Promise<void> {
  const db = getDb();
  const r = await db.run("UPDATE composio_report SET last_day = ? WHERE tenant_id = ?", [day, tenantId]);
  if (r.changes === 0) await db.run("INSERT INTO composio_report (tenant_id, enabled, hour, last_day, updated_by, updated_at) VALUES (?, 1, ?, ?, '', ?)", [tenantId, env.COMPOSIO_REPORT_HOUR, day, nowIso()]);
}

export type PageReport = {
  pageId: string;
  pageName: string;
  mode: ComposioPage["automationMode"];
  customers: number;
  messages: number;
  replied: number;
  drafted: number;
  handoff: number;
  failed: number;
  topHandoff: string;
  commentsReplied: number;
  sendsRefused: number;
  draftsWaiting: number;
};

/** one page's numbers for [sinceIso, untilIso) — from the cell's own trail only */
export async function bizcityBuildPageReport(tenantId: number, page: ComposioPage, sinceIso: string, untilIso: string): Promise<PageReport> {
  const db = getDb();
  const turns = await db.all<{ customer: string; msgs: number; result: string }>(
    "SELECT customer, msgs, result FROM channel_turn_trace WHERE tenant_id = ? AND platform = ? AND channel_ref = ? AND created_at >= ? AND created_at < ?",
    [tenantId, MESSENGER, page.pageId, sinceIso, untilIso],
  );
  const handoffs = new Map<string, number>();
  let replied = 0;
  let drafted = 0;
  let failed = 0;
  let handoff = 0;
  for (const t of turns) {
    if (t.result === "replied") replied++;
    else if (t.result === "drafted") drafted++;
    else if (t.result.startsWith("handoff:")) {
      handoff++;
      handoffs.set(t.result.slice(8), (handoffs.get(t.result.slice(8)) ?? 0) + 1);
    } else if (t.result.startsWith("skipped:")) {
      /* a page switched to manual: nothing was promised to the customer */
    } else failed++;
  }
  const acts = await db.all<{ kind: string; status: string; n: number }>(
    "SELECT kind, status, COUNT(*) AS n FROM composio_actions WHERE tenant_id = ? AND page_id = ? AND created_at >= ? AND created_at < ? GROUP BY kind, status",
    [tenantId, page.pageId, sinceIso, untilIso],
  );
  const n = (kind: string, status: string): number => Number(acts.find((a) => a.kind === kind && a.status === status)?.n ?? 0);
  const waiting = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM composio_actions WHERE tenant_id = ? AND page_id = ? AND status = 'pending'", [tenantId, page.pageId]);
  const top = [...handoffs.entries()].sort((a, b) => b[1] - a[1])[0];
  return {
    pageId: page.pageId,
    pageName: page.pageName,
    mode: page.automationMode,
    customers: new Set(turns.map((t) => t.customer)).size,
    messages: turns.reduce((s, t) => s + Math.max(1, Number(t.msgs)), 0),
    replied,
    drafted,
    handoff,
    failed,
    topHandoff: top ? top[0] : "",
    commentsReplied: n("facebook.reply_comment", "sent"),
    sendsRefused: n("facebook.send_message", "failed") + n("facebook.reply_comment", "failed"),
    draftsWaiting: Number(waiting?.n ?? 0),
  };
}

const MODE_LABEL: Record<ComposioPage["automationMode"], string> = { manual: "chưa bật trả lời", assisted: "tự soạn nháp", auto: "tự trả lời" };

/** the Zalo text: one block per page, plain words, no money / token amount */
export function bizcityFormatReport(blocks: readonly PageReport[], o: { untilLabel: string; polls: number; pollCap: number; hour: number }): string {
  const out: string[] = [`Báo cáo Fanpage — 24 giờ đến ${o.untilLabel}`];
  for (const b of blocks) {
    const quiet = b.messages === 0 && b.commentsReplied === 0 && b.draftsWaiting === 0 && b.sendsRefused === 0;
    out.push("", `Fanpage "${b.pageName || b.pageId}" (${MODE_LABEL[b.mode]})`);
    if (quiet) {
      out.push("- Không có khách nhắn mới.");
      continue;
    }
    out.push(`- Khách nhắn: ${b.customers} người, ${b.messages} tin`);
    const parts = [`bot đã trả lời ${b.replied} lượt`];
    if (b.drafted > 0) parts.push(`soạn nháp ${b.drafted}`);
    out.push(`- ${parts.join(" · ")}`);
    if (b.handoff > 0) out.push(`- Cần người xem: ${b.handoff} lượt${b.topHandoff ? ` (lý do hay gặp: ${b.topHandoff})` : ""}`);
    if (b.failed > 0) out.push(`- Lỗi chưa trả lời được: ${b.failed} lượt`);
    if (b.commentsReplied > 0) out.push(`- Bình luận đã trả lời: ${b.commentsReplied}`);
    if (b.sendsRefused > 0) out.push(`- Tin / bình luận Facebook từ chối gửi: ${b.sendsRefused}`);
    if (b.draftsWaiting > 0) out.push(`- Nháp đang chờ duyệt: ${b.draftsWaiting}`);
  }
  out.push("", `Số lần cell hỏi Composio hôm nay: ${o.polls}/${o.pollCap}.`);
  out.push(`Đổi giờ hoặc hủy: nhắn "đổi giờ báo cáo Fanpage 21h" hoặc "hủy báo cáo Fanpage" (đang gửi lúc ${o.hour}h hằng ngày).`);
  return out.join("\n");
}

export type ReportDeps = {
  /** tests: deliver the text instead of Zalo; returns "sent" or the reason it was not */
  send?: (tenantId: number, text: string, key: string) => Promise<"sent" | string>;
  tz?: string;
};

const sha = (s: string): string => createHash("sha256").update(s).digest("hex");

/**
 * the real delivery: the 1-1 thread of the owner of a connected Zalo account of this tenant.
 * [2026-10-18 07:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.122 S122-B5 — exported; `pick` narrows the accounts (the small-win note goes only to the number whose owner IS the person who connected)
 */
export async function sendToOwner(tenantId: number, text: string, key: string, pick?: (acc: Awaited<ReturnType<typeof listAccountsOfTenant>>[number]) => boolean, via = "composio_report"): Promise<"sent" | string> {
  const accounts = (await listAccountsOfTenant(tenantId)).filter((a) => a.status === "connected" && (a.ownerUserId ?? "").trim() !== "" && (!pick || pick(a)));
  if (accounts.length === 0) return "no_owner_account";
  for (const acc of accounts) {
    const ownerUid = (acc.ownerUserId ?? "").trim();
    const api = wpRuntime().getRunningAccountApi(acc.id);
    if (!api) continue;
    const claim = await claimOutbound(tenantId, acc.id, key, sha(text));
    if (claim.status === "replayed") return "sent"; // already delivered (a restart between send and mark)
    if (claim.status !== "claimed") return "in_progress";
    const threadKey = `${acc.id}:${ownerUid}`;
    try {
      const sent = await deliverProactively(threadKey, async () => {
        const { text: body, styles } = dinhDangNeuBat(text);
        const s = await sendScheduledReplyInParts({ api, threadKey, threadId: ownerUid, threadType: ThreadType.User }, body, styles);
        if (s.deliveredText) await appendMessage(acc.id, ownerUid, { role: "assistant", content: s.deliveredText }).catch(() => undefined);
        return s;
      });
      if (sent.deliveredText) {
        await completeOutbound(claim.id, { ok: true, via });
        return "sent";
      }
      await failOutbound(claim.id);
      return "not_delivered";
    } catch (err) {
      await failOutbound(claim.id);
      log.warn({ tenantId, err: String((err as Error)?.message ?? err).slice(0, 120) }, "gửi báo cáo Fanpage cho chủ lỗi");
      return "send_failed";
    }
  }
  return "account_offline";
}

/** builds the text for the 24 hours that end at `now` */
export async function bizcityComposeReport(tenantId: number, now: Date, hour: number, tz: string): Promise<{ text: string; pages: number } | null> {
  const pages = await bizcityListComposioPages(tenantId);
  if (pages.length === 0) return null;
  const until = now.toISOString();
  const since = new Date(now.getTime() - WINDOW_MS).toISOString();
  const blocks: PageReport[] = [];
  for (const p of pages) blocks.push(await bizcityBuildPageReport(tenantId, p, since, until));
  const polls = await bizcityCountPollsSince(tenantId, DateTime.fromJSDate(now, { zone: "utc" }).startOf("day").toISO() ?? since);
  const untilLabel = DateTime.fromJSDate(now, { zone: tz }).toFormat("HH:mm dd/MM");
  return { text: bizcityFormatReport(blocks, { untilLabel, polls, pollCap: env.COMPOSIO_POLL_DAILY_MAX, hour }), pages: pages.length };
}

/** "Gửi thử ngay" — the same report, now, without touching the daily mark */
export async function bizcityReportNow(tenantId: number, now: Date = new Date(), deps: ReportDeps = {}): Promise<{ sent: boolean; reason: string }> {
  try {
    const s = await bizcityGetReportSettings(tenantId);
    const rep = await bizcityComposeReport(tenantId, now, s.hour, deps.tz ?? botTimeZone());
    if (!rep) return { sent: false, reason: "no_pages" };
    const r = await (deps.send ?? sendToOwner)(tenantId, rep.text, `cr-now:${Math.floor(now.getTime() / 60_000)}`);
    return { sent: r === "sent", reason: r === "sent" ? "" : r };
  } catch (err) {
    log.warn({ tenantId, err: String((err as Error)?.message ?? err).slice(0, 120) }, "báo cáo Fanpage: gửi thử lỗi");
    return { sent: false, reason: "error" };
  }
}

const nextTry = new Map<number, number>();
export function bizcityResetReportRetry(): void {
  nextTry.clear();
}

/** one beat: every tenant whose chosen hour has come and that has not been reported today */
export async function bizcityReportTick(now: Date = new Date(), deps: ReportDeps = {}): Promise<{ sent: number; failed: number }> {
  const res = { sent: 0, failed: 0 };
  if (env.COMPOSIO_REPORT !== "on") return res;
  const tz = deps.tz ?? botTimeZone();
  const tenants = await getDb().all<{ tenant_id: number }>("SELECT DISTINCT tenant_id FROM composio_pages");
  for (const t of tenants) {
    const tenantId = Number(t.tenant_id);
    try {
      const s = await bizcityGetReportSettings(tenantId);
      if (!s.enabled) continue;
      const local = DateTime.fromJSDate(now, { zone: tz });
      const day = local.toFormat("yyyy-MM-dd");
      const minutes = local.hour * 60 + local.minute;
      if (s.lastDay === day || minutes < s.hour * 60 || minutes > s.hour * 60 + LATE_MINUTES) continue;
      if ((nextTry.get(tenantId) ?? 0) > now.getTime()) continue;
      const rep = await bizcityComposeReport(tenantId, now, s.hour, tz);
      if (!rep) continue;
      const r = await (deps.send ?? sendToOwner)(tenantId, rep.text, `cr:${day}`);
      if (r === "sent") {
        await markDay(tenantId, day);
        nextTry.delete(tenantId);
        res.sent++;
      } else {
        nextTry.set(tenantId, now.getTime() + RETRY_MS);
        res.failed++;
        log.info({ tenantId, reason: r }, "báo cáo Fanpage chưa gửi được — thử lại sau 5 phút");
      }
    } catch (err) {
      log.warn({ tenantId, err: String((err as Error)?.message ?? err).slice(0, 120) }, "báo cáo Fanpage: một tenant lỗi");
    }
  }
  return res;
}

let timer: ReturnType<typeof setInterval> | undefined;

export function startComposioReport(): void {
  if (timer || !composioEnabled() || env.COMPOSIO_REPORT !== "on") return;
  timer = setInterval(() => void bizcityReportTick().catch((err) => log.error({ err }, "Báo cáo Fanpage: một nhịp hỏng")), 60_000);
  timer.unref?.();
  log.info({ hour: env.COMPOSIO_REPORT_HOUR }, "Báo cáo Fanpage hằng ngày chạy (gửi Zalo chủ, giờ mặc định theo cấu hình; chủ đổi / hủy được)");
}

export function stopComposioReport(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}
