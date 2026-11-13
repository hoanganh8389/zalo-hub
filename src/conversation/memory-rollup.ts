/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-08 02:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-4/MEM-5 — cuộn lên L1 (kênh) từ L2/L3 đã đổi; cuộn gọn thay vì xoá trắng (D94-32);
// dấu vết người L4 không cần LLM (D94-34).
import { getDb, nowIso } from "../db/index.js";
import { getTuningForAccount } from "../config/runtime-tuning-settings.js";
import { createLogger } from "../shared/logger.js";
import { bizcityClipSummary, bizcityGetSummary, bizcityPutSummary, MEMORY_SCOPE_MAX_CHARS, type MemoryScope } from "./memory-ladder-store.js";
import { buildChannelSummaryPrompt, buildCompactSummaryPrompt, type SummaryGenerator } from "./thread-summarizer.js";

const log = createLogger("memory-rollup");

/** Kênh được cuộn khi có ≥ bấy nhiêu thread đổi tóm tắt kể từ lần cuộn trước (ngoài lịch 1 lần/ngày) */
export const ROLLUP_MIN_CHANGED_THREADS = 20;
export const ROLLUP_DAILY_MS = 24 * 60 * 60_000;

type ThreadRow = { thread_id: string; thread_type: number; display_name: string | null; summary: string; last_message_at: string | null };

/** Thread của số có tóm tắt đổi sau mốc (last_message_at > since) - đầu vào của cuộn lên */
export async function bizcityChangedThreadSummaries(accountId: string, sinceIso: string, limit = 60): Promise<ThreadRow[]> {
  return getDb().all<ThreadRow>(
    "SELECT thread_id, thread_type, display_name, summary, last_message_at FROM threads WHERE account_id = ? AND summary <> '' AND last_message_at IS NOT NULL AND last_message_at > ? ORDER BY last_message_at DESC LIMIT ?",
    [accountId, sinceIso, limit],
  );
}

/**
 * L1 = tóm tắt của (L1 cũ + các tóm tắt nhóm/chat đổi từ lần cuộn trước). Một lời gọi model (mục đích `summary`,
 * đường on-behalf của số). Không có gì đổi ⇒ không gọi. Lỗi ⇒ giữ L1 cũ.
 */
export async function bizcityRollupChannel(accountId: string, generate: SummaryGenerator, o: { force?: boolean; now?: Date } = {}): Promise<{ rolled: boolean; parts: number }> {
  const now = o.now ?? new Date();
  const prev = await bizcityGetSummary(accountId, "channel", accountId);
  const since = prev?.asOf ?? "1970-01-01T00:00:00.000Z";
  const changed = await bizcityChangedThreadSummaries(accountId, since);
  if (changed.length === 0) return { rolled: false, parts: 0 };
  const due = o.force || !prev || now.getTime() - Date.parse(prev.asOf || "1970-01-01") >= ROLLUP_DAILY_MS || changed.length >= ROLLUP_MIN_CHANGED_THREADS;
  if (!due) return { rolled: false, parts: changed.length };
  const parts = changed.map((t) => ({ kind: t.thread_type === 1 ? ("group" as const) : ("dm" as const), name: t.display_name ?? "", summary: t.summary }));
  try {
    const text = await generate(buildChannelSummaryPrompt(prev?.summary ?? "", parts), { accountId, threadId: `channel:${accountId}` });
    if (!text) return { rolled: false, parts: parts.length };
    await bizcityPutSummary(accountId, "channel", accountId, { summary: text, asOf: now.toISOString() });
    log.debug({ accountId, parts: parts.length }, "Đã cuộn tóm tắt kênh (L1)");
    return { rolled: true, parts: parts.length };
  } catch (err) {
    log.warn({ accountId, err }, "Cuộn tóm tắt kênh thất bại - giữ bản cũ");
    return { rolled: false, parts: parts.length };
  }
}

/**
 * D94-32: thread im lặng quá hạn giữ KHÔNG còn bị xoá trắng tóm tắt. Thay vào đó: lưu bản cuộn gọn (≤ 400 ký tự) vào
 * `memory_summaries` (scope group/thread) với `as_of`, rồi mới xoá `threads.summary` (cửa sổ đã dọn). Không có generator
 * (hoặc lỗi) ⇒ cắt theo câu, vẫn giữ. Trả số thread đã cuộn gọn.
 */
export async function bizcityCompactStaleSummaries(accountId: string, cutoffIso: string, generate?: SummaryGenerator): Promise<number> {
  const rows = await getDb().all<ThreadRow>(
    "SELECT thread_id, thread_type, display_name, summary, last_message_at FROM threads WHERE account_id = ? AND last_message_at IS NOT NULL AND last_message_at < ? AND summary <> ''",
    [accountId, cutoffIso],
  );
  let n = 0;
  for (const t of rows) {
    const scope: MemoryScope = t.thread_type === 1 ? "group" : "thread";
    let compact = "";
    if (generate && [...t.summary].length > 400) {
      compact = await generate(buildCompactSummaryPrompt(t.summary, scope), { accountId, threadId: t.thread_id }).catch(() => "");
    }
    if (!compact) compact = bizcityClipSummary(t.summary, scope).slice(0, 400);
    await bizcityPutSummary(accountId, scope, t.thread_id, { summary: compact, asOf: t.last_message_at ?? nowIso() });
    await getDb().run("UPDATE threads SET summary = '', summary_covers_to_message_id = 0 WHERE account_id = ? AND thread_id = ?", [accountId, t.thread_id]);
    n++;
  }
  return n;
}

/** [2026-10-08 07:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-12 — bỏ dãy giống SĐT (≥ 8 chữ số; cho phép khoảng trắng . - ( ) và +84) khỏi tên gọi */
export function bizcityNameWithoutPhone(name: string): string {
  return name
    .replace(/\+?\d[\d\s.\-()]{6,}\d/g, (m) => (m.replace(/\D/g, "").length >= 8 ? " " : m))
    .replace(/\(\s*\)|\[\s*\]/g, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s\-·,.:]+|[\s\-·,.:]+$/g, "")
    .trim();
}

/**
 * L4 dấu vết người (R-M595-2c): tên gọi · vai · kênh đã gặp · lần cuối. Không LLM, không fact. Cập nhật cuối lượt.
 * `channels` gộp dần (web rồi Zalo ⇒ "web, zalo") để lượt sau biết đã gặp người này ở đâu.
 */
export async function bizcityPutPersonTrace(accountId: string, personKey: string, p: { name?: string; role: string; platform: string; lang?: string; now?: Date }): Promise<void> {
  if (!personKey) return;
  const prev = await bizcityGetSummary(accountId, "person", personKey);
  const seen = new Set<string>();
  const m = prev?.summary.match(/kênh đã gặp: ([^·\n]+)/);
  if (m) for (const c of m[1]!.split(",")) if (c.trim()) seen.add(c.trim());
  seen.add(p.platform);
  const roleLabel = p.role === "owner" ? "chủ tài khoản" : p.role === "staff" ? "nhân sự" : "khách";
  // [2026-10-08 07:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-12 (Q94-8) — chủ: thành viên nhóm chỉ lưu tên gọi + vai, KHÔNG SĐT (CRM tự xin số sau).
  // Tên hiển thị Zalo hay kèm số ("Lan 0901 234 567") ⇒ bỏ mọi dãy giống số điện thoại trước khi lưu.
  const name = bizcityNameWithoutPhone((p.name ?? "").trim()) || prev?.summary.match(/Tên gọi: ([^·\n]+)/)?.[1]?.trim() || "";
  const parts = [name ? `Tên gọi: ${name}` : "", `vai: ${roleLabel}`, `kênh đã gặp: ${[...seen].join(", ")}`, p.lang ? `ngôn ngữ: ${p.lang}` : "", `lần cuối: ${(p.now ?? new Date()).toISOString().slice(0, 10)}`].filter(Boolean);
  const summary = parts.join(" · ");
  if (prev?.summary === summary) return;
  await bizcityPutSummary(accountId, "person", personKey, { summary, asOf: (p.now ?? new Date()).toISOString() });
}

/** Ngưỡng dùng chung cho trang Memory (ô "đang gần trần") */
export function bizcityScopeCap(scope: MemoryScope): number {
  return MEMORY_SCOPE_MAX_CHARS[scope];
}

/** Hạn giữ lịch sử của số (để cuộn gọn đúng mốc với dọn tin) */
export function bizcityRetentionDays(accountId: string): number {
  return getTuningForAccount(accountId, "HISTORY_RETENTION_DAYS");
}

/** Cuộn mọi kênh của mọi tenant (hub-sink gọi mỗi giờ; từng kênh tự gác 1 lần/ngày hoặc ≥ 20 thread đổi) */
export async function bizcityRollupAllTenantChannels(generate: SummaryGenerator): Promise<{ accounts: number; rolled: number }> {
  const out = { accounts: 0, rolled: 0 };
  const accounts = await getDb().all<{ id: string }>("SELECT id FROM accounts WHERE tenant_id > 0");
  for (const { id } of accounts) {
    out.accounts++;
    const r = await bizcityRollupChannel(id, generate).catch(() => ({ rolled: false, parts: 0 }));
    if (r.rolled) out.rolled++;
  }
  if (out.rolled > 0) log.info(out, "Đã cuộn tóm tắt kênh (L1) theo lịch");
  return out;
}
