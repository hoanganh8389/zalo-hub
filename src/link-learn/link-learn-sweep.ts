/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-11-22 03:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-L2 (link-import@1, doc 20 §3.2) — new file: the two doors into runLinkLearn.
//   Zalo   ⇒ bizcityStartLinkLearn from the turn (after the owner answered the question, or notebook_remember {url}); the result goes back to the same 1-1 chat
//   dialog ⇒ the 5-minute beat (startEntryMetaSweep) asks each Kho for its waiting link notes: journal.find {kind common.link, meta_status pending}
// One job at a time in the process (a link may read 20 pages); the same page of the same site is never run twice at once; ≤ 20 links / number / day (Zalo);
// a waiting dialog note is tried ≤ 3 times a day. All in memory (R-LEAN-4): a restart forgets the counters, the waiting notes are found again.
// Switch: LINK_LEARN=off in the cell's env.
import { ThreadType } from "zca-js";
import type { SiteToolScope } from "../brain-core/mcp/site-tools.js";
import { callJournal } from "../brain-api/call.js";
import { JOURNAL_TOOL, type BrainCall } from "../brain-api/types.js";
import type { AccountConfig } from "../config/account-store.js";
import { khoPrincipalsOf, listKhoAccounts, type KhoAccount } from "../brain-api/kho-principals.js"; // [2026-12-07 10:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q2
import { createLogger } from "../shared/logger.js";
import type { LinkDepth } from "./link-intake.js";
import { runLinkLearn, type LinkDeps, type LinkJob, type LinkOutcome } from "./link-learn.js";
import { normalizeUrl } from "./link-url.js";

const log = createLogger("link-learn");

export const LINK_DAILY_MAX = 20;
export const SWEEP_TRIES_PER_DAY = 3;
export function linkLearnOn(): boolean {
  return (process.env.LINK_LEARN ?? "").trim().toLowerCase() !== "off";
}

let tail: Promise<unknown> = Promise.resolve();
const running = new Set<string>();
const perDay = new Map<string, number>();
const triesDay = new Map<string, number>();
const day = (): string => new Date().toISOString().slice(0, 10);

export type StartOutcome = "queued" | "duplicate" | "capped" | "off" | "invalid";

/** queue one link job; `notify` gets the ONE result sentence (Zalo). Never throws. */
export function bizcityStartLinkLearn(job: LinkJob, notify?: (text: string) => Promise<boolean>, deps: LinkDeps = {}, onDone?: (r: LinkOutcome) => void): StartOutcome {
  if (!linkLearnOn()) return "off";
  const url = normalizeUrl(job.url);
  if (!url) return "invalid";
  const key = `${job.scope.keyId}|${url}`;
  if (running.has(key)) return "duplicate";
  if (job.from === "zalo") {
    const dk = `${job.who.accountId}|${day()}`;
    const used = perDay.get(dk) ?? 0;
    if (used >= LINK_DAILY_MAX) return "capped";
    perDay.set(dk, used + 1);
  }
  running.add(key);
  tail = tail
    .then(async () => {
      const r = await runLinkLearn({ ...job, url }, deps);
      onDone?.(r);
      if (notify) await notify(r.text).catch(() => false);
    })
    .catch((err: unknown) => log.warn({ err: err instanceof Error ? err.message : String(err) }, "Việc học link lỗi"))
    .finally(() => running.delete(key));
  return "queued";
}

/** the result sentence into the owner's 1-1 chat + its history line (the reply the owner asked for — not a proactive broadcast). */
export async function bizcityNotifyThread(accountId: string, threadId: string, text: string): Promise<boolean> {
  try {
    const { getRunningAccountApi } = await import("../zalo/account-manager.js");
    const api = getRunningAccountApi(accountId);
    if (!api) return false;
    const { sendReplyInParts } = await import("../zalo/send-reply-in-parts.js");
    const r = await sendReplyInParts({ api, threadKey: `${accountId}:${threadId}`, threadId, threadType: ThreadType.User }, text);
    if (!r.deliveredText) return false;
    const { appendMessage } = await import("../conversation/history-store.js");
    await appendMessage(accountId, threadId, { role: "assistant", content: r.deliveredText }).catch(() => 0);
    return true;
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Không gửi được kết quả học link vào Zalo");
    return false;
  }
}

type Row = { card?: { url?: unknown; depth?: unknown; web_kind?: unknown } | null; meta?: { folder?: unknown; status?: unknown } | null };
/** the waiting rows of one find page ⇒ jobs (url · depth · folder). Pure. */
export function waitingJobsOf(rows: readonly Row[]): { url: string; depth: LinkDepth; folder: string }[] {
  const out: { url: string; depth: LinkDepth; folder: string }[] = [];
  for (const r of rows) {
    if (String(r.meta?.status ?? "") !== "pending") continue;
    if (String(r.card?.web_kind ?? "") === "site") continue; // [2026-11-22 07:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C2 — a website job belongs to site-crawl, not to the one-link reader
    const url = normalizeUrl(String(r.card?.url ?? ""));
    if (!url) continue;
    const dep = Number(r.card?.depth ?? 1);
    out.push({ url, depth: (dep === 0 || dep === 2 ? dep : 1) as LinkDepth, folder: /^\d{2}(\/[a-z0-9-]{1,40})?$/.test(String(r.meta?.folder ?? "")) ? String(r.meta?.folder) : "" });
  }
  return out;
}

let sweeping = false;
export type LinkSweepDeps = { accounts?: () => Promise<readonly (Pick<AccountConfig, "id" | "tenantId" | "ownerUserId" | "ownerAgent"> & { enabled?: boolean })[]>; call?: BrainCall; start?: typeof bizcityStartLinkLearn };

/** one beat: each Kho (tenant × owner of a number) ⇒ its waiting link notes ⇒ queued jobs. Returns how many were queued. Never throws. */
export async function sweepLinkLearn(deps: LinkSweepDeps = {}): Promise<number> {
  if (!linkLearnOn() || sweeping) return 0;
  sweeping = true;
  let queued = 0;
  try {
    const accounts = (await (deps.accounts ?? listKhoAccounts)().catch(() => [])) as readonly KhoAccount[];
    // [2026-12-07 10:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q2 — one Kho per (tenant, owner): numbers as before, else the web home of a site without a number
    for (const p of khoPrincipalsOf(accounts)) {
      const acc = { id: p.accountId, tenantId: p.tenantId };
      const hash = p.principalHash;
      const scope: SiteToolScope = { keyId: acc.tenantId, accountId: acc.id, principalHash: hash, turnId: `lks-${acc.tenantId}-${Date.now()}` };
      const r = await callJournal(scope, "find", JOURNAL_TOOL.find, { kind: "common.link", meta_status: "pending", limit: 5 }, { readOnly: true, ...(deps.call ? { call: deps.call } : {}) }).catch(() => null);
      if (!r?.ok || !Array.isArray(r.data.items)) continue;
      for (const w of waitingJobsOf(r.data.items as Row[])) {
        const tk = `${acc.tenantId}|${w.url}|${day()}`;
        if ((triesDay.get(tk) ?? 0) >= SWEEP_TRIES_PER_DAY) continue;
        const out = (deps.start ?? bizcityStartLinkLearn)({ scope: { ...scope, turnId: `lk-${acc.tenantId}-${Date.now().toString(36)}` }, who: { accountId: acc.id, threadId: "vault-link" }, url: w.url, depth: w.depth, ...(w.folder ? { folder: w.folder } : {}), from: "web" });
        if (out === "queued") {
          triesDay.set(tk, (triesDay.get(tk) ?? 0) + 1);
          queued++;
        }
      }
    }
    if (queued) log.info({ queued }, "Học link: xếp việc từ ghi chú đang chờ của Kho");
  } finally {
    sweeping = false;
  }
  return queued;
}

/** test seam */
export async function linkLearnIdleForTest(): Promise<void> {
  await tail.catch(() => undefined);
}
export function resetLinkLearnForTest(): void {
  running.clear();
  perDay.clear();
  triesDay.clear();
  tail = Promise.resolve();
  sweeping = false;
}
