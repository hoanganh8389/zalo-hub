/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 10:37 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 W3/W4 (R-BRAIN-SKELETON BS-5/BS-7a, doc 90 R120-01/02/05/06) — new file.

import { createHash } from "node:crypto";
import { contactOut } from "../agent/contact-ref.js";
import type { OutreachDraft, RecipientOutcome } from "./outreach-store.js";

/**
 * Một lần GỬI THAY có file đã gửi thật = MỘT việc (BS-5: giao cho người khác) với MỘT dòng sản phẩm trong sổ của chủ:
 *   kind `media.document.output`, khoá `job:od-<nháp>`, người nhận ⇒ `delivered_to` (h:… theo R-CONTACT-ID, không bao giờ UID / số điện thoại),
 *   việc `job_od<nháp>` đóng `done` ngay (không có job-event). Site kiểm quyền gửi ở nguồn khi người nhận cần lấy lại file (brain-access@1).
 * Câu ghi chú tự do "đã gửi hợp đồng…" vào notebook (PHASE-0.120 CT3) chỉ còn là đường lui khi site chưa có `journal.record`.
 * Thuần: chỉ dựng dữ liệu; lời gọi site do người gọi truyền vào.
 */
export const DELIVERY_KIND = "media.document.output";

export type DeliveryEntry = {
  kind: string;
  title: string;
  summary: string;
  idempotency_key: string;
  source_ref: string;
  card: Record<string, string | number>;
  delivered_to: string[];
  origin: { ref: string };
  job: { job_id: string; role: "output"; status: "done"; goal: string };
};

/** `od_<16 hex>` ⇒ `job_od<16 hex>` (khớp job_[0-9A-Za-z]{10,40}); khác dạng ⇒ "" */
export function deliveryJobId(draftId: string): string {
  const m = /^od_([0-9a-f]{8,38})$/.exec(draftId);
  return m ? `job_od${m[1]}` : "";
}

/** người nhận đã nhận thật ⇒ mã h:… của họ (cùng cách băm với lượt Zalo: contactOut(tenant, "zalo", số, uid)) */
export function recipientRefs(tenantId: number, accountId: string, results: readonly RecipientOutcome[]): string[] {
  const out: string[] = [];
  for (const r of results) {
    if (r.status !== "sent" || !r.threadId) continue;
    const ref = contactOut(tenantId, "zalo", accountId, r.threadId).platform_ref;
    if (/^h:[0-9a-f]{16}$/.test(ref) && !out.includes(ref)) out.push(ref);
  }
  return out.slice(0, 20);
}

/**
 * Dòng sổ cho một nháp đã gửi; null khi không có file, không ai nhận thật, hoặc mã nháp sai dạng (không bao giờ một dòng nửa vời).
 * `contractLines`: các dòng thẻ hợp đồng (bên B, số HĐ, tổng tiền…) khi file là hợp đồng do cell soạn.
 */
export function deliveryEntry(
  draft: Pick<OutreachDraft, "id" | "code" | "tenantId" | "accountId" | "attachment">,
  results: readonly RecipientOutcome[],
  at: string,
  contractLines: readonly string[] = [],
  /** [2026-10-21 11:32 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 R120-06 — file là hợp đồng do cell soạn ⇒ lần gửi vào CÙNG việc với bước soạn (contract-job.ts) */
  contractJob: { job_id: string; goal: string } | null = null,
): DeliveryEntry | null {
  if (!draft.attachment) return null;
  const jobId = contractJob && /^job_ct[0-9a-f]{16}$/.test(contractJob.job_id) ? contractJob.job_id : deliveryJobId(draft.id);
  const refs = recipientRefs(draft.tenantId, draft.accountId, results);
  const names = results.filter((r) => r.status === "sent").map((r) => r.name);
  if (!jobId || refs.length === 0) return null;
  const file = draft.attachment.fileName.slice(0, 120);
  const who = names.join(", ").slice(0, 160);
  const summary = [`Đã gửi cho ${who} lúc ${at}.`, ...contractLines].join(" · ").slice(0, 600);
  return {
    kind: DELIVERY_KIND,
    title: `Đã gửi: ${file}`.slice(0, 200),
    summary,
    idempotency_key: `job:od-${draft.id.slice(3)}`,
    source_ref: `outreach:${draft.code}`.slice(0, 120),
    card: { title: file, summary: `gửi ${names.length} người`, session: `outreach:${draft.code}` },
    delivered_to: refs,
    origin: { ref: `outreach:${createHash("sha256").update(draft.id).digest("hex").slice(0, 12)}` },
    job: { job_id: jobId, role: "output", status: "done", goal: (jobId === contractJob?.job_id ? contractJob.goal : `Gửi ${file} cho ${who}`).slice(0, 200) },
  };
}
