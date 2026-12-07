/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 10:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-C2 — client của `/api/doc-reads/*` (khớp tay với src/server/routes/doc-reads-routes.ts + src/documents/doc-read-log.ts).
// Không có chữ đã đọc ở đây: chỉ số đếm, mã, điểm (doc 35 §2 — riêng tư của tenant).
import { request } from "./dashboard-api-client";

export type DocReadUnits = { ocr_page?: number; stt_minute?: number; video_minute?: number };

export type DocReadsDaily = {
  day: string;
  totals: { files: number; ocr_page: number; stt_minute: number; video_minute: number; median_ms: number; hard_case?: number; sensitive?: number };
  by_media: Record<string, { files: number; full_pct: number }>;
  by_doc_type: Record<string, { files: number; sure_pct: number }>;
  by_status: Record<string, number>;
  by_book_state: Record<string, number>;
  gate_fail: Record<string, number>;
  last7: { day: string; files: number; full_pct: number }[];
  /** [2026-10-26 12:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 — tokens of the day's reads (cell ledger): real = provider count (operator), billed = what the client pays */
  tokens?: { real: number; billed: number; calls: number };
};

export type DocReadItem = {
  id: number;
  created_at: string;
  journal_ref: string | null;
  media: string;
  status: string;
  pages_total: number;
  pages_read: number;
  pages_failed: number[];
  units: DocReadUnits;
  doc_type: string | null;
  book_state: string;
  book_refs: string[];
  reason: string | null;
  model: string;
  ms: number;
  subject_ref: string;
  tenant_id: number;
  client: string;
  account: string;
  channel: string;
  method: string;
  mime: string;
  bytes: number;
  doc_type_conf: number | null;
  sensitive: boolean;
  book_family: string | null;
  book_reason: string | null;
  prompt_version: string;
  contract_version: string;
  gates: Record<string, boolean | string>;
  hard_case: boolean;
  attempt: number;
  /** [2026-10-26 12:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 — tokens of this file in the cell ledger (rows carrying its subject_ref) */
  tokens?: { real: number; billed: number; calls: number };
};

export type DocReadsQuery = { day?: string; tenant?: string; account?: string; status?: string; doc_type?: string; book_state?: string; cursor?: number; limit?: number };
export type EntryMetaStatus = { backfill_per_sweep: number; sweep_every_min: number; queued_today: number; tenants: import("./reader-status").EntryMetaTenantStat[] };
export type { EntryMetaTenantStat } from "./reader-status";
export { readerStatusText } from "./reader-status";

const qs = (o: Record<string, string | number | undefined>) =>
  Object.entries(o)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join("&");

export const docReadsApi = {
  daily: (q: { day: string; tenant?: string; account?: string }) => request<DocReadsDaily>(`/api/doc-reads/daily?${qs(q)}`),
  list: (q: DocReadsQuery) => request<{ items: DocReadItem[]; next_cursor: number | null }>(`/api/doc-reads?${qs(q)}`),
  reread: (id: number) => request<{ queued: "queued" | "duplicate" | "capped" | "off" }>(`/api/doc-reads/${id}/reread`, { method: "POST" }),
  /** [2026-10-26 12:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 — tenants of the log with their domain: "domain · k-4560" */
  tenants: () => request<{ tenants: { tenant_id: number; label: string }[] }>("/api/doc-reads/tenants"),
  entryMetaStatus: () => request<EntryMetaStatus>("/api/entry-meta/status"),
};

/** ngày hôm nay theo giờ VN (UTC+7, không đổi giờ mùa) */
export const todayVn = (): string => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
export const shiftDay = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export const MEDIA_LABEL: Record<string, string> = { image: "Ảnh", pdf: "PDF có chữ", pdf_scan: "PDF scan", office: "Office", audio: "Ghi âm", video: "Video", text: "Văn bản" };
export const STATUS_LABEL: Record<string, string> = { running: "Đang đọc", full: "Đọc đủ", partial: "Đọc dở", failed: "Lỗi", skipped: "Bỏ qua" };
export const BOOK_LABEL: Record<string, string> = { none: "Không mời", offered: "Đã mời (chờ trả lời)", recorded: "Đã ghi sổ", declined: "Không ghi", expired: "Hết hạn chưa trả lời" };
export const METHOD_LABEL: Record<string, string> = { text_layer: "lớp chữ", ocr: "OCR", mixed: "lớp chữ + OCR", stt: "giọng nói", video: "video", none: "—" };
/** nhãn của 18 khoá contracts/DOC-TYPES-v1.json + unknown */
export const DOC_TYPE_LABEL: Record<string, string> = {
  invoice: "Hoá đơn",
  receipt_in: "Phiếu thu",
  receipt_out: "Phiếu chi / uỷ nhiệm chi",
  bill: "Biên lai / bill bán lẻ",
  bank_statement: "Sao kê / biến động số dư",
  quote: "Báo giá",
  order: "Đơn hàng / phiếu giao hàng",
  contract: "Hợp đồng / phụ lục",
  minutes: "Biên bản",
  drawing: "Bản vẽ kỹ thuật",
  tech_dossier: "Hồ sơ kỹ thuật",
  handwritten_note: "Ghi chú chép tay",
  id_card: "Giấy tờ tuỳ thân / giấy phép",
  admin_letter: "Công văn / giấy tờ hành chính",
  business_card: "Danh thiếp",
  customer_form: "Phiếu thông tin khách",
  photo: "Ảnh thường",
  other: "Khác",
  unknown: "Chưa phân loại",
};
