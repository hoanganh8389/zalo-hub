/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 11:32 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 W3 (R-BRAIN-SKELETON BS-5, doc 90 R120-06) — new file.

import { createHash } from "node:crypto";
import { contractCardLines, type GeneratedMeta } from "./generated-meta.js";

/**
 * Luồng hợp đồng (soạn → chủ xem / sửa → gửi khách) là MỘT việc (`JB-`), không phải các lượt rời:
 *   - mã việc tính lại được ở mọi bước từ chính bản ghi `generated-meta` của file (mẫu + bên B), không cần bảng mới;
 *     soạn lại cho cùng bên B theo cùng mẫu (chủ sửa) ⇒ cùng việc, thêm một dòng bản mới;
 *   - bước SOẠN ghi một dòng `biz.contract` (vai output, việc `reviewing` = chờ chủ duyệt);
 *   - bước GỬI ghi dòng sản phẩm có `delivered_to` (outreach/journal-delivery.ts) dưới CÙNG việc, việc chuyển `done`.
 * Mẫu không đánh dấu bên B ⇒ không gom được ⇒ việc theo chính file (mỗi file một việc), vẫn không bao giờ một dòng lạc.
 * Thuần: chỉ dựng dữ liệu.
 */
export const CONTRACT_KIND = "biz.contract";

const norm = (s: string): string => s.normalize("NFD").replace(/\p{M}+/gu, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** `job_ct<16 hex>` — khớp job_[0-9A-Za-z]{10,40} của job-link@1 */
export function contractJobId(accountId: string, meta: Pick<GeneratedMeta, "template" | "party">, fileSha: string): string {
  const party = norm(meta.party || "");
  const basis = party ? `${accountId}|${norm(meta.template)}|${party}` : `${accountId}|file|${fileSha}`;
  return `job_ct${createHash("sha256").update(basis).digest("hex").slice(0, 16)}`;
}

export function contractGoal(meta: Pick<GeneratedMeta, "template" | "party">): string {
  return (meta.party ? `Hợp đồng «${meta.template}» cho ${meta.party}` : `Hợp đồng «${meta.template}»`).slice(0, 200);
}

export type ContractDraftEntry = {
  kind: string;
  title: string;
  summary: string;
  idempotency_key: string;
  source_ref: string;
  card: Record<string, string | number>;
  origin: { ref: string };
  job: { job_id: string; role: "output"; status: "reviewing"; goal: string };
};

/** Dòng sổ của MỘT bản hợp đồng vừa soạn (một file = một dòng: cùng byte soạn lại ⇒ cùng khoá, không trùng). */
export function contractDraftEntry(accountId: string, fileSha: string, meta: GeneratedMeta): ContractDraftEntry | null {
  if (!/^[0-9a-f]{64}$/.test(fileSha) || !meta.template) return null;
  const sha16 = fileSha.slice(0, 16);
  const file = meta.fileName.slice(0, 120);
  return {
    kind: CONTRACT_KIND,
    title: `Hợp đồng nháp: ${file}`.slice(0, 200),
    summary: contractCardLines(meta).join(" · ").slice(0, 600),
    idempotency_key: `ct:${sha16}`,
    source_ref: `contract:${sha16}`,
    card: { title: file, template: meta.template.slice(0, 120), party: meta.party.slice(0, 160), changes: meta.changes.length, stage: "draft" },
    origin: { ref: `contract:${sha16}` },
    job: { job_id: contractJobId(accountId, meta, fileSha), role: "output", status: "reviewing", goal: contractGoal(meta) },
  };
}
