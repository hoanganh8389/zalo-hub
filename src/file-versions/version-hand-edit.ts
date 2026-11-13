/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-18 06:16 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §13 (R-FILE-VERSION v1.1, FV-11) — file chủ TỰ SỬA ngoài trợ lý (mở Word, sửa, gửi lại).

/**
 * Byte khác mọi bản đã ghi nhưng TÊN GỐC trùng một tài liệu đang làm trong cuộc trò chuyện ⇒ không đoán: hỏi MỘT câu
 * "đây là bản anh/chị tự sửa từ v3 phải không?". "đúng" ⇒ ghi thành bản kế tiếp (nguồn `owner_edit`, so đoạn / so ô với bản trước) và lần sửa sau lấy nó làm gốc;
 * "không" ⇒ tài liệu mới (họ mới v1). Câu khác ⇒ để nguyên câu hỏi, không nuốt lệnh mới của chủ. Hỏi chờ 30 phút.
 */
import { createStore, type Store } from "../agent/outreach-pending.js";
import { rootOf, versionWhen } from "./version-name.js";
import { diffAgainst, shaOf } from "./version-record.js";
import type { FamilyRecord, VersionEntry, VersionStore } from "./version-store.js";

export type HandEditPending = { family: string; fileName: string; root: string; lastV: number };
const GLOBAL = createStore<HandEditPending>(30 * 60_000);
export const handEditStoreForTest = (): Store<HandEditPending> => createStore<HandEditPending>(30 * 60_000);

// không nhận "ok / dạ / vâng" trơn: dễ là câu duyệt nháp gửi thay (doc 80) đang chờ cùng lúc
const YES = /^(?:dạ\s+)?(?:đúng|đúng rồi|đúng vậy|phải|phải rồi|đúng thế|chuẩn rồi|đúng bản đó|bản sửa tay|anh sửa tay|chị sửa tay|em sửa tay|tôi sửa tay|mình sửa tay)(?:\s+(?:ạ|nhé|nha|em))?[^\p{L}\p{N}]*$/iu;
const NO = /^(?:không phải|ko phải|khong phai|tài liệu khác|file khác|file mới|bản mới|không phải bản đó|không phải bản sửa)(?:\s+(?:đâu|ạ|nhé|em))?[^\p{L}\p{N}]*$/iu;

/** file vừa gửi có phải bản chủ sửa tay của một tài liệu đang làm không (pure trên sổ) */
export function detectHandEdit(store: VersionStore, thread: string, fileName: string, data: Buffer, nowMs: number): FamilyRecord | null {
  if (store.bySha(shaOf(data))) return null;
  const { root, ext } = rootOf(fileName);
  return store.findRoot(thread, root, ext, nowMs);
}

export function handEditQuestion(fileName: string, fam: FamilyRecord, tz: string): string {
  const last = fam.versions[fam.versions.length - 1]!;
  return `File «${fileName}» trùng tên với «${fam.root}» em đang làm (bản mới nhất v${last.v}, ${versionWhen(new Date(last.at), tz)}). Đây có phải bản Boss tự sửa từ v${last.v} không ạ? Nhắn “đúng” để em ghi thành v${last.v + 1} (bản Boss sửa tay) và sửa tiếp từ bản này, hoặc “không phải” nếu là tài liệu khác.`;
}

/** ghi câu hỏi chờ trả lời; trả câu hỏi để nối vào lời nhận file */
export function askHandEdit(ownerKey: string, fileName: string, fam: FamilyRecord, tz: string, nowMs: number, store: Store<HandEditPending> = GLOBAL): string {
  store.set(ownerKey, { family: fam.family, fileName, root: fam.root, lastV: fam.versions[fam.versions.length - 1]!.v }, nowMs);
  return handEditQuestion(fileName, fam, tz);
}

export type HandEditDeps = {
  ownerKey: string;
  store: VersionStore;
  thread: string;
  now: Date;
  tz: string;
  /** byte của một file trong kho chat theo tên (bản mới nhất) */
  loadByName(fileName: string): Buffer | null;
  pending?: Store<HandEditPending>;
};

/** câu trả lời "đúng / không" cho câu hỏi FV-11; câu khác ⇒ undefined (để luồng khác xử lý) */
export async function answerHandEdit(text: string, d: HandEditDeps): Promise<{ reply: string; entry?: VersionEntry } | undefined> {
  const pend = (d.pending ?? GLOBAL).get(d.ownerKey, d.now.getTime());
  if (!pend) return undefined;
  const t = text.normalize("NFC").trim();
  const yes = YES.test(t);
  if (!yes && !NO.test(t)) return undefined;
  (d.pending ?? GLOBAL).clear(d.ownerKey);
  const data = d.loadByName(pend.fileName);
  if (!data) return { reply: `Em không còn giữ file «${pend.fileName}» để ghi (có thể đã quá hạn). Boss gửi lại file giúp em nhé.` };
  const { root, ext } = rootOf(pend.fileName);
  const base = { file_name: pend.fileName, sha: shaOf(data), at: d.now.toISOString(), request: "", notes: [] as string[] };
  if (!yes) {
    d.store.start({ root, ext, thread: d.thread, first: { ...base, parent_v: null, origin: "owner_upload", request: "tài liệu chủ gửi", changed: [], added: [], removed: [], kept: "bản đầu" } });
    return { reply: `Dạ, em coi «${pend.fileName}» là tài liệu mới (bản v1), không nối vào «${pend.root}».` };
  }
  const fam = d.store.read(pend.family);
  const prev = fam?.versions[fam.versions.length - 1];
  if (!fam || !prev) return { reply: `Em không tìm thấy lịch sử của «${pend.root}» nữa; em coi «${pend.fileName}» là tài liệu mới.` };
  const prevDoc = d.loadByName(prev.file_name);
  const diff = await diffAgainst(ext, prevDoc, data, prev.v);
  const entry = d.store.append(fam.family, { ...base, parent_v: prev.v, origin: "owner_edit", request: "chủ tự sửa ngoài trợ lý rồi gửi lại", ...diff, notes: ["Bản do chủ sửa tay (Word/Excel) - trợ lý không soạn phần này"] });
  if (!entry) return { reply: "Em chưa ghi được lịch sử bản này (lỗi lưu), nhưng file vẫn dùng được bình thường ạ." };
  const bits: string[] = [];
  if (entry.changed.length > 0) bits.push(`đổi ${entry.changed.length} chỗ (vd ${entry.changed.slice(0, 3).map((c) => `${c.label}: «${c.from.slice(0, 30)}» → «${c.to.slice(0, 40)}»`).join("; ")})`);
  if (entry.added.length > 0) bits.push(`thêm ${entry.added.length} đoạn/dòng`);
  if (entry.removed.length > 0) bits.push(`bỏ ${entry.removed.length} đoạn/dòng`);
  return {
    entry,
    reply: `Em đã ghi «${pend.fileName}» là v${entry.v} của «${fam.root}» (Boss sửa tay từ v${prev.v})${bits.length > 0 ? `: ${bits.join(", ")}` : ""}. Lần sửa sau em lấy bản này làm gốc và giữ nguyên những chỗ Boss đã sửa.`,
  };
}
