/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 06:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 (LANE-BC "Truy vấn ngược") — new file: "ảnh này đăng ở đâu? / tài liệu này gửi cho ai?" answered by CODE,
// no planner (TC-10, R-DISPATCH): the EV- rows (kind job.evidence) that name the code ⇒ one line each from the row's card (provider · account · native id · URL ·
// verification · recipient · version · JB-). Nothing found ⇒ said plainly; an id is never invented, `pending` / `unknown` are said as such.
import type { SiteToolScope } from "../brain-core/mcp/site-tools.js";
import { find } from "./find.js";
import type { BrainError, BrainOpts, JournalRow } from "./types.js";

export type UsageLine = {
  ev_ref: string;
  kind: "publication" | "delivery" | "correction";
  event: string;
  provider: string;
  account: string;
  native_id: string;
  url: string;
  verification: string;
  recipient: string;
  sent_at: string;
  version: string;
  job_ref: string;
};
export type UsageResult = { ok: true; code: string; lines: UsageLine[]; total: number } | BrainError;

const s = (v: unknown, max = 300): string => (typeof v === "string" || typeof v === "number" ? String(v).slice(0, max) : "");

/** One EV- row ⇒ one usage line (card fields of BizCity_Journal_Evidence::card). Pure. */
export function usageLineOf(row: JournalRow): UsageLine {
  const c = row.card && typeof row.card === "object" ? (row.card as Record<string, unknown>) : {};
  const origin = row.origin && typeof row.origin === "object" ? (row.origin as Record<string, unknown>) : {};
  const kind = c.ref_kind === "delivery" ? "delivery" : c.ref_kind === "correction" ? "correction" : "publication";
  return {
    ev_ref: s(row.ref_code, 20),
    kind,
    event: s(c.event, 40),
    provider: s(c.provider, 20),
    account: s(c.provider_account_ref, 120),
    native_id: s(c.provider_native_id, 255),
    url: /^https:\/\//.test(s(c.canonical_url)) ? s(c.canonical_url, 500) : "",
    verification: s(c.verification, 12) || "pending",
    recipient: s(c.recipient, 20),
    sent_at: s(c.sent_at, 40),
    version: s(c.version, 30),
    job_ref: s(row.job_ref ?? origin.ref, 20),
  };
}

const VERIFY: Record<string, string> = { verified: "đã xác minh", pending: "chờ xác minh", failed: "thất bại", unknown: "chưa rõ (nền tảng chưa trả mã bài)" };
const PROVIDER: Record<string, string> = { facebook: "Facebook", wordpress: "website", zalo: "Zalo", messenger: "Messenger", email: "email" };

/** The fixed answer the model repeats (never improvised). Pure. */
export function sayUsage(code: string, lines: readonly UsageLine[]): string {
  if (lines.length === 0) return `Chưa có bằng chứng đăng / gửi nào ghi cho ${code}. Nói đúng như vậy; không đoán nơi đăng hay người nhận.`;
  const out = lines.slice(0, 10).map((l) => {
    const tail = [VERIFY[l.verification] ?? l.verification, l.ev_ref, l.job_ref].filter(Boolean).join(" · ");
    if (l.kind === "delivery") return `- Đã gửi ${l.version || code}${l.provider ? ` qua ${PROVIDER[l.provider] ?? l.provider}` : ""} cho người nhận ${l.recipient || "(chưa rõ mã)"}${l.sent_at ? ` lúc ${l.sent_at}` : ""} (${tail})`;
    const where = [PROVIDER[l.provider] ?? l.provider, l.account ? `tài khoản/trang ${l.account}` : "", l.native_id ? `mã bài ${l.native_id}` : "", l.url].filter(Boolean).join(" · ");
    return `- ${l.kind === "correction" ? "Đính chính" : "Đăng"} ${where || "(chưa rõ nơi đăng)"} (${tail})`;
  });
  return [`Nơi ${code} đã được đăng / gửi (theo bằng chứng trong sổ):`, ...out, lines.length > 10 ? `… và ${lines.length - 10} bằng chứng nữa.` : ""].filter(Boolean).join("\n");
}

/** "TL-47" / "tl 47" ⇒ "TL-47"; "" when not a row code. Pure. */
export function codeOf(raw: string): string {
  const m = /^\s*([A-Za-z]{2})[\s\-_]*(\d{1,12})\s*$/.exec(raw);
  return m ? `${m[1]!.toUpperCase()}-${Number(m[2])}` : "";
}

/** The deterministic path: EV- rows naming the code (terms over find_text: title "… · TL-47@v2", source refs, card). */
export async function reverseLookup(scope: SiteToolScope, raw: string, o: BrainOpts = {}): Promise<UsageResult> {
  const code = codeOf(raw);
  if (!code) return { ok: false, code: "query_invalid", message: "Cần một mã dòng sổ như TL-47.", hint: "Hỏi lại mã tài liệu / ảnh (TL-…).", help_code: "journal_find", door: "ready", answered: false, ms: 0 };
  const r = await find(scope, { kind: "job.evidence", terms: [code], match: "any", limit: 20 }, o);
  if (!r.ok) return r;
  // the site matches words ("TL-47" also hits "TL-470"): a line that names a version of ANOTHER code is dropped
  const lines = r.items.map(usageLineOf).filter((l) => (l.ev_ref || l.native_id || l.recipient) && (!l.version || l.version.toUpperCase().startsWith(`${code}@`)));
  return { ok: true, code, lines, total: r.total };
}
