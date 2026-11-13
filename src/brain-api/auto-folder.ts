/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-26 12:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 (owner: "tự động vào từng nhóm theo LLM phân tích hoặc theo yêu cầu của chủ là Lưu vào kho tri thức sản phẩm") — new file.
// After a file is read and understood (doc.type chosen by the model from DOC-TYPES-v1), the cell files it into the Kho tri thức folder of that KIND of paper, through the site's own
// `vault.move` — which accepts a folder NAME or alias ("Pháp lý", "Sản phẩm"), so it follows the owner's own folder list whatever numbers it uses (0.136 aliases). Rules:
//   · the owner's choice always wins: a row that already has a folder (meta.folder) is never moved; a later "lưu vào kho sản phẩm" in chat moves it (vault.move is a plain set);
//   · only when the model was sure of the type (conf ≥ 0.7 when given), never for sensitive papers (id_card, bank_statement: they stay unfiled for the owner to decide);
//   · best effort: an unknown folder name / any refusal is a log line, never a failed read.
import type { DocMeta, DocType } from "./doc-meta.js";

/** type ⇒ the folder NAME the site resolves by alias. Types missing here are left unfiled (minutes, photo, other, handwritten note, id_card, bank_statement). */
export const AUTO_FOLDER_NAME: Readonly<Partial<Record<DocType, string>>> = {
  invoice: "Tài chính",
  receipt_in: "Tài chính",
  receipt_out: "Tài chính",
  bill: "Tài chính",
  order: "Tài chính",
  contract: "Pháp lý",
  admin_letter: "Pháp lý",
  quote: "Sản phẩm",
  drawing: "Sản phẩm",
  tech_dossier: "Sản phẩm",
  business_card: "Chăm sóc khách hàng",
  customer_form: "Chăm sóc khách hàng",
};

export const AUTO_FOLDER_MIN_CONF = 0.7;

/** the folder name to file a read paper under, or null (unsure / sensitive / no folder for that kind). Pure. */
export function autoFolderOf(doc: DocMeta | null | undefined): string | null {
  if (!doc || doc.sensitive) return null;
  if (doc.type_conf !== undefined && doc.type_conf < AUTO_FOLDER_MIN_CONF) return null;
  return AUTO_FOLDER_NAME[doc.type] ?? null;
}
