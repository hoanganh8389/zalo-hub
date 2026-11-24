/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 01:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B6 — số học nguyên + băm của sổ cái token (fixture s107/token-ledger.rows.json)
//
// MỘT chỗ cho mọi phép tính của sổ: không ai khác (Hub, site, CRM) tính lại token. Toàn bộ bằng BigInt: số thực cho
// ceil(100 × 1,3) = 131. Quy tắc (chép từ `notes` của fixture, fixture là nguồn):
//   bp = round(markup_pct × 100);  billed = floor((tokens × (10000 + bp) + 9999) / 10000)   - theo từng phần (prompt, completion)
//   e8 = round(cost_usd × 1e8);    revenue_e8 = floor((e8 × (10000 + bp) + 5000) / 10000)    - hàng tool: revenue = null
//   row_hash = sha256_hex(utf8(prev_hash + "|" + JSON.stringify(khoá sắp theo code point)))  - genesis = 64 số 0
import { createHash } from "node:crypto";

export const GENESIS_HASH = "0".repeat(64);
export const HASH_JOIN = "|";

// [2026-10-15 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B1 — `activity`: hàng 0 token ghi lúc tin ĐÃ tới / không tới kênh (R-ACTIVITY-3), cùng chuỗi băm
export type EntryKind = "llm" | "tool" | "adjust" | "reversal" | "activity";
export type ThreadKind = "direct" | "group" | "comment" | "web" | "internal";
export type EventKind = "message" | "comment" | "reaction" | "postback" | "system";
export type ActivityClass = "task" | "none";
export type ActivityCode = "reply_delivered" | "reply_failed" | "job_done"; // job_done (S112-B11): một lượt lịch / kịch bản Automation chạy xong
export type ActorRole = "owner" | "staff" | "customer" | "system";
export type ToolKind = "builtin" | "mcp";
export type CostSource = "provider" | "manual" | "price_table" | "none"; // [2026-10-13 08:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B57 — `manual` = bảng giá tay

/** % (vd 30 hoặc "30.00") → điểm cơ bản (3000). Ngoài 0…200 ⇒ null. */
export function pctToBp(pct: number | string): number | null {
  const n = typeof pct === "string" ? Number(pct) : pct;
  if (!Number.isFinite(n) || n < 0 || n > 200) return null;
  return Math.round(n * 100);
}

/** Token tính phí của MỘT phần (prompt hoặc completion) - làm tròn lên, số nguyên */
export function billedPart(tokens: number, bp: number): number {
  const t = BigInt(Math.max(0, Math.trunc(tokens)));
  return Number((t * BigInt(10000 + bp) + 9999n) / 10000n);
}

/** USD → e8 (số nguyên). null / không hữu hạn ⇒ null */
export function usdToE8(usd: number | null | undefined): bigint | null {
  if (usd === null || usd === undefined || !Number.isFinite(usd)) return null;
  return BigInt(Math.round(usd * 1e8));
}

/** Doanh thu e8 = giá vốn × (1 + m), làm tròn nửa lên (số nguyên) */
export function revenueE8(costE8: bigint, bp: number): bigint {
  const neg = costE8 < 0n;
  const a = neg ? -costE8 : costE8;
  const r = (a * BigInt(10000 + bp) + 5000n) / 10000n;
  return neg ? -r : r;
}

/** Số nguyên đã nhân 10^dp → chuỗi cố định `dp` số lẻ ("0.00182000"). null ⇒ null */
export function fixed(scaled: bigint | number | null | undefined, dp: number): string | null {
  if (scaled === null || scaled === undefined) return null;
  const v = typeof scaled === "bigint" ? scaled : BigInt(Math.trunc(scaled));
  const neg = v < 0n;
  const s = (neg ? -v : v).toString().padStart(dp + 1, "0");
  return `${neg ? "-" : ""}${s.slice(0, s.length - dp)}.${s.slice(s.length - dp)}`;
}

/** Chuỗi cố định → số (cho JSON số của dashboard / sự kiện Hub) */
export function scaledToNumber(scaled: bigint | number | null | undefined, dp: number): number | null {
  if (scaled === null || scaled === undefined) return null;
  return Number(scaled) / 10 ** dp;
}

/** Hàng sổ đúng bộ khoá được băm (fixture `rows[].row`) - mọi khoá luôn có mặt */
export type CanonicalLedgerRow = {
  account_id: string;
  account_seq: number;
  actor_role: ActorRole;
  actor_user_hash: string | null;
  billed_completion_tokens: number;
  billed_prompt_tokens: number;
  billed_tokens: number;
  cached_tokens: number;
  channel_ref: string;
  completion_tokens: number;
  contact_ref: string | null;
  cost_source: CostSource;
  cost_usd: string | null;
  entry_kind: EntryKind;
  is_error: 0 | 1;
  markup_pct: string;
  model: string;
  occurred_at: string;
  platform: string;
  policy_id: number | null;
  prompt_tokens: number;
  provider: string;
  real_tokens: number;
  reasoning_tokens: number;
  ref_request_id: string;
  revenue_usd: string | null;
  seq: number;
  step_no: number;
  surface: string;
  tenant_id: number;
  thread_id: string | null;
  tool: string | null;
  tool_kind: ToolKind | null;
  turn_id: string | null;
  units: string;
  usd_vnd_rate: string | null;
  // [2026-10-15 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B1 — CHỈ có mặt khi khác null (hàng cũ + fixture s107 không đổi băm)
  thread_kind?: ThreadKind;
  // [2026-10-16 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I3 — chủ số (user_ref) lúc ghi; CHỈ có mặt khi khác null (hàng cũ + fixture s107 không đổi băm)
  owner_user_ref?: string;
  // [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B23 — tệp mà lời gọi phục vụ (TL-… / file:…); CHỈ có mặt khi khác null (hàng cũ + fixture s107 không đổi băm)
  subject_ref?: string;
  event_kind?: EventKind;
  activity_class?: ActivityClass;
  activity_code?: ActivityCode;
};

/** JSON chuẩn hoá: khoá sắp theo code point, không khoảng trắng */
export function canonicalJson(row: Record<string, unknown>): string {
  const sorted: Record<string, unknown> = {};
  for (const k of Object.keys(row).sort()) sorted[k] = row[k];
  return JSON.stringify(sorted);
}

export function rowHash(prevHash: string, row: CanonicalLedgerRow | Record<string, unknown>): string {
  return createHash("sha256").update(`${prevHash}${HASH_JOIN}${canonicalJson(row as Record<string, unknown>)}`, "utf8").digest("hex");
}

/** Cột DB của một hàng sổ (số nguyên) - thứ `ledger-store` đọc lại để băm và để chiếu */
export type LedgerDbRow = {
  tenant_id: number;
  seq: number;
  account_id: string;
  account_seq: number;
  entry_kind: string;
  ref_request_id: string;
  occurred_at: string;
  platform: string;
  channel_ref: string;
  thread_id: string | null;
  turn_id: string | null;
  step_no: number;
  actor_role: string;
  actor_user_hash: string | null;
  contact_ref: string | null;
  surface: string;
  provider: string;
  model: string;
  tool: string | null;
  tool_kind: string | null;
  units_e4: number | bigint;
  is_error: number;
  prompt_tokens: number;
  completion_tokens: number;
  cached_tokens: number;
  reasoning_tokens: number;
  real_tokens: number;
  policy_id: number | null;
  markup_bp: number;
  usd_vnd_rate_c: number | bigint | null;
  billed_prompt_tokens: number;
  billed_completion_tokens: number;
  billed_tokens: number;
  cost_e8: number | bigint | null;
  cost_source: string;
  revenue_e8: number | bigint | null;
  note?: string;
  thread_kind?: string | null;
  owner_user_ref?: string | null;
  subject_ref?: string | null; // [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B23
  event_kind?: string | null;
  activity_class?: string | null;
  activity_code?: string | null;
  prev_hash: string;
  row_hash: string;
};

const big = (v: number | bigint | string | null | undefined): bigint | null => (v === null || v === undefined ? null : BigInt(v));
const int = (v: unknown): number => Number(v ?? 0);

/** Cột DB → hàng chuẩn hoá để băm (MySQL trả BIGINT dạng chuỗi/số - ép hết về đúng kiểu của fixture) */
export function canonicalOf(r: LedgerDbRow): CanonicalLedgerRow {
  const c: CanonicalLedgerRow = {
    account_id: String(r.account_id),
    account_seq: int(r.account_seq),
    actor_role: r.actor_role as ActorRole,
    actor_user_hash: r.actor_user_hash ?? null,
    billed_completion_tokens: int(r.billed_completion_tokens),
    billed_prompt_tokens: int(r.billed_prompt_tokens),
    billed_tokens: int(r.billed_tokens),
    cached_tokens: int(r.cached_tokens),
    channel_ref: String(r.channel_ref),
    completion_tokens: int(r.completion_tokens),
    contact_ref: r.contact_ref ?? null,
    cost_source: r.cost_source as CostSource,
    cost_usd: fixed(big(r.cost_e8), 8),
    entry_kind: r.entry_kind as EntryKind,
    is_error: int(r.is_error) ? 1 : 0,
    markup_pct: fixed(BigInt(int(r.markup_bp)), 2)!,
    model: String(r.model),
    occurred_at: String(r.occurred_at),
    platform: String(r.platform),
    policy_id: r.policy_id === null || r.policy_id === undefined ? null : int(r.policy_id),
    prompt_tokens: int(r.prompt_tokens),
    provider: String(r.provider),
    real_tokens: int(r.real_tokens),
    reasoning_tokens: int(r.reasoning_tokens),
    ref_request_id: String(r.ref_request_id),
    revenue_usd: fixed(big(r.revenue_e8), 8),
    seq: int(r.seq),
    step_no: int(r.step_no),
    surface: String(r.surface),
    tenant_id: int(r.tenant_id),
    thread_id: r.thread_id ?? null,
    tool: r.tool ?? null,
    tool_kind: (r.tool_kind ?? null) as ToolKind | null,
    turn_id: r.turn_id ?? null,
    units: fixed(big(r.units_e4) ?? 0n, 4)!,
    usd_vnd_rate: fixed(big(r.usd_vnd_rate_c), 2),
  };
  // PHASE-0.112 S112-B1 — bốn khoá đo hoạt động vào băm CHỈ khi có giá trị: hàng trước 043 băm y hệt như cũ
  if (r.thread_kind) c.thread_kind = r.thread_kind as ThreadKind;
  if (r.owner_user_ref) c.owner_user_ref = r.owner_user_ref; // [2026-10-16 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I3 — vào băm CHỈ khi có giá trị
  if (r.subject_ref) c.subject_ref = r.subject_ref; // [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B23 — vào băm CHỈ khi có giá trị (hàng trước 060 băm y hệt)
  if (r.event_kind) c.event_kind = r.event_kind as EventKind;
  if (r.activity_class) c.activity_class = r.activity_class as ActivityClass;
  if (r.activity_code) c.activity_code = r.activity_code as ActivityCode;
  return c;
}
