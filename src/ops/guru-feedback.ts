/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL1 / S144-CELL3 — sổ khen / chê + bộ đếm ngày theo Guru (doc 35 C-BM2 / C-BM3, doc 30 BM-5 / BM-9) — tệp mới.
//
// ĐƯỜNG GHI (`recordGuruTurn`, gọi một lần cuối mỗi lượt Zalo / web / kênh, không bao giờ ném, không làm chậm câu trả lời):
//   • guru_id gắn LÚC GHI từ Guru đang phục vụ lượt (`meta.guru.ref` = `guru:<id>`: agent của số / của trang — channel_connections.guru_id ⇒ ensureTenantGuruAgent);
//   • bộ đếm `guru_day_counters` (tenant, ngày giờ bot, số, guru): replies + customers (khách mới hôm nay của (số, Guru)) cho lượt KHÁCH có câu trả lời thật,
//     tool_ok / tool_err cho mọi lượt do Guru đó xử lý;
//   • tin KHÁCH trong 30 phút sau một câu trả lời của Guru cùng cuộc trò chuyện (cùng người gửi) ⇒ từ điển + tín hiệu RFT (guru-feedback-detect.ts) ⇒ trúng ⇒
//     MỘT dòng audit_log `guru.feedback` detail ĐÚNG C-BM3 {v,kind,term,guru_id,account,turn_ref,day} (chỉ mã — luật audit() / R-DDV-TRACE) + praise / complaints +1.
//     actor = mã băm người gửi (`h:…` của ContactOut) — để chặn quá 3 lời khen / khách / ngày; chủ / nhân viên không bao giờ tính.
// ĐƯỜNG ĐỌC (`listGuruFeedback`, view "⑩ Khen & chê" — chỉ admin cell): đọc câu khách + câu trả lời ngay trước của Guru LÚC XEM từ kho tin sẵn có
//   (`messages`, theo `turn_ref`), che SĐT / email / số tài khoản bằng `mask()` của ops-feedback.ts. Tin đã hết hạn lưu ⇒ dòng còn số, mất chữ. Không chép chữ vào sổ.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "../config/env.js";
import { botTimeZone } from "../config/runtime-tuning-settings.js";
import { getDb, nowIso, type SqlParam } from "../db/index.js";
import { upsertSql } from "../db/sql.js";
import { dayBoundsUtc } from "../brain-core/activity/activity-rollup.js";
import { brainLogger } from "../brain-core/log.js";
import { todayKey } from "../shared/zone-time.js";
import { audit } from "../tenant/audit-log.js";
import { BUNDLED_DICT, classifyGuruFeedback, sanitizeDict, type GuruFeedbackDict, type GuruFeedbackHit, type GuruFeedbackKind } from "./guru-feedback-detect.js";
import { FEEDBACK_DAYS_MAX, mask } from "./ops-feedback.js";
import type { OpsScope } from "./ops-day.js";
import { RFT_FOLLOWUP_WINDOW_MS } from "./right-first-time.js";

const log = brainLogger("guru-feedback");

export const GURU_FEEDBACK_ACTION = "guru.feedback";
export const GURU_FEEDBACK_REVIEWED_ACTION = "guru.feedback.reviewed";
/** chỉ xét tin của khách trong 30 phút sau câu trả lời của Guru (C-BM3) — cùng cửa sổ với right-first-time@1 */
export const GURU_FEEDBACK_WINDOW_MS = RFT_FOLLOWUP_WINDOW_MS;
/** một khách tối đa 3 lời khen / ngày (C-BM3, BM-10 chống cày) */
export const PRAISE_PER_CUSTOMER_DAY = 3;
/** ≤ 20 mục `gurus` trong một gói ops-day@1 (C-BM2) */
export const OPS_GURUS_MAX = 20;

/* ───────── guru_id ───────── */

/** `guru:17` ⇒ 17; `guru:0`, rỗng, agent không phải Guru ⇒ 0 (= lượt không gắn Guru nào, C-BM2) */
export function guruIdOfRef(ref: string | null | undefined): number {
  const m = /^guru:(\d{1,15})$/.exec(String(ref ?? ""));
  return m ? Number(m[1]) : 0;
}

/* ───────── bộ đếm ngày theo Guru ───────── */

export const COUNTER_KEYS = ["replies", "customers", "praise", "complaints", "tool_ok", "tool_err"] as const;
export type CounterKey = (typeof COUNTER_KEYS)[number];
export type GuruCounters = Record<CounterKey, number>;
export type GuruDayRow = GuruCounters & { tenant_id: number; day: string; account_id: string; guru_id: number };
/** một mục `gurus` của ops-day@1 (C-BM2): chỉ số nguyên ≥ 0, không tên, không nội dung */
export type OpsGuru = GuruCounters & { guru_id: number };

const nonNeg = (n: unknown): number => {
  const v = Math.trunc(Number(n));
  return Number.isFinite(v) && v > 0 ? v : 0;
};

/** cộng dồn ở tầng SQL (`x = x + EXCLUDED.x`) — đúng dưới ghi đồng thời, không đọc-sửa-ghi */
export async function addGuruCounters(tenantId: number, day: string, accountId: string, guruId: number, delta: Partial<GuruCounters>): Promise<void> {
  const vals = COUNTER_KEYS.map((k) => nonNeg(delta[k]));
  if (vals.every((v) => v === 0)) return;
  const db = getDb();
  const sql = upsertSql(
    {
      table: "guru_day_counters",
      insert: ["tenant_id", "day", "account_id", "guru_id", ...COUNTER_KEYS, "updated_at"],
      conflict: ["tenant_id", "day", "account_id", "guru_id"],
      update: { ...Object.fromEntries(COUNTER_KEYS.map((k) => [k, `${k} + EXCLUDED.${k}`])), updated_at: "EXCLUDED.updated_at" },
    },
    db.dialect,
  );
  await db.run(sql, [tenantId, day, accountId, guruId, ...vals, nowIso()]);
}

/** các dòng bộ đếm của một ngày (một tenant, có thể một số) */
export async function guruDayRows(tenantId: number, day: string, accountId?: string): Promise<GuruDayRow[]> {
  const args: SqlParam[] = [tenantId, day];
  if (accountId) args.push(accountId);
  const rows = await getDb().all<GuruDayRow>(
    `SELECT tenant_id, day, account_id, guru_id, ${COUNTER_KEYS.join(", ")} FROM guru_day_counters WHERE tenant_id = ? AND day = ?${accountId ? " AND account_id = ?" : ""} ORDER BY guru_id LIMIT 500`,
    args,
  );
  return rows.map((r) => ({ tenant_id: Number(r.tenant_id), day: String(r.day), account_id: String(r.account_id), guru_id: Number(r.guru_id), ...Object.fromEntries(COUNTER_KEYS.map((k) => [k, nonNeg(r[k])])) }) as GuruDayRow);
}

/** THUẦN — khối `gurus` của ops-day@1: gộp theo guru_id, bỏ dòng toàn 0, nhiều câu trả lời trước, ≤ 20 mục, chỉ số nguyên */
export function gurusBlock(rows: readonly (Partial<GuruCounters> & { guru_id: number })[]): OpsGuru[] {
  const by = new Map<number, OpsGuru>();
  for (const r of rows) {
    const id = nonNeg(r.guru_id);
    const g = by.get(id) ?? { guru_id: id, replies: 0, customers: 0, praise: 0, complaints: 0, tool_ok: 0, tool_err: 0 };
    for (const k of COUNTER_KEYS) g[k] += nonNeg(r[k]);
    by.set(id, g);
  }
  return [...by.values()]
    .filter((g) => COUNTER_KEYS.some((k) => g[k] > 0))
    .sort((a, b) => b.replies - a.replies || b.tool_ok - a.tool_ok || a.guru_id - b.guru_id)
    .slice(0, OPS_GURUS_MAX);
}

/* ───────── từ điển (bản đóng gói, hoặc bản sửa ở DATA_DIR) ───────── */

const DICT_TTL_MS = 5 * 60_000;
let dictCache: { at: number; dict: GuruFeedbackDict } | null = null;

// [2026-10-28 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL4 — tên tệp + bộ đọc bản sửa dùng chung với bộ sửa từ điển (guru-feedback-dict-store.ts):
// MỘT chỗ quyết định "bản sửa ở DATA_DIR có hợp lệ không" ⇒ màn ⑩ báo đúng nguồn mà đường ghi đang dùng.
export const GURU_DICT_FILE = "guru-feedback-dict.json";
export const guruDictPath = (dir: string = dataDir): string => path.join(dir, GURU_DICT_FILE);

/** bản sửa ở DATA_DIR: không có ⇒ {present:false}; có mà hỏng / rỗng ⇒ {present:true, dict:null} (đường ghi rơi về bản đóng gói) */
export function readGuruDictOverride(dir: string = dataDir): { present: boolean; dict: GuruFeedbackDict | null } {
  const file = guruDictPath(dir);
  try {
    if (!fs.existsSync(file)) return { present: false, dict: null };
    return { present: true, dict: sanitizeDict(JSON.parse(fs.readFileSync(file, "utf8"))) };
  } catch {
    return { present: true, dict: null }; // bản sửa hỏng ⇒ bản đóng gói
  }
}

/** `<DATA_DIR>/guru-feedback-dict.json` hợp lệ thắng bản đóng gói (sửa từ điển không cần build lại); đọc lại sau 5 phút */
export function activeGuruDict(nowMs = Date.now()): GuruFeedbackDict {
  if (dictCache && nowMs - dictCache.at < DICT_TTL_MS) return dictCache.dict;
  const dict = readGuruDictOverride().dict ?? BUNDLED_DICT;
  dictCache = { at: nowMs, dict };
  return dict;
}
export function resetGuruDictCache(): void {
  dictCache = null;
}

/* ───────── đường ghi ───────── */

export type GuruTurnInput = {
  tenantId: number;
  accountId: string;
  threadId: string;
  /** id dòng agent_turns của lượt này (turn_ref) */
  turnId: number | null | undefined;
  role: string | undefined;
  /** meta.reply_kind: agent | fallback_error | silent */
  replyKind: string | undefined;
  /** meta.guru.ref của lượt (`guru:<id>`) */
  guruRef: string | undefined;
  /** ContactOut.platform_ref của người gửi (`h:…`) — mã băm, không UID */
  contactRef?: string | undefined;
  /** chữ người gửi GÕ trong lượt (không phải nội dung tệp) — chỉ đem đi so từ điển, không lưu */
  text: string;
  tools: readonly { ok: boolean }[];
  now?: Date;
  tz?: string;
};
export type GuruTurnResult = { guru_id: number; counted: boolean; new_customer: boolean; feedback: (GuruFeedbackHit & { guru_id: number }) | null; skipped?: string };

type TurnRowDb = { id: number; created_at: string; meta: string | null };
/** meta của lượt (agent_turns.meta) — hoặc detail của một dòng audit (kind / ref) — đọc lỏng, hỏng ⇒ {} */
type MetaLite = { reply_kind?: string; role?: string; guru?: { ref?: string }; contact?: { platform_ref?: string }; kind?: string; ref?: unknown };

const metaOf = (raw: string | null | undefined): MetaLite => {
  try {
    const m = raw ? (JSON.parse(raw) as unknown) : null;
    return m && typeof m === "object" ? (m as MetaLite) : {};
  } catch {
    return {};
  }
};
const REF_RE = /^[a-z]{1,3}:[0-9a-f]{4,32}$/;

/** người gửi của lượt: mã băm ContactOut, hoặc mã băm (số, cuộc trò chuyện) khi kênh không có ContactOut */
export function senderKeyOf(accountId: string, threadId: string, contactRef: string | undefined): string {
  return contactRef && REF_RE.test(contactRef) ? contactRef : `th:${createHash("sha256").update(`${accountId}|${threadId}`).digest("hex").slice(0, 16)}`;
}

/** khách này đã được Guru này (trên số này) trả lời lượt nào trước đó hôm nay chưa — đọc agent_turns của số trong ngày (index account_created) */
async function seenEarlierToday(i: GuruTurnInput, turnId: number, fromIso: string, guruRef: string): Promise<boolean> {
  const byContact = !!i.contactRef && REF_RE.test(i.contactRef);
  // cùng người = cùng mã ContactOut; lượt KHÔNG mang contact trong meta (đường web / kênh) ⇒ cùng cuộc trò chuyện (1-1) là cùng người
  const rows = await getDb().all<TurnRowDb & { thread_id: string }>(
    byContact
      ? "SELECT id, thread_id, created_at, meta FROM agent_turns WHERE account_id = ? AND created_at >= ? AND id < ? AND (meta LIKE ? OR thread_id = ?) ORDER BY id DESC LIMIT 200"
      : "SELECT id, thread_id, created_at, meta FROM agent_turns WHERE account_id = ? AND created_at >= ? AND id < ? AND thread_id = ? ORDER BY id DESC LIMIT 200",
    byContact ? [i.accountId, fromIso, turnId, `%"platform_ref":"${i.contactRef}"%`, i.threadId] : [i.accountId, fromIso, turnId, i.threadId],
  );
  return rows.some((r) => {
    const m = metaOf(r.meta);
    const same = m.contact?.platform_ref ? m.contact.platform_ref === i.contactRef : r.thread_id === i.threadId;
    return m.role === "customer" && m.reply_kind === "agent" && (m.guru?.ref ?? "") === guruRef && same;
  });
}

/** câu trả lời gần nhất của Guru cho CHÍNH người này trong cuộc trò chuyện, nếu nằm trong cửa sổ 30 phút trước lượt hiện tại */
async function guruReplyBefore(i: GuruTurnInput, turnId: number): Promise<{ turn: TurnRowDb; meta: MetaLite } | null> {
  const rows = await getDb().all<TurnRowDb>("SELECT id, created_at, meta FROM agent_turns WHERE account_id = ? AND thread_id = ? AND id <= ? ORDER BY id DESC LIMIT 12", [i.accountId, i.threadId, turnId]);
  const cur = rows.find((r) => Number(r.id) === turnId);
  const at = cur ? Date.parse(cur.created_at) : (i.now ?? new Date()).getTime();
  for (const r of rows) {
    if (Number(r.id) >= turnId) continue;
    const m = metaOf(r.meta);
    if (m.reply_kind !== "agent" || m.role !== "customer") continue;
    // trong nhóm: câu Guru trả lời NGƯỜI KHÁC không phải câu người này đang khen / chê
    if (i.contactRef && m.contact?.platform_ref && m.contact.platform_ref !== i.contactRef) continue;
    const gap = at - Date.parse(r.created_at);
    return Number.isFinite(gap) && gap >= 0 && gap <= GURU_FEEDBACK_WINDOW_MS ? { turn: r, meta: m } : null;
  }
  return null;
}

async function praiseCountToday(tenantId: number, actor: string, fromIso: string): Promise<number> {
  const rows = await getDb().all<{ detail: string }>("SELECT detail FROM audit_log WHERE tenant_id = ? AND action = ? AND actor = ? AND created_at >= ? ORDER BY id DESC LIMIT 50", [tenantId, GURU_FEEDBACK_ACTION, actor, fromIso]);
  return rows.filter((r) => metaOf(r.detail).kind === "praise").length;
}

/** detail ĐÚNG C-BM3 — chỉ mã + số (không chữ của khách) */
export function guruFeedbackDetail(o: { kind: GuruFeedbackKind; term: string; guruId: number; accountId: string; turnId: number; day: string }): Record<string, unknown> {
  return { v: 1, kind: o.kind, term: o.term, guru_id: o.guruId, account: o.accountId, turn_ref: `agent_turns:${o.turnId}`, day: o.day };
}

/**
 * Cuối mỗi lượt: bộ đếm theo Guru + (lượt khách) nhận diện khen / chê. KHÔNG BAO GIỜ ném — sổ phụ hỏng không được làm hỏng lượt đã trả lời.
 * Tenant 0 (cell không Hub) không ghi: số Guru / uy tín chỉ có nghĩa theo tenant.
 */
export async function recordGuruTurn(i: GuruTurnInput): Promise<GuruTurnResult> {
  const guruId = guruIdOfRef(i.guruRef);
  const out: GuruTurnResult = { guru_id: guruId, counted: false, new_customer: false, feedback: null };
  try {
    const turnId = Number(i.turnId);
    if (!(i.tenantId > 0) || !Number.isInteger(turnId) || turnId <= 0 || !i.accountId) return { ...out, skipped: "no_tenant_or_turn" };
    const tz = i.tz ?? botTimeZone();
    const now = i.now ?? new Date();
    const day = todayKey(tz, now);
    const { from } = dayBoundsUtc(day, tz);
    const guruRef = i.guruRef ?? "";
    const delta: Partial<GuruCounters> = {
      tool_ok: i.tools.filter((t) => t.ok).length,
      tool_err: i.tools.filter((t) => !t.ok).length,
    };
    const customer = i.role === "customer";
    if (customer && i.replyKind === "agent") {
      delta.replies = 1;
      out.new_customer = !(await seenEarlierToday(i, turnId, from, guruRef));
      if (out.new_customer) delta.customers = 1;
    }
    // khen / chê: chỉ tin của KHÁCH, trong 30 phút sau câu trả lời của Guru cho chính người đó
    if (customer && i.text.trim()) {
      const hit = classifyGuruFeedback(i.text, activeGuruDict(now.getTime()));
      const prev = hit ? await guruReplyBefore(i, turnId) : null;
      if (hit && prev) {
        const actor = senderKeyOf(i.accountId, i.threadId, i.contactRef);
        // guru_id của câu trả lời ĐANG được khen / chê (đã ghi lúc Guru trả lời); lượt cũ không có ⇒ Guru đang phục vụ bây giờ
        const fbGuru = guruIdOfRef(prev.meta.guru?.ref) || guruId;
        const capped = hit.kind === "praise" && (await praiseCountToday(i.tenantId, actor, from)) >= PRAISE_PER_CUSTOMER_DAY;
        if (!capped) {
          await audit({ tenantId: i.tenantId, accountId: i.accountId, actor, action: GURU_FEEDBACK_ACTION, detail: guruFeedbackDetail({ kind: hit.kind, term: hit.term, guruId: fbGuru, accountId: i.accountId, turnId, day }) });
          await addGuruCounters(i.tenantId, day, i.accountId, fbGuru, hit.kind === "praise" ? { praise: 1 } : { complaints: 1 });
          out.feedback = { ...hit, guru_id: fbGuru };
        } else out.skipped = "praise_cap";
      }
    }
    await addGuruCounters(i.tenantId, day, i.accountId, guruId, delta);
    out.counted = true;
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err), tenantId: i.tenantId }, "Ghi bộ đếm / khen chê của Guru lỗi - bỏ qua lượt này");
  }
  return out;
}

/* ───────── đường đọc: view "⑩ Khen & chê" (admin cell) ───────── */

export type GuruFeedbackRow = { id: number; tenant_id: number; account_id: string; at: string; day: string; kind: GuruFeedbackKind; term: string; guru_id: number; turn_ref: string | null };
export type GuruFeedbackItem = GuruFeedbackRow & { customer_text: string | null; guru_reply: string | null; tools: string[]; reviewed: boolean; reviewed_by: string | null };
export type GuruFeedbackFilter = { days?: number; guru?: number | null; kind?: GuruFeedbackKind | null; term?: string | null; tool?: "yes" | "no" | null };
export type GuruFeedbackList = {
  days: number;
  total: number;
  counts: { praise: number; complaint: number; redo: number; reviewed: number };
  terms: Record<string, number>;
  gurus: number[];
  items: GuruFeedbackItem[];
};

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const ACCOUNT_NO_RE = /(?<!\d)\d{9,19}(?!\d)/g;
/** che SĐT bằng `mask()` của ops-feedback.ts + email + dãy số dài (số tài khoản, thẻ) — doc 30 BM-9 */
export const maskText = (s: string, n = 400): string => mask(String(s ?? "").replace(EMAIL_RE, "***@***").replace(ACCOUNT_NO_RE, "***"), n);

/** THUẦN — một dòng audit ⇒ một phản hồi (null khi không đúng hợp đồng) */
export function guruFeedbackRowOf(r: { id: number; tenant_id: number; account_id: string; detail: string; created_at: string }): GuruFeedbackRow | null {
  try {
    const d = JSON.parse(r.detail) as { v?: number; kind?: string; term?: string; guru_id?: number; turn_ref?: string; day?: string };
    if (d.v !== 1 || (d.kind !== "praise" && d.kind !== "complaint" && d.kind !== "redo") || typeof d.term !== "string") return null;
    return { id: Number(r.id), tenant_id: Number(r.tenant_id), account_id: String(r.account_id), at: r.created_at, day: typeof d.day === "string" ? d.day : r.created_at.slice(0, 10), kind: d.kind, term: d.term, guru_id: nonNeg(d.guru_id), turn_ref: typeof d.turn_ref === "string" && /^agent_turns:\d+$/.test(d.turn_ref) ? d.turn_ref : null };
  } catch {
    return null;
  }
}

/** sự kiện guru.feedback của cửa sổ (≤ 30 ngày, ≤ 5 000 dòng), cũ trước */
export async function loadGuruFeedback(scope: OpsScope, days: number, nowMs = Date.now()): Promise<GuruFeedbackRow[]> {
  const d = Math.min(Math.max(1, Math.trunc(days) || 7), FEEDBACK_DAYS_MAX);
  const where = ["action = ?", "created_at >= ?"];
  const args: SqlParam[] = [GURU_FEEDBACK_ACTION, new Date(nowMs - d * 86_400_000).toISOString()];
  if (scope !== "all") {
    where.unshift("tenant_id = ?");
    args.unshift(scope.tenantId);
    if (scope.accountId) {
      where.push("account_id = ?");
      args.push(scope.accountId);
    }
  }
  const rows = await getDb().all<{ id: number; tenant_id: number; account_id: string; detail: string; created_at: string }>(`SELECT id, tenant_id, account_id, detail, created_at FROM audit_log WHERE ${where.join(" AND ")} ORDER BY id ASC LIMIT 5000`, args);
  return rows.map(guruFeedbackRowOf).filter((r): r is GuruFeedbackRow => r !== null);
}

type MsgRow = { id: number; role: string; content: string; created_at: string };

/** THUẦN — câu khách của lượt + câu Guru ngay trước, từ các tin của cuộc trò chuyện quanh lượt (id tăng dần) */
export function contextOfTurn(turnAt: string, msgs: readonly MsgRow[]): { customer: string | null; guru: string | null } {
  const t = Date.parse(turnAt);
  const list = [...msgs].sort((a, b) => Number(a.id) - Number(b.id));
  let gi = -1;
  for (let k = 0; k < list.length; k++) if (list[k]!.role === "assistant" && Date.parse(list[k]!.created_at) < t) gi = k;
  const start = gi >= 0 ? gi + 1 : list.findIndex((m) => m.role === "user" && Date.parse(m.created_at) >= t - 2 * 60_000);
  const said: string[] = [];
  if (start >= 0) {
    for (let k = start; k < list.length && said.length < 3; k++) {
      if (list[k]!.role === "assistant") break;
      if (list[k]!.role === "user" && list[k]!.content.trim()) said.push(list[k]!.content);
    }
  }
  return { customer: said.length ? said.join("\n") : null, guru: gi >= 0 ? list[gi]!.content : null };
}

const toolNamesOf = (raw: string): string[] => {
  try {
    const v = JSON.parse(raw || "[]") as { name?: unknown; toolName?: unknown }[];
    return Array.isArray(v) ? v.map((c) => String(c?.name ?? c?.toolName ?? "")).filter((n) => /^[A-Za-z0-9_.:-]{1,64}$/.test(n)) : [];
  } catch {
    return [];
  }
};

/** chữ quanh MỘT lượt, đọc lúc xem (không chép vào sổ): câu khách, câu Guru ngay trước, tool lượt Guru đó đã gọi */
async function readTurnContext(turnRef: string | null): Promise<{ customer: string | null; guru: string | null; tools: string[] }> {
  const id = turnRef ? Number(turnRef.slice("agent_turns:".length)) : 0;
  if (!id) return { customer: null, guru: null, tools: [] };
  const t = await getDb().get<{ id: number; account_id: string; thread_id: string; created_at: string }>("SELECT id, account_id, thread_id, created_at FROM agent_turns WHERE id = ?", [id]);
  if (!t) return { customer: null, guru: null, tools: [] };
  const at = Date.parse(t.created_at);
  const from = new Date(at - GURU_FEEDBACK_WINDOW_MS - 10 * 60_000).toISOString();
  const to = new Date(at + 15 * 60_000).toISOString();
  const msgs = await getDb().all<MsgRow>("SELECT id, role, content, created_at FROM messages WHERE account_id = ? AND thread_id = ? AND created_at >= ? AND created_at <= ? ORDER BY id ASC LIMIT 80", [t.account_id, t.thread_id, from, to]);
  const ctx = contextOfTurn(t.created_at, msgs);
  // tool của lượt Guru ngay trước (lượt được khen / chê)
  const prev = await getDb().get<{ id: number }>("SELECT id FROM agent_turns WHERE account_id = ? AND thread_id = ? AND id < ? ORDER BY id DESC LIMIT 1", [t.account_id, t.thread_id, id]);
  const steps = prev ? await getDb().all<{ tool_calls: string }>("SELECT tool_calls FROM agent_steps WHERE turn_id = ? LIMIT 40", [Number(prev.id)]) : [];
  const tools = [...new Set(steps.flatMap((s) => toolNamesOf(s.tool_calls)))].slice(0, 12);
  return { customer: ctx.customer === null ? null : maskText(ctx.customer, 400), guru: ctx.guru === null ? null : maskText(ctx.guru, 600), tools };
}

/** id các dòng đã bấm "Đã xử lý" (+ ai bấm) trong cửa sổ */
async function reviewedMap(scope: OpsScope, fromIso: string): Promise<Map<number, string>> {
  const args: SqlParam[] = [GURU_FEEDBACK_REVIEWED_ACTION, fromIso];
  const rows = await getDb().all<{ detail: string }>(`SELECT detail FROM audit_log WHERE action = ? AND created_at >= ?${scope === "all" ? "" : " AND tenant_id = ?"} ORDER BY id ASC LIMIT 5000`, scope === "all" ? args : [...args, scope.tenantId]);
  const out = new Map<number, string>();
  for (const r of rows) {
    try {
      const d = JSON.parse(r.detail) as { ref?: unknown; by?: unknown };
      if (Number.isInteger(d.ref)) out.set(Number(d.ref), typeof d.by === "string" ? d.by : "");
    } catch {
      /* dòng hỏng: bỏ */
    }
  }
  return out;
}

/** view "⑩ Khen & chê": lọc theo Guru / loại / term / có gọi tool; mới trước; ≤ 200 dòng có chữ (đọc lúc xem, đã che) */
export async function listGuruFeedback(scope: OpsScope, f: GuruFeedbackFilter = {}, nowMs = Date.now()): Promise<GuruFeedbackList> {
  const days = Math.min(Math.max(1, Math.trunc(f.days ?? 7) || 7), FEEDBACK_DAYS_MAX);
  const all = await loadGuruFeedback(scope, days, nowMs);
  const reviewed = await reviewedMap(scope, new Date(nowMs - (days + 1) * 86_400_000).toISOString());
  const terms: Record<string, number> = {};
  for (const r of all) terms[r.term] = (terms[r.term] ?? 0) + 1;
  const gurus = [...new Set(all.map((r) => r.guru_id))].sort((a, b) => a - b);
  const picked = all
    .filter((r) => (f.guru === null || f.guru === undefined || r.guru_id === f.guru) && (!f.kind || r.kind === f.kind) && (!f.term || r.term === f.term))
    .reverse();
  const items: GuruFeedbackItem[] = [];
  for (const r of picked) {
    if (items.length >= 200) break;
    const ctx = await readTurnContext(r.turn_ref);
    if (f.tool === "yes" && ctx.tools.length === 0) continue;
    if (f.tool === "no" && ctx.tools.length > 0) continue;
    items.push({ ...r, customer_text: ctx.customer, guru_reply: ctx.guru, tools: ctx.tools, reviewed: reviewed.has(r.id), reviewed_by: reviewed.get(r.id) || null });
  }
  const n = (k: GuruFeedbackKind) => all.filter((r) => r.kind === k).length;
  return { days, total: all.length, counts: { praise: n("praise"), complaint: n("complaint"), redo: n("redo"), reviewed: all.filter((r) => reviewed.has(r.id)).length }, terms, gurus, items };
}

/** nút "Đã xử lý": MỘT dòng `guru.feedback.reviewed` {v,ref,by} (C-BM3); bấm lại ⇒ không ghi thêm */
export async function markGuruFeedbackReviewed(id: number, by: string): Promise<{ ok: true; already: boolean } | { ok: false; error: "not_found" }> {
  const row = await getDb().get<{ id: number; tenant_id: number; account_id: string }>("SELECT id, tenant_id, account_id FROM audit_log WHERE id = ? AND action = ?", [id, GURU_FEEDBACK_ACTION]);
  if (!row) return { ok: false, error: "not_found" };
  const seen = await getDb().all<{ detail: string }>("SELECT detail FROM audit_log WHERE tenant_id = ? AND action = ? ORDER BY id DESC LIMIT 2000", [Number(row.tenant_id), GURU_FEEDBACK_REVIEWED_ACTION]);
  if (seen.some((s) => metaOf(s.detail).ref === id)) return { ok: true, already: true };
  const who = String(by || "cell_admin").replace(/[^A-Za-z0-9_.:@-]/g, "").slice(0, 40) || "cell_admin";
  await audit({ tenantId: Number(row.tenant_id), accountId: String(row.account_id), actor: who, action: GURU_FEEDBACK_REVIEWED_ACTION, detail: { v: 1, ref: id, by: who } });
  return { ok: true, already: false };
}
