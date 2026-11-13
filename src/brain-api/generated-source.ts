/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 Johnny Chu - Chu Hoàng Anh] PHASE-0.134 D134-14 (S134-T8) — a file the assistant BUILT gets its readable copy (Kho tri thức) from the
// content it was built from, never by reading the exported file again (no model, no OCR, no tokens).
//
//   ① deliverFile(…, source)       rememberGeneratedSource(account, fileName, md)       (agent/tools/deliver-generated-file.ts)
//   ② recorder (owner/staff turn)  bindGeneratedSource(scope, fileName, output_id)       (agent/cell-chat/zalo-file-recorder.ts)
//   ③ ~45 s later + every sweep    journal.find {output_id} ⇒ the row; once it is TL-… ⇒ vault.materialize {body_md} + journal.meta.set {about}
//
// The text lives in this process only (≤ 2 h, ≤ 200 files) and leaves it only through the two brain-api doors (site MCP, decide() at source);
// it is never logged (the log lines carry ref / output id / sizes only) and never rides the turn-complete event. A file whose row never
// becomes TL- (not a private document) is dropped after 2 h: the read-at-save path / "Đọc lại" still covers it.
import { listSiteTools, type SiteToolScope } from "../brain-core/mcp/site-tools.js";
import { createLogger } from "../shared/logger.js";
import { callJournal } from "./call.js";
import { metaSet, vaultMaterialize } from "./meta.js";
import { JOURNAL_TOOL, type BrainCall, type BrainOpts } from "./types.js";

const log = createLogger("generated-source");

export const GEN_NAME_TTL_MS = 15 * 60_000; // deliverFile ⇒ the recorder (deferred files go out right after the reply)
export const GEN_PENDING_TTL_MS = 2 * 60 * 60_000; // the site pulls the bytes and opens the TL- row
export const GEN_FIRST_TRY_MS = 45_000;
export const GEN_MAX = 200;
const OUT_RE = /^co_[a-f0-9]{24}$/;

type Named = { text: string; at: number };
export type GenScope = { tenantId: number; accountId: string; ownerHash: string };
type Pending = { scope: GenScope; outputId: string; name: string; text: string; at: number; tries: number };

const byName = new Map<string, Named>();
const byOutput = new Map<string, Pending>();

const nameKey = (accountId: string, fileName: string) => `${accountId}|${fileName}`;

function prune(now: number): void {
  for (const [k, v] of byName) if (now - v.at > GEN_NAME_TTL_MS) byName.delete(k);
  for (const [k, v] of byOutput) if (now - v.at > GEN_PENDING_TTL_MS) byOutput.delete(k);
  while (byName.size > GEN_MAX) byName.delete(byName.keys().next().value as string);
  while (byOutput.size > GEN_MAX) byOutput.delete(byOutput.keys().next().value as string);
}

/** ① the readable Markdown of a file just built (empty ⇒ nothing kept). */
export function rememberGeneratedSource(accountId: string, fileName: string, markdown: string | undefined, now = Date.now()): void {
  const text = String(markdown ?? "").trim();
  if (!accountId || !fileName || !text) return;
  prune(now);
  byName.set(nameKey(accountId, fileName), { text, at: now });
}

/** ② the recorder named the output: the text now waits for its journal row. Returns true when a text was bound. */
export function bindGeneratedSource(scope: GenScope, fileName: string, outputId: string, now = Date.now(), schedule = true): boolean {
  const k = nameKey(scope.accountId, fileName);
  const named = byName.get(k);
  if (!named || !OUT_RE.test(outputId) || !scope.ownerHash || !(scope.tenantId > 0)) return false;
  byName.delete(k);
  byOutput.set(outputId, { scope, outputId, name: fileName, text: named.text, at: now, tries: 0 });
  if (schedule) {
    const t = setTimeout(() => void flushGeneratedSources().catch(() => 0), GEN_FIRST_TRY_MS);
    t.unref?.();
  }
  return true;
}

/** The first plain lines of the source (no headings / table rules), ≤ 600 chars: the row's "about" until a person edits it. Pure. */
export function sourceAbout(markdown: string, max = 600): string {
  const lines = String(markdown ?? "").split("\n").map((l) => l.trim()).filter((l) => l && !/^#{1,6}\s/.test(l) && !/^\|?\s*-{3,}/.test(l));
  const text = lines.map((l) => l.replace(/^[-*>]\s+/, "").replace(/^\|\s*|\s*\|$/g, "").replace(/\s*\|\s*/g, " · ").replace(/\*\*/g, "")).join(" ").replace(/\s+/g, " ").trim();
  return text.length > max ? text.slice(0, max - 1).trimEnd() + "…" : text;
}

/** `brain` = the opts the writes use (tests); live: the site tools listed once per write so the write doors are known ready (as entry-meta-extract does) */
export type FlushDeps = { call?: BrainCall; now?: () => number; brain?: BrainOpts };

/** ③ every waiting text whose row is ready: materialize + about. Returns how many were stored. Never throws. */
export async function flushGeneratedSources(deps: FlushDeps = {}): Promise<number> {
  const now = (deps.now ?? Date.now)();
  prune(now);
  let stored = 0;
  for (const p of [...byOutput.values()]) {
    if (now - p.at < GEN_FIRST_TRY_MS - 1000) continue;
    const scope: SiteToolScope = { keyId: p.scope.tenantId, accountId: p.scope.accountId, principalHash: p.scope.ownerHash, turnId: `gsrc-${p.outputId.slice(3, 11)}-${now}` };
    const o = deps.call ? { call: deps.call } : {};
    try {
      p.tries++;
      const r = await callJournal(scope, "find", JOURNAL_TOOL.find, { output_id: p.outputId, limit: 1 }, { readOnly: true, ...o });
      if (!r.ok) continue;
      const row = (Array.isArray(r.data.items) ? r.data.items[0] : undefined) as { ref_code?: unknown } | undefined;
      const ref = String(row?.ref_code ?? "").trim().toUpperCase();
      if (!/^TL-\d{1,12}$/.test(ref)) continue; // not pulled yet (OUT- / none): next sweep
      const listed = deps.brain ? null : await listSiteTools(scope).catch(() => null);
      const bo: BrainOpts = deps.brain ?? { ...o, axis: { siteTools: listed?.ok ? listed.tools : undefined } };
      const m = await vaultMaterialize(scope, { ref, body_md: p.text, extraction: { kind: "source", engine: "cell_source", status: "completed", reviewed: false } }, bo);
      if (!m.ok) {
        log.warn({ ref, outputId: p.outputId, code: m.code }, "Bản đọc của file trợ lý tạo: site từ chối");
        if (m.code === "journal_refused" || m.code === "journal_not_found") byOutput.delete(p.outputId); // refused / gone ⇒ never retried
        continue;
      }
      const about = sourceAbout(p.text);
      if (about) await metaSet(scope, { ref, meta: { about }, source: "cell_auto" }, bo);
      byOutput.delete(p.outputId);
      stored++;
      log.info({ ref, outputId: p.outputId, chars: p.text.length }, "Bản đọc của file trợ lý tạo: đã lưu từ nội dung nguồn");
    } catch (err) {
      log.warn({ outputId: p.outputId, err: err instanceof Error ? err.message : String(err) }, "Bản đọc của file trợ lý tạo: lỗi - thử lại lần quét sau");
    }
  }
  return stored;
}

/** tests */
export function _genSourceState(): { named: number; pending: number } {
  return { named: byName.size, pending: byOutput.size };
}
export function _resetGenSource(): void {
  byName.clear();
  byOutput.clear();
}
