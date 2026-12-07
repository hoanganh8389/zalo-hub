/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-12-07 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q3 — new file: the PLAN gate of read-at-save (owner 07/12, Q153-Q2/Q3/Q6):
// a Free key inside its limits reads; an expired key, an exhausted budget or a used-up daily limit does not, and the row SAYS why (never "đang đọc" forever).
// The daily limit is the plan's own (Hub › Gói Master, Nhóm 3): `read_image` for photos, `kho_read_document` for documents (PDF / Word / Excel / scans), counted by the
// cell's usage book like every other metered tool. A capability the snapshot does not mention = no limit set (reading at save is core, never off by omission).
// Runs BEFORE any download or model call. Tenant 0 (the cell owner's own use) is never gated.
import { evaluate } from "../brain-core/entitlement/store.js";
import { checkQuota } from "../brain-core/entitlement/quota.js";
import type { ToolCapability } from "../brain-core/entitlement/schema.js";
import { recordToolUsage } from "../brain-core/usage/tool-usage.js";
import { env } from "../config/env.js";

export type ReadKind = "image" | "document";
export const READ_CAPABILITY: Readonly<Record<ReadKind, "read_image" | "kho_read_document">> = { image: "read_image", document: "kho_read_document" };
/** every refusal code starts with this: the sweep retries such a row every hour without using up its tries (the plan may reopen: new day, renewal) */
export const PLAN_CODE_PREFIX = "plan_";

export type PlanGate = { ok: true } | { ok: false; code: string; message: string; hint: string };
export type PlanGateInput = { tenantId: number; accountId: string; threadId: string; kind: ReadKind; now?: Date };

const WHAT: Readonly<Record<ReadKind, string>> = { image: "ảnh", document: "tài liệu" };

/** The refusal for a snapshot-level reason (evaluate()). Pure. */
export function planDenyOf(reason: string): PlanGate & { ok: false } {
  if (reason === "snapshot_missing" || reason === "snapshot_expired")
    return { ok: false, code: "plan_not_on_cell", message: "Máy chủ trợ lý chưa nhận quyền gói của khoá này nên chưa đọc tệp.", hint: "Chờ vài phút để Hub đồng bộ rồi bấm Đọc lại. Vẫn vậy thì báo quản trị BizCity." };
  if (reason === "budget_exhausted")
    return { ok: false, code: "plan_budget_exhausted", message: "Gói đã dùng hết ngân sách AI của kỳ này nên chưa đọc tệp.", hint: "Tệp tự đọc khi sang kỳ mới, hoặc nâng gói ở trang tài khoản BizCity." };
  return { ok: false, code: "plan_inactive", message: "Gói của khoá đã hết hạn hoặc đang tạm dừng nên chưa đọc tệp.", hint: "Gia hạn hoặc nâng gói ở trang tài khoản BizCity. Tệp tự đọc sau khi gói mở lại." };
}

/** The refusal for the capability entry of the plan (Nhóm 3), or null when the entry lets the read through. Pure. */
export function capabilityDenyOf(cap: ToolCapability | undefined, kind: ReadKind): (PlanGate & { ok: false }) | null {
  if (!cap || cap.allowed) return null;
  if (cap.reason === "quota_reached")
    return { ok: false, code: "plan_quota_reached", message: `Đã hết hạn mức đọc ${WHAT[kind]} hôm nay của gói.`, hint: "Tệp tự đọc vào ngày mai, hoặc nâng gói ở trang tài khoản BizCity." };
  return { ok: false, code: "plan_excludes_read", message: `Gói hiện tại không gồm việc đọc ${WHAT[kind]}.`, hint: "Nâng gói ở trang tài khoản BizCity. Tệp tự đọc sau khi gói mở." };
}

/** Is this read allowed by the key's plan right now? Never throws: an internal error lets the read through (the model gate still stands). */
export async function readPlanGate(i: PlanGateInput): Promise<PlanGate> {
  if (i.tenantId <= 0) return { ok: true };
  try {
    const now = i.now ?? new Date();
    const q = await evaluate(i.tenantId, now.getTime());
    if (!q.ok) return planDenyOf(q.reason);
    const capKey = READ_CAPABILITY[i.kind];
    const cap = q.snapshot.capabilities?.[capKey];
    const denied = capabilityDenyOf(cap, i.kind);
    if (denied) return denied;
    if (cap && (typeof cap.per_day === "number" || typeof cap.per_thread_day === "number")) {
      const r = await checkQuota({ tenantId: i.tenantId, accountId: i.accountId, threadId: i.threadId, tool: capKey, wantUnits: 1, cap: { ...cap, per_thread_day: undefined }, now, tz: q.snapshot.tz ?? env.USAGE_TZ });
      if (!r.ok) return capabilityDenyOf({ allowed: false, reason: "quota_reached" }, i.kind)!;
    }
    return { ok: true };
  } catch {
    return { ok: true };
  }
}

/** One file read = one unit of `read_image` / `kho_read_document` in the usage book (what the plan's daily limit counts). Never throws. */
export async function meterRead(i: { tenantId: number; accountId: string; threadId: string; ref: string; kind: ReadKind }): Promise<void> {
  if (i.tenantId <= 0) return;
  await recordToolUsage({
    tenantId: i.tenantId,
    accountId: i.accountId,
    threadId: i.threadId,
    callId: `read-${i.ref}-${Date.now().toString(36)}`, // a person's "Đọc lại" is a second read: its own row
    tool: READ_CAPABILITY[i.kind],
    provider: "cell",
    unit: i.kind === "image" ? "image" : "item",
    units: 1,
    providerCostUsd: null,
    latencyMs: 0,
    ok: true,
    subjectRef: i.ref,
  }).catch(() => undefined);
}
