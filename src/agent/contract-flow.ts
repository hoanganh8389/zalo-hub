/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-18 14:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 K1/K3/K4/K5/K6/K7 — luồng "soạn hợp đồng từ FILE MẪU" do CELL điều khiển. Model qua provider này không gọi được tool, nên cell tự quyết và tự gọi;
// model chỉ làm hai lời gọi nhỏ KHÔNG tool (① đề xuất trường của file mẫu, ② trích giá trị + điều khoản dặn thêm), mỗi cái đi qua kiểm bằng mã.
/**
 * Trạng thái (kho 20 phút theo `account:thread`): no_sample · confirm · pick · values · notes; sau khi dựng file: `after` (30 phút) cho "lưu làm mẫu" và "sửa …".
 *   câu lệnh soạn hợp đồng ⇒ tìm mẫu (file .docx chủ vừa gửi → mẫu đã đăng ký → .docx trong kho chat) ⇒ 0: hỏi gửi mẫu / tự soạn · 1: hỏi xác nhận · nhiều: liệt kê chọn
 *   ⇒ đọc file; chưa là mẫu đã đăng ký thì LLM ① đề xuất trường (kiểm `validateFieldDefs`, thử lại 1 lần kèm lỗi) ⇒ LLM ② trích giá trị từ lời chủ ⇒ `planCompose`
 *   ⇒ thiếu thì hỏi MỘT câu gộp (+ "lưu ý gì thêm?") ⇒ đủ thì hỏi lưu ý (một lần) ⇒ dựng: `fillDocx` (thay chữ trong .docx GỐC) + `insertParagraphsAfter` (đoạn dặn thêm, tô vàng) ⇒ kiểm sót chữ cũ
 *   ⇒ lưu `gen-…` + meta (cổng gửi 0.120 nhận ra "hợp đồng do cell soạn") ⇒ gửi file cho CHỦ xem + bảng "Đã thay / Đã thêm". Gửi khách đi cổng gửi thay (doc 80), vẫn cần chủ duyệt.
 * Không đọc được / không phải lệnh ⇒ `undefined` (đường cũ). Pure + tiêm phụ thuộc.
 */
import { BLANK_MARK, countOccurrences, planCompose, squash, validateFieldDefs, type TemplateField } from "../contract-templates/compose.js";
import { draftPrompt, fieldsPrompt, parseDraft, parseFields, parseValues, valuesPrompt, type ClauseEdit, type ExtraClause, type PromptField } from "../contract-templates/contract-llm.js";
import type { DocumentBlock } from "../documents/document-content-schema.js";
import { findSamples, pickSample, type Sample, type SampleJournal } from "../contract-templates/sample-finder.js";
import { createPartOf } from "./outreach-handoff.js";
import { rootOf as rootOfName, versionedName } from "../file-versions/version-name.js";
import { diffAgainst, shaOf } from "../file-versions/version-record.js";
import type { FamilyRecord, VersionEntry, VersionStore } from "../file-versions/version-store.js";
import { diffParagraphs, historyBlock, versionHeadline } from "../file-versions/version-text.js";
import { docxParagraphTexts, insertParagraphsAfter, type Placed } from "../documents/docx-insert.js";
import { fillDocx } from "../documents/docx-fill.js";
import * as copy from "./contract-copy.js";
import { createStore, parseChoice, type Store } from "./outreach-pending.js";
import type { SmallLlm } from "./outreach-wording.js";


/* ───────────────────────────── nhận lệnh ───────────────────────────── */

// [2026-10-24 06:07 PM Johnny Chu - Chu Hoàng Anh] R-DIRECT-FIRST (owner 17:4x "soạn cho anh cái hợp đồng thuê nhà" went to the planner): the polite fillers between the verb and
// "hợp đồng" (cho · giúp · anh · chị · cái · một…, up to 5) no longer count against the 2 free words — "tạo lịch nhắc ký hợp đồng" (3 free words) still is not a contract request
const CREATE_CONTRACT = /(?<!\p{L})(?:soạn|làm|lập|tạo|viết|chuẩn bị|dựng)\s+(?:(?:cho|giúp|giùm|dùm|hộ|anh|chị|em|mình|tôi|tớ|bạn|cái|chiếc|một|1|bản|lại|thử|nhanh)\s+){0,5}(?:\p{L}+\s+){0,2}?(?:một\s+|1\s+)?(?:bản\s+)?hợp đồng(?!\p{L})/iu;
const SAVE_TEMPLATE = /(?<!\p{L})(?:lưu|đăng ký|lấy)\s+(?:file\s+(?:này|vừa gửi|vừa soạn)\s+|hợp đồng\s+(?:này\s+)?|bản\s+(?:này\s+)?)?(?:làm|thành)\s+(?:hợp đồng\s+)?mẫu(?!\p{L})/iu;

export const isContractRequest = (text: string): boolean => CREATE_CONTRACT.test(text.normalize("NFC")) && !SAVE_TEMPLATE.test(text.normalize("NFC"));
// [2026-10-27 12:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 fix (owner 27/10 00:15: "ok" / "lưu đi em" after a drafted contract) — right after a contract was built (after / draft state) a plain "lưu", "lưu đi", "lưu đi em", "ok lưu" IS the answer to our "lưu làm mẫu" offer. SAVE_TEMPLATE wanted the words "làm mẫu", so the
// plain words fell to the model, which invented a second question and a false "chưa đọc được file". A bare "ok" is only an acknowledgement (never asked again, never a save).
const SAVE_PLAIN = /^(?:(?:ok|oke|ừ|ừm|vâng|dạ)[\s,]+)?lưu(?:\s+(?:đi|luôn|giúp|giùm|nhé|nha|hộ))*(?:\s+(?:em|anh|chị|ạ))?[^\p{L}\p{N}]*$/iu;
const BARE_OK = /^(?:ok|oke|okie|okay|ừ|ừm|được|vâng|dạ|rồi|tốt|ổn|đạt)(?:\s+(?:em|ạ|nhé|nha))?[^\p{L}\p{N}]*$/iu;
export const isPlainSave = (text: string): boolean => SAVE_PLAIN.test(text.normalize("NFC").trim());
export const isBareOk = (text: string): boolean => BARE_OK.test(text.normalize("NFC").trim());
export const isSaveTemplate = (text: string): boolean => SAVE_TEMPLATE.test(text.normalize("NFC"));

/** "lưu làm mẫu tên Hợp đồng thuê nhà" ⇒ "Hợp đồng thuê nhà" */
export function templateNameOf(text: string): string {
  const m = /(?:tên|là|:)\s+(.{3,80}?)[^\p{L}\p{N}]*$/iu.exec(text.normalize("NFC").replace(SAVE_TEMPLATE, " "));
  return m ? m[1]!.trim() : "";
}

const NO_NOTES = /^(?:không|ko|khong|không có|không cần|chưa có|hết|xong|soạn đi|soạn luôn|làm đi|làm luôn|cứ soạn|ok|oke|okie|được|được rồi|vâng|dạ)[^\p{L}\p{N}]*$/iu;
const YES = /^(?:có|đúng|phải|ừ|ừm|uh|ok|oke|okie|được|vâng|dạ|dùng|dùng mẫu này|đúng rồi|chuẩn|soạn đi|soạn theo)[^\p{L}\p{N}]*$/iu;
const NO = /^(?:không|ko|khong|không phải|sai|mẫu khác|khác|không đúng)[^\p{L}\p{N}]*$/iu;
const CANCEL = /^(?:huỷ|hủy|thôi|bỏ|dừng|không soạn nữa|thôi không soạn)[^\p{L}\p{N}]*$/iu;
// [2026-10-18 11:29 PM Johnny Chu - Chu Hoàng Anh] TOOL-ROUTER v1.3 — ca 23:20 "em soạn mới đi" / "soạn đi" (chưa có mẫu) không vào nhánh tự soạn
const SELF_WRITE = /(?:tự soạn|em soạn mẫu|soạn mẫu mới|soạn mới|tự viết|^\s*(?:ừ\s*,?\s*|ok\s*,?\s*)?(?:em\s+)?(?:soạn|viết)\s+(?:đi|luôn|giúp|cho|nhé|nha)(?=[\s.,!]|$))/iu;
const EDIT = /^(?:sửa|đổi|thay|cập nhật|chỉnh)(?:\s+(?:lại|thành|là))?\s*[:：]?\s+(.{2,})$/isu;

// [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §12 A2 — "soạn như vậy nhé, xong gửi anh bản nháp" (ca thật 16:04) = dựng luôn
const GO_BUILD = /(?<!\p{L})(?:(?:soạn|làm|dựng|viết)\s+(?:như\s+(?:vậy|thế)|thế|vậy|luôn|đi)|cứ\s+(?:như\s+)?(?:thế|vậy)|như\s+(?:vậy|thế)\s+(?:là\s+)?(?:được|ok|nhé|nha|đi))(?!\p{L})/iu;
export const isNoNotes = (t: string): boolean => NO_NOTES.test(t.normalize("NFC").trim()) || GO_BUILD.test(t.normalize("NFC"));

/**
 * [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §12 B — chủ đòi lại FILE cho chính mình: "gửi file word cho anh", "gửi lại file", "file đâu".
 * Người nhận chỉ là danh xưng (không kèm tên) ⇒ là chủ; "gửi file cho anh Truyền" KHÔNG khớp (đó là việc gửi thay, doc 80).
 */
const RESEND_OWNER =
  /^(?:em\s+)?(?:gửi|gởi|đưa|cho)\s+(?:lại\s+)?(?:(?:anh|chị|mình|tôi|tao)\s+)?(?:cái\s+)?(?:file|tệp|bản)(?:\s+(?:word|docx|hợp đồng|nháp|đó|này|kia|vừa soạn|vừa sửa|mới|đã sửa|đã soạn|lại))*(?:\s+(?:cho|để)\s+(?:anh|chị|mình|tôi|em|tao)(?:\s+(?:xem|coi|kiểm tra|duyệt))?)?(?:\s+(?:nhé|nha|đi|với|ạ|luôn|em))*[^\p{L}\p{N}]*$|^(?:file|bản|tệp)(?:\s+(?:word|hợp đồng|nháp))?\s+đâu(?:\s+(?:rồi|em|vậy))*[^\p{L}\p{N}]*$/iu;
export const isResendToOwner = (t: string): boolean => RESEND_OWNER.test(t.normalize("NFC").trim());

// [2026-10-18 04:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §11 — giám đốc "soạn LẠI / sửa / đổi … sang …" chính hợp đồng của mình: chỉ đổi điều chủ nói, còn lại GIỮ NGUYÊN, không hỏi lại
const REVISE = /(?<!\p{L})(?:(?:soạn|làm|viết|sửa|chỉnh|điều chỉnh)\s+lại|sửa|chỉnh|đổi|thay đổi|cập nhật|chuyển)(?!\p{L})|(?<!\p{L})sang\s+(?!tên(?!\p{L}))/iu;
export const isReviseRequest = (t: string): boolean => REVISE.test(t.normalize("NFC"));

/**
 * [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §12 A5 — ca thật 16:23: chủ nhắn "soạn lại" rồi DÁN nội dung muốn có ("Điều 2.4: Bên B đã đặt cọc 30% …")
 * ngay sau khi gửi file hợp đồng: không có chữ "hợp đồng" sát động từ ⇒ `isContractRequest` không nhận ⇒ lượt rơi về model ⇒ model bịa "đã sửa lại hợp đồng", "đang chuẩn bị file Word".
 * Đầu tin là "soạn / sửa / chỉnh / làm / viết lại" VÀ đang có việc hợp đồng (file vừa soạn, hoặc .docx chủ gửi ≤ 60 phút) ⇒ là lệnh soạn lại hợp đồng đó.
 */
const REDO_HEAD = /^\s*(?:em\s+)?(?:soạn|sửa|chỉnh|làm|viết|điều chỉnh)\s+lại(?!\p{L})/iu;
export const isRedoHead = (t: string): boolean => REDO_HEAD.test(t.normalize("NFC"));

/* ───────────────────────────── trạng thái ───────────────────────────── */

type SampleRef = Sample;
type Session = {
  stage: "no_sample" | "confirm" | "pick" | "values" | "notes" | "selfwrite";
  request: string;
  samples: SampleRef[];
  chosen?: SampleRef;
  fields?: TemplateField[];
  answers: string[];
  values: Record<string, string>;
  extra: ExtraClause[];
  notesAsked: boolean;
  /** câu ĐANG CÓ trong file cần sửa (doc 82 §11) */
  edits?: ClauseEdit[];
  /** soạn lại chính hợp đồng này: trường chủ không nhắc giữ nguyên */
  revise?: boolean;
  /** họ phiên bản (file-version@1) đang sửa — §13 */
  family?: string;
};
type After = { sample: SampleRef; fields: TemplateField[]; values: Record<string, string>; extra: ExtraClause[]; answers: string[]; fileName: string; edits?: ClauseEdit[]; revise?: boolean; family?: string };

/** [K8] bản hợp đồng do cell/LLM TỰ soạn (chưa có mẫu): giữ lời chủ để "sửa …" soạn lại; "lưu làm mẫu" dùng file đã gửi (kho chat) */
type Draft = { answers: string[]; fileName: string; family?: string };
export type ContractStores = { session: Store<Session>; after: Store<After>; draft: Store<Draft> };
export const defaultContractStores = (): ContractStores => ({ session: createStore<Session>(20 * 60_000), after: createStore<After>(30 * 60_000), draft: createStore<Draft>(30 * 60_000) });
const GLOBAL = defaultContractStores();
// [2026-10-18 Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — "phiên mới": bỏ phiên soạn hợp đồng đang dở
export function resetContractState(ownerKey: string): void {
  GLOBAL.session.clear(ownerKey);
  GLOBAL.after.clear(ownerKey);
  GLOBAL.draft.clear(ownerKey);
}

export type ContractDeps = {
  now: Date;
  tz: string;
  ownerKey: string;
  /** MỌI file .docx trong kho chat của chủ */
  chatDocs(): { relPath: string; fileName: string; savedAt: number }[];
  loadDoc(relPath: string): Buffer | null;
  templates(): { id: string; name: string; fileName: string; savedAt: string; fields: TemplateField[] }[];
  readTemplate(id: string): Buffer | null;
  // [2026-10-18 Johnny Chu - Chu Hoàng Anh] PHASE-0.120 K2 — sổ tài liệu: các hàng doc của gói doc_index và lấy file gốc theo mã (vắng ⇒ bỏ nguồn journal)
  journalDocs?(): Promise<SampleJournal[]>;
  fetchJournalFile?(docCode: string): Promise<{ data: Buffer; fileName: string } | { error: "unavailable" | "not_docx" }>;
  extractText(data: Buffer): Promise<string>;
  llm?: SmallLlm;
  persist(fileName: string, data: Buffer): void;
  saveMeta(fileSha: string, meta: { template: string; fileName: string; at: string; party: string; changes: { label: string; to: string }[]; parties?: string[] }): void;
  sha(data: Buffer): string;
  deliver(fileName: string, data: Buffer, caption: string): Promise<string>;
  saveTemplate(input: { name: string; fileName: string; data: Buffer; fields: TemplateField[] }, replace: boolean): { ok: true; name: string } | { ok: false; message: string };
  rate(): { ok: true } | { ok: false; reason: string };
  safeName(raw: string): string;
  /** dựng .docx từ các khối văn bản (K8) */
  render(blocks: DocumentBlock[], meta: { title?: string }): Promise<Buffer>;
  /** [doc 82 §11] tệp KHÔNG phải .docx chủ vừa gửi (PDF, Excel, TXT…) đã đọc thành chữ - chưa có mẫu Word thì soạn mới DỰA TRÊN chúng, không hỏi lại */
  recentContext?(): Promise<{ name: string; text: string }[]>;
  /** [2026-10-18 05:10 PM Johnny Chu - Chu Hoàng Anh] doc 82 §13 (R-FILE-VERSION) — sổ phiên bản bền của số này + cuộc trò chuyện; vắng ⇒ vẫn đặt tên theo phiên bản nhưng không ghi sổ */
  versions?: { store: VersionStore; thread: string };
  stores?: ContractStores;
  log?: (msg: string, data?: Record<string, unknown>) => void;
};
export type ContractResult = { reply: string } | undefined;

const dayOf = (d: Date, tz: string): string => new Intl.DateTimeFormat("vi-VN", { timeZone: tz, day: "2-digit", month: "2-digit", year: "numeric" }).format(d);
const ymdOf = (d: Date, tz: string): string => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d).replace(/-/g, "");

const toLine = (s: SampleRef): copy.SampleLine => ({ name: s.name, savedAt: s.savedAt, source: s.source });

async function ask(deps: ContractDeps, p: { system: string; user: string }, maxTokens: number, timeoutMs: number): Promise<string | undefined> {
  if (!deps.llm) return undefined;
  try {
    const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), timeoutMs + 2000).unref?.());
    return await Promise.race([deps.llm(p.system, p.user, { maxTokens, timeoutMs }), timeout]);
  } catch (err) {
    deps.log?.("contract.llm_error", { err: err instanceof Error ? err.message : String(err) });
    return undefined;
  }
}

/** file mẫu; journal tải qua site và nhớ 10 phút (đỡ tải lại ở mỗi bước) */
const journalCache = new Map<string, { at: number; data: Buffer }>();
export const resetJournalCacheForTest = (): void => journalCache.clear();
type Loaded = { ok: true; data: Buffer } | { ok: false; reply: string };
async function loadSample(s: SampleRef, deps: ContractDeps): Promise<Loaded> {
  if (s.source === "journal") {
    const ck = `${deps.ownerKey}|${s.docCode}`;
    const hit = journalCache.get(ck);
    if (hit && deps.now.getTime() - hit.at <= 10 * 60_000) return { ok: true, data: hit.data };
    const r = deps.fetchJournalFile ? await deps.fetchJournalFile(s.docCode).catch(() => ({ error: "unavailable" as const })) : { error: "unavailable" as const };
    if ("error" in r) return { ok: false, reply: r.error === "not_docx" ? copy.journalNotDocxCopy(s.name) : copy.journalUnavailableCopy(s.name) };
    if (journalCache.size >= 2) journalCache.delete(journalCache.keys().next().value as string);
    journalCache.set(ck, { at: deps.now.getTime(), data: r.data });
    return { ok: true, data: r.data };
  }
  const data = s.source === "template" ? deps.readTemplate(s.templateId) : deps.loadDoc(s.relPath);
  return data ? { ok: true, data } : { ok: false, reply: copy.cantOpenCopy(s.name) };
}

/** ① các trường của một file chưa phải mẫu: LLM đề xuất, mã kiểm với chữ THẬT của file, thử lại một lần kèm lỗi */
async function proposeFields(text: string, deps: ContractDeps): Promise<TemplateField[] | undefined> {
  let errors: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const p = fieldsPrompt(text, errors);
    const raw = await ask(deps, p, 3500, 40_000);
    if (raw === undefined) return undefined;
    const parsed = parseFields(raw);
    if (!parsed.ok) {
      errors = [parsed.error];
      continue;
    }
    const check = validateFieldDefs(parsed.fields, text);
    deps.log?.("contract.fields", { via: "llm", n: parsed.fields.length, ok: check.ok, retry: attempt });
    if (check.ok) return parsed.fields;
    errors = check.errors;
  }
  return undefined;
}

function headingsOf(data: Buffer): string[] {
  const paras = docxParagraphTexts(data).map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean);
  const heads = paras.filter((p) => /^(điều|mục|chương|phần)\s*\d*/i.test(p));
  return (heads.length >= 3 ? heads : paras.filter((p) => p.length >= 12).slice(0, 30)).slice(0, 40);
}

/* ───────────────────────────── cổng vào ───────────────────────────── */

export async function runContractFlow(text: string, d: ContractDeps): Promise<ContractResult> {
  const t = text.normalize("NFC").trim();
  if (!t) return undefined;
  const stores = d.stores ?? GLOBAL;
  const nowMs = d.now.getTime();
  const key = d.ownerKey;
  const session = stores.session.get(key, nowMs);
  const after = stores.after.get(key, nowMs);

  // §12 B: chủ đòi lại file vừa soạn ⇒ cell giao lại đúng file đó (không để model nói "hệ thống lỗi")
  if (isResendToOwner(t)) {
    const r = await resendToOwner(after?.fileName ?? stores.draft.get(key, nowMs)?.fileName, d);
    if (r) return r;
  }

  if (session) {
    if (CANCEL.test(t)) {
      stores.session.clear(key);
      return { reply: copy.cancelContractCopy() };
    }
    // một lệnh soạn MỚI ở giai đoạn chưa chọn mẫu ⇒ bắt đầu lại (chủ vừa gửi file mẫu rồi nhắn lại)
    if ((session.stage === "no_sample" || session.stage === "confirm" || session.stage === "pick") && isContractRequest(t)) return start(t, d, stores);
    if (session.stage === "no_sample") {
      if (SELF_WRITE.test(t)) {
        stores.session.set(key, { ...session, stage: "selfwrite", answers: [session.request, t].filter(Boolean) }, nowMs);
        return { reply: copy.askSelfWrite() };
      }
      return undefined;
    }
    if (session.stage === "selfwrite") return selfWrite({ ...session, answers: [...session.answers, t] }, d, stores);
    if (session.stage === "confirm") {
      if (YES.test(t)) return choose(session, session.samples[0]!, d, stores);
      if (NO.test(t)) {
        stores.session.set(key, { ...session, stage: "no_sample" }, nowMs);
        return { reply: copy.askOtherSample() };
      }
      return undefined;
    }
    if (session.stage === "pick") {
      const pick = parseChoice(t, session.samples.map((s) => s.name));
      if (pick && pick.length === 1) return choose(session, session.samples[pick[0]!]!, d, stores);
      if (NO.test(t)) {
        stores.session.set(key, { ...session, stage: "no_sample" }, nowMs);
        return { reply: copy.askOtherSample() };
      }
      return undefined;
    }
    if (session.stage === "notes" && isNoNotes(t)) return build(session, d, stores);
    return gather({ ...session, answers: [...session.answers, t] }, d, stores);
  }

  // [2026-10-27 12:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 fix (owner 27/10 00:15: "ok" / "lưu đi em" after a drafted contract)
  const built = after ?? stores.draft.get(key, nowMs);
  if (built) {
    if (isPlainSave(t)) return after ? saveAfter(after, t, d, stores) : saveRecent(t, d, stores);
    if (isBareOk(t)) return { reply: copy.okAfterBuiltCopy() };
  }

  // sau khi đã dựng file
  if (after) {
    if (isSaveTemplate(t)) return saveAfter(after, t, d, stores);
    const e = EDIT.exec(t);
    if (e) return gather({ stage: "values", request: "", samples: [], chosen: after.sample, fields: after.fields, answers: [...after.answers, e[1]!], values: { ...after.values }, extra: [...after.extra], notesAsked: true, edits: [...(after.edits ?? [])], revise: after.revise, family: after.family }, d, stores);
  }
  const draft = stores.draft.get(key, nowMs);
  if (draft) {
    const e = EDIT.exec(t);
    if (e && !isSaveTemplate(t)) return selfWrite({ stage: "selfwrite", request: "", samples: [], answers: [...draft.answers, e[1]!], values: {}, extra: [], notesAsked: true, family: draft.family }, d, stores);
  }
  if (isSaveTemplate(t)) return saveRecent(t, d, stores);
  if (isContractRequest(t)) return start(t, d, stores);
  // §12 A5: "soạn lại" + nội dung dán vào, khi đang có việc hợp đồng
  if (isRedoHead(t)) {
    if (after) return gather({ stage: "values", request: "", samples: [], chosen: after.sample, fields: after.fields, answers: [...after.answers, t], values: { ...after.values }, extra: [...after.extra], notesAsked: true, edits: [...(after.edits ?? [])], revise: true, family: after.family }, d, stores);
    if (draft) return selfWrite({ stage: "selfwrite", request: "", samples: [], answers: [...draft.answers, t], values: {}, extra: [], notesAsked: true, family: draft.family }, d, stores);
    if (d.chatDocs().some((x) => nowMs - x.savedAt <= 60 * 60_000)) return start(t, d, stores);
  }
  return undefined;
}

/** file cell tự tạo nằm trong kho chat dưới mã `gen<ts>` (deliverFile, S120-B6) */
const GENERATED = /(?:^|[/_-])(?:doc-)?gen\d+--/;

/**
 * Giao lại file: tên file vừa soạn trong phiên (after/draft) ⇒ bản mới nhất mang tên đó; không còn phiên ⇒ file .docx do CELL tạo mới nhất ≤ 60 phút.
 * Không có file nào ⇒ nói thật "chưa soạn file nào" (không bao giờ "lỗi hệ thống").
 */
async function resendToOwner(fileName: string | undefined, d: ContractDeps): Promise<ContractResult> {
  const docs = d.chatDocs().sort((a, b) => b.savedAt - a.savedAt);
  const pick = (fileName ? docs.find((x) => x.fileName === fileName) : undefined) ?? docs.find((x) => GENERATED.test(x.relPath) && d.now.getTime() - x.savedAt <= 60 * 60_000);
  // [2026-11-14 07:04 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 / R-ASSISTANT-FIRST AF-12 (ca thật 19:02–19:04: "tìm file bản vẽ vogt" ⇒ TL-7302, rồi "gửi anh file đó" ⇒ code trả
  // "Em chưa soạn file nào…") — no contract session file and no file the cell just made ⇒ the turn goes to the MODEL (it knows the file just found and has send_document);
  // a code step never answers for the model. With a contract session the old resend stays.
  if (!pick) return fileName ? { reply: copy.cantOpenCopy(fileName) } : undefined;
  const data = d.loadDoc(pick.relPath);
  if (!data) return { reply: copy.cantOpenCopy(pick.fileName) };
  try {
    await d.deliver(pick.fileName, data, copy.resendCaption(pick.fileName));
  } catch (err) {
    return { reply: `Em chưa gửi lại được file «${pick.fileName}»: ${err instanceof Error ? err.message : String(err)}` };
  }
  d.log?.("contract.resend", { fromSession: !!fileName });
  return { reply: copy.resentCopy(pick.fileName) };
}

/* ───────────────────────────── ① tìm mẫu ───────────────────────────── */

async function start(request: string, d: ContractDeps, stores: ContractStores): Promise<ContractResult> {
  stores.session.clear(d.ownerKey);
  if (!d.llm) return undefined; // không có nhà cung cấp AI: để lượt chạy như cũ
  const samples = findSamples({
    text: request,
    now: d.now.getTime(),
    chatDocs: d.chatDocs(),
    templates: d.templates().map((t) => ({ id: t.id, name: t.name, fileName: t.fileName, savedAt: t.savedAt })),
    journal: await (d.journalDocs?.() ?? Promise.resolve([])).catch(() => []),
  });
  // [doc 82 §11] model chỉ thấy phần TẠO của câu gộp: "rồi gửi anh Truyền" là người NHẬN, không phải bên ký
  const ask1 = createPartOf(request);
  const revise = isReviseRequest(ask1);
  const base: Session = { stage: "no_sample", request, samples, answers: [ask1], values: {}, extra: [], notesAsked: revise, revise };
  const picked = pickSample(samples);
  d.log?.("contract.sample", { n: samples.length, sources: samples.map((s) => s.source), picked: picked ? picked.source : null, hits: picked?.hits ?? 0, revise });
  // [2026-10-24 06:07 PM Johnny Chu - Chu Hoàng Anh] R-DIRECT-FIRST (owner 18:0x) — a sample found in the REGISTER (or an older chat file): send the sample to the owner first (small win),
  // the LLM provider reads it as the reference and writes the new contract, the document tool makes the Word — no "theo mẫu này không?", no list to pick from.
  // The 0.120 fill path stays for what the owner handed over on purpose: a registered template or the file just sent (CT1/CT2: the clauses are not rewritten).
  const fromRegister = (s: SampleRef): boolean => s.source === "journal" || s.source === "chat";
  const target = picked ?? (samples.length > 0 && samples.every(fromRegister) ? samples[0]! : null);
  if (target && fromRegister(target)) return draftFromSample(base, target, samples.length, d, stores);
  // chủ vừa gửi file / tên khớp rõ một mẫu ⇒ dùng luôn, KHÔNG hỏi "theo mẫu nào" (giám đốc đã đưa mẫu rồi)
  if (picked) {
    const r = await choose(base, picked, d, stores);
    return r && !r.reply.includes(picked.name) ? { reply: `${copy.usingSampleCopy(toLine(picked))}\n\n${r.reply}` } : r;
  }
  if (samples.length === 0) {
    // chưa có mẫu Word nhưng chủ vừa gửi tài liệu khác (PDF, Excel, ghi chú…) ⇒ soạn mới DỰA TRÊN tài liệu đó, không hỏi
    const ctx = (await (d.recentContext?.() ?? Promise.resolve([])).catch(() => [])).filter((c) => c.text.trim());
    if (ctx.length > 0) {
      const refs = ctx.slice(0, 3).map((c) => `TÀI LIỆU THAM KHẢO «${c.name}» (chủ vừa gửi; lấy thông tin, số liệu, điều khoản từ đây, không bịa thêm):\n${c.text.slice(0, 6000)}`);
      d.log?.("contract.context", { files: ctx.length });
      const r = await selfWrite({ ...base, stage: "selfwrite", answers: [ask1, ...refs] }, d, stores);
      return r ? { reply: `${copy.usingContextCopy(ctx.map((c) => c.name))}\n\n${r.reply}` } : r;
    }
    // R-DIRECT-FIRST: no sample at all ⇒ the LLM provider drafts a standard contract at once (blanks «………» for what the owner did not say) — never "gửi mẫu hay tự soạn?"
    d.log?.("contract.direct_draft", { why: "no_sample" });
    const r = await selfWrite({ ...base, stage: "selfwrite", answers: [ask1] }, d, stores);
    return r ? { reply: `${copy.noSampleDraftCopy()}\n\n${r.reply}` } : r;
  }
  if (samples.length === 1) {
    stores.session.set(d.ownerKey, { ...base, stage: "confirm" }, d.now.getTime());
    return { reply: copy.askConfirmSample(toLine(samples[0]!)) };
  }
  stores.session.set(d.ownerKey, { ...base, stage: "pick" }, d.now.getTime());
  return { reply: copy.askPickSample(samples.map(toLine)) };
}

/** the sample as DATA for the draft (R-PROMPT-CHAIN): follow its structure and clauses, never its old parties / amounts / dates */
export const sampleRefAnswer = (name: string, code: string | null, text: string): string =>
  `MẪU THAM KHẢO «${name}»${code ? ` (${code})` : ""} — chủ đã lưu. Soạn theo CẤU TRÚC, thứ tự điều khoản và văn phong của mẫu này; KHÔNG chép tên, mã số thuế, địa chỉ, số điện thoại, số tài khoản, số tiền, ngày của các bên trong mẫu (đó là khách cũ) — thông tin chủ chưa nói thì để «………»:\n${text.slice(0, 8000)}`;

/**
 * [2026-10-24 06:07 PM Johnny Chu - Chu Hoàng Anh] R-DIRECT-FIRST — the register's sample ⇒ (1) the sample file to the owner (small win: what the draft follows), (2) the LLM provider
 * writes the new contract with the sample's text as the reference, (3) the document renderer makes the Word and delivers it. The sample cannot be fetched / has no text ⇒ the draft is
 * still made (a standard one) and the reason is said — never a dead end. Later "sửa: …" re-drafts with the same reference (it stays in the draft's answers).
 */
async function draftFromSample(base: Session, s: SampleRef, found: number, d: ContractDeps, stores: ContractStores): Promise<ContractResult> {
  const ld = await loadSample(s, d);
  let refText = "";
  let sent = false;
  if (ld.ok) {
    sent = await d.deliver(d.safeName(s.name.replace(/\.docx$/i, "")), ld.data, copy.sampleSentCaption(toLine(s))).then(() => true, () => false);
    refText = (await d.extractText(ld.data).catch(() => "")).trim();
  }
  d.log?.("contract.direct_sample", { source: s.source, found, loaded: ld.ok, sent, chars: refText.length });
  const code = s.source === "journal" ? s.docCode : null;
  const r = await selfWrite({ ...base, stage: "selfwrite", answers: [base.answers[0]!, ...(refText ? [sampleRefAnswer(s.name, code, refText)] : [])] }, d, stores);
  if (!r) return r;
  const head = refText ? copy.draftFromSampleCopy(toLine(s), sent, found) : copy.sampleNotUsedCopy(s.name, ld.ok ? "no_text" : "unavailable");
  return { reply: `${head}\n\n${r.reply}` };
}

/* ───────────────────────────── ② trường ───────────────────────────── */

async function choose(session: Session, sample: SampleRef, d: ContractDeps, stores: ContractStores): Promise<ContractResult> {
  const ld = await loadSample(sample, d);
  if (!ld.ok) {
    stores.session.clear(d.ownerKey);
    return { reply: ld.reply };
  }
  const data = ld.data;
  let text: string;
  try {
    text = await d.extractText(data);
  } catch {
    stores.session.clear(d.ownerKey);
    return { reply: copy.cantOpenCopy(sample.name) };
  }
  if (!text.trim()) {
    stores.session.clear(d.ownerKey);
    return { reply: copy.scanCopy(sample.name) };
  }
  let fields: TemplateField[] | undefined;
  if (sample.source === "template") fields = d.templates().find((t) => t.id === sample.templateId)?.fields;
  if (!fields) {
    const rate = d.rate();
    if (!rate.ok) {
      stores.session.clear(d.ownerKey);
      return { reply: rate.reason };
    }
    fields = await proposeFields(text, d);
    if (!fields) {
      stores.session.clear(d.ownerKey);
      return { reply: d.llm ? copy.noFieldsCopy(sample.name) : copy.noProviderCopy() };
    }
  } else {
    d.log?.("contract.fields", { via: "template", n: fields.length });
  }
  return gather({ ...session, stage: "values", chosen: sample, fields }, d, stores);
}

/* ───────────────────────────── ③ giá trị + lưu ý ───────────────────────────── */

async function gather(session: Session, d: ContractDeps, stores: ContractStores): Promise<ContractResult> {
  const sample = session.chosen!;
  const fields = session.fields!;
  const ld = await loadSample(sample, d);
  if (!ld.ok) {
    stores.session.clear(d.ownerKey);
    return { reply: ld.reply };
  }
  const data = ld.data;
  const text = await d.extractText(data).catch(() => "");
  const pf: PromptField[] = fields.map((f) => ({ key: f.key, label: f.label, kind: f.kind, sample: f.sample, required: f.required }));
  const paragraphs = docxParagraphTexts(data).map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean);
  // doc 82 §13 FV-4/FV-5: tài liệu đã có lịch sử ⇒ model thấy cả chuỗi v1 → vn + luật "không làm mất chỗ đã sửa"
  const famH = session.revise || session.family ? familyOf(session, data, d) : null;
  const p = valuesPrompt(pf, session.answers, dayOf(d.now, d.tz), headingsOf(data), paragraphs, famH ? historyBlock(famH, d.tz) : "");
  const raw = await ask(d, p, 3000, 45_000);
  const parsed = raw === undefined ? undefined : parseValues(raw, pf);
  if (!parsed || !parsed.ok) {
    stores.session.set(d.ownerKey, session, d.now.getTime());
    return { reply: raw === undefined ? copy.noProviderCopy() : copy.cantReadAnswer() };
  }
  const values = { ...session.values, ...parsed.parsed.values };
  const extra = [...session.extra];
  for (const c of parsed.parsed.extra) if (!extra.some((x) => x.text === c.text)) extra.push(c);
  // sửa sau đè sửa trước cùng câu gốc
  const edits = [...(session.edits ?? []).filter((e) => !parsed.parsed.edits.some((n) => n.from === e.from)), ...parsed.parsed.edits].slice(-6);
  const next: Session = { ...session, values, extra: extra.slice(0, 5), edits };
  d.log?.("contract.values", { n: Object.keys(values).length, clauses: extra.length, edits: edits.length, revise: !!session.revise, llmMissing: parsed.parsed.missing.length });

  const plan = planCompose(fields, values, text, { keep: keepOf(next, fields) });
  const problems = [...parsed.errors, ...plan.errors];
  if (problems.length > 0) {
    stores.session.set(d.ownerKey, next, d.now.getTime());
    return { reply: copy.askFixValues(problems) };
  }
  // soạn lại mà model không nhận ra điều gì phải đổi ⇒ hỏi đúng một câu, không giao file y hệt bản cũ
  const editsInFile = edits.filter((e) => countOccurrences(squash(text), squash(e.from)) > 0).length;
  if (next.revise && plan.missing.length === 0 && plan.changes.length === 0 && editsInFile === 0 && next.extra.length === 0) {
    stores.session.set(d.ownerKey, { ...next, stage: "values" }, d.now.getTime());
    return { reply: copy.askWhatToChange(sample.name) };
  }
  if (plan.missing.length > 0) {
    const askNotes = !next.notesAsked;
    stores.session.set(d.ownerKey, { ...next, stage: "values", notesAsked: true }, d.now.getTime());
    return { reply: copy.askValuesAndNotes(plan.missing, partyOf(fields, values), askNotes) };
  }
  // đủ trường bắt buộc: hỏi lưu ý một lần (trừ khi chủ đã nêu điều khoản trong lời lệnh)
  if (!next.notesAsked && next.extra.length === 0) {
    stores.session.set(d.ownerKey, { ...next, stage: "notes", notesAsked: true }, d.now.getTime());
    return { reply: copy.askNotes() };
  }
  return build({ ...next, notesAsked: true }, d, stores);
}

/**
 * Giữ nguyên trường chủ không nhắc khi SOẠN LẠI - trừ khi chủ đổi sang BÊN KÝ khác (tên bên ký mới ⇒ mã số thuế, địa chỉ… của khách cũ không được ở lại: hỏi như soạn cho khách mới).
 */
/** tên các bên trong file: "BÊN A: Công ty …", "Đại diện: Ông Lê Đình Truyền", "Bà Nguyễn Phương Nam" (≤ 6; chỉ để cổng gửi biết ai là một bên) */
export function partyNamesInDoc(paragraphs: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of paragraphs.slice(0, 80)) {
    const p = raw.replace(/\s+/g, " ").trim();
    const side = /^(?:BÊN|Bên)\s*[AB]\b[^:：]{0,40}[:：]\s*(.{2,80})$/u.exec(p);
    if (side) out.push(side[1]!.replace(/\s*\(.*$/, "").trim());
    for (const m of p.matchAll(/(?<!\p{L})(?:Ông|Bà|ÔNG|BÀ)\s*(?:\/\s*(?:Bà|BÀ))?\s*:?\s+(\p{Lu}[\p{L}]*(?:\s+\p{Lu}[\p{L}]*){1,4})/gu)) out.push(m[1]!.trim());
  }
  return [...new Set(out.filter((x) => x.length >= 3))].slice(0, 6);
}

/** trường bên ký: đánh dấu `party`, hoặc nhãn "Tên bên A/B", "tên khách", "tên đối tác" (mẫu do LLM ① đề xuất có thể chưa đánh dấu) */
const partyFieldsOf = (fields: readonly TemplateField[]): TemplateField[] => fields.filter((f) => f.role === "party" || (/tên/i.test(f.label) && /bên\s*[ab]|khách|đối tác/i.test(f.label)));

function keepOf(s: Session, fields: readonly TemplateField[]): boolean {
  if (!s.revise) return false;
  return !partyFieldsOf(fields).some((f) => {
    const v = s.values[f.key];
    return !!v && squash(v) !== squash(f.sample);
  });
}

/* ───────────────────────────── §13 phiên bản ───────────────────────────── */

/** họ phiên bản của tài liệu đang sửa: phiên đã biết ⇒ họ đó; file mẫu là một bản đã ghi (cùng byte) ⇒ họ của nó; còn lại ⇒ null */
function familyOf(session: Pick<Session, "family">, sampleData: Buffer | null, d: ContractDeps): FamilyRecord | null {
  const s = d.versions?.store;
  if (!s) return null;
  if (session.family) return s.read(session.family);
  if (!sampleData) return null;
  const hit = s.bySha(shaOf(sampleData));
  return hit ? s.read(hit.family) : null;
}

const partyOf = (fields: readonly TemplateField[], values: Readonly<Record<string, string>>): string => {
  const f = fields.find((x) => x.role === "party");
  return f ? (values[f.key] ?? "") : "";
};

/* ───────────────────────────── ④ dựng file ───────────────────────────── */

async function build(session: Session, d: ContractDeps, stores: ContractStores): Promise<ContractResult> {
  const sample = session.chosen!;
  const fields = session.fields!;
  const ld = await loadSample(sample, d);
  if (!ld.ok) {
    stores.session.clear(d.ownerKey);
    return { reply: ld.reply };
  }
  const data = ld.data;
  const text = await d.extractText(data);
  const plan = planCompose(fields, session.values, text, { keep: keepOf(session, fields) });
  if (!plan.ok) return gather(session, d, stores); // không xảy ra (đã kiểm ở gather); giữ an toàn

  // [doc 82 §11] câu cần sửa phải có NGUYÊN VĂN trong file (model chép sai ⇒ không sửa, báo chủ); thay bằng cùng bộ thay chữ giữ định dạng
  const flat = squash(text);
  const editsIn = (session.edits ?? []).map((e) => ({ ...e, find: squash(e.from), found: countOccurrences(flat, squash(e.from)) }));
  const usable = editsIn.filter((e) => e.found > 0);
  const filled = fillDocx(data, [...plan.replacements, ...usable.map((e) => ({ find: e.find, replace: e.to }))]);
  const editResults = editsIn.map((e) => ({ from: e.from, to: e.to, applied: e.found > 0 && (filled.counts[plan.replacements.length + usable.indexOf(e)] ?? 0) > 0 }));
  // [2026-10-18 06:47 PM Johnny Chu - Chu Hoàng Anh] ca thật 18/10 18:37 — model trả CẢ giá trị trường ("Số tiền đặt cọc") LẪN câu sửa bao trùm đúng câu chứa số đó;
  // bộ thay chữ chọn câu sửa (dài hơn) ⇒ trường đếm 0 ⇒ trước đây DỪNG HẲN ("không thay được …") dù câu sửa đã đổi đúng. Trường nằm trọn trong một câu sửa ĐÃ ÁP
  // = đã thay qua câu sửa (số trong câu sửa khác giá trị trường ⇒ cảnh báo). Soạn lại chính hợp đồng (cùng khách) ⇒ trường còn sót chỉ cảnh báo, không chặn giao.
  const appliedEdits = editResults.filter((e) => e.applied).map((e) => ({ from: squash(e.from), to: squash(e.to) }));
  const coveredBy = (c: { from: string }) => appliedEdits.find((e) => e.from.includes(squash(c.from)));
  const coverNotes: string[] = [];
  for (const [i, c] of plan.changes.entries()) {
    if (c.from === c.to || (filled.counts[i] ?? 0) > 0) continue;
    const e = coveredBy(c);
    if (e && !e.to.includes(squash(c.to))) coverNotes.push(`${c.label}: câu điều khoản đã sửa không chứa «${c.to.slice(0, 40)}» - Boss kiểm lại số/chữ trong câu đó.`);
  }
  const missed = plan.changes.filter((c, i) => c.from !== c.to && (filled.counts[i] ?? 0) === 0 && !coveredBy(c));
  const sameCustomer = keepOf(session, fields);
  const notApplied = sameCustomer ? [] : missed;
  if (sameCustomer) for (const c of missed) coverNotes.push(`${c.label}: chưa thay được «${c.from.slice(0, 40)}» trong file (chữ có thể nằm trong khung văn bản) - Boss sửa tay giúp em.`);
  if (notApplied.length > 0) {
    stores.session.clear(d.ownerKey);
    return { reply: `Em chưa dựng được file: không thay được ${notApplied.map((c) => `«${c.label}»`).join(", ")} trong file mẫu (chữ có thể nằm trong khung văn bản hoặc đối tượng đặc biệt). Em không giao file có thể còn thông tin của khách cũ. Boss kiểm giúp file mẫu nhé.` };
  }
  let out = filled.data;
  let placed: Placed[] = [];
  if (session.extra.length > 0) {
    const ins = insertParagraphsAfter(out, session.extra);
    out = ins.data;
    placed = ins.placed;
  }
  // kiểm FILE MỚI: chữ cũ của mẫu còn sót chỗ nào không
  const warnings = [...plan.warnings, ...coverNotes];
  for (const e of editResults) if (!e.applied) warnings.push(`Chưa sửa được câu «${e.from.slice(0, 60)}» (không thấy nguyên văn trong file) - Boss chỉ giúp em câu cần sửa.`);
  // số trong câu sửa mà chủ không nói và file không có (vd 30% của tổng do AI nhân) ⇒ nhắc chủ kiểm
  const said = squash(`${session.answers.join(" ")} ${text}`);
  for (const e of editResults.filter((x) => x.applied)) {
    for (const n of e.to.match(/\d[\d.,]*\d|\d/g) ?? []) if (!said.includes(n)) warnings.push(`Số «${n}» trong câu sửa do trợ lý tính - Boss kiểm lại giúp em.`);
  }
  const outText = squash(await d.extractText(out).catch(() => ""));
  for (const c of plan.changes) {
    if (c.from === c.to) continue;
    const left = outText ? countOccurrences(outText, c.from) : 0;
    if (left > 0) warnings.push(`${c.label}: chữ cũ «${c.from.slice(0, 40)}» vẫn còn ${left} chỗ trong file (có thể ở chỗ ngoài trường).`);
  }
  if (!outText) warnings.push("Em không kiểm lại được file mới sau khi thay - Boss mở file kiểm kỹ giúp em.");
  for (const [i, pl] of placed.entries()) if (pl === "failed") warnings.push(`Điều khoản thêm số ${i + 1} chưa chèn được vào file.`);
  d.log?.("contract.compose", { replaced: plan.changes.length, inserted: placed.filter((x) => x !== "failed").length, leftovers: warnings.length });

  const party = plan.party;
  // [2026-10-18 05:15 PM Johnny Chu - Chu Hoàng Anh] doc 82 §13 (R-FILE-VERSION FV-1/FV-2/FV-3) — soạn lại chính tài liệu (không đổi bên ký) hoặc sửa tiếp một bản đã giao
  // ⇒ CÙNG họ phiên bản: bản chủ gửi chưa có trong sổ thì ghi nó là v1; tên `<gốc> - v<n> sửa <yyyymmdd-HHmm>.docx`. Hợp đồng cho khách MỚI từ mẫu ⇒ họ mới, v1.
  const chain = !!session.family || (!!session.revise && keepOf(session, fields));
  let fam = chain ? familyOf(session, data, d) : null;
  // [2026-10-18 06:16 PM Johnny Chu - Chu Hoàng Anh] FV-11 — file mẫu chưa có trong sổ nhưng TRÙNG TÊN GỐC một tài liệu đang làm ⇒ chủ đã tự sửa tay rồi bảo "soạn lại …":
  // ghi file đó là bản kế tiếp (`owner_edit`, so đoạn với bản trước) rồi mới soạn ⇒ chuỗi không đứt
  if (chain && !fam && d.versions) {
    const same = d.versions.store.findRoot(d.versions.thread, rootOfName(sample.fileName).root, rootOfName(sample.fileName).ext || "docx", d.now.getTime());
    const prev = same?.versions[same.versions.length - 1];
    if (same && prev) {
      const old = d.chatDocs().filter((x) => x.fileName === prev.file_name).sort((a, b) => b.savedAt - a.savedAt)[0];
      const diff = await diffAgainst("docx", old ? d.loadDoc(old.relPath) : null, data, prev.v);
      if (d.versions.store.append(same.family, { parent_v: prev.v, file_name: sample.fileName, sha: shaOf(data), at: d.now.toISOString(), origin: "owner_edit", request: "chủ tự sửa ngoài trợ lý rồi gửi lại", ...diff, notes: ["Bản do chủ sửa tay - trợ lý không soạn phần này"] })) fam = d.versions.store.read(same.family);
    }
  }
  if (chain && !fam && d.versions) {
    fam = d.versions.store.start({
      root: rootOfName(sample.fileName).root,
      ext: rootOfName(sample.fileName).ext || "docx",
      thread: d.versions.thread,
      first: { parent_v: null, file_name: sample.fileName, sha: shaOf(data), at: d.now.toISOString(), origin: sample.source === "template" ? "cell_flow" : "owner_upload", request: "bản gốc", changed: [], added: [], removed: [], kept: "bản gốc", notes: [] },
    });
  }
  const lastV = fam ? fam.versions[fam.versions.length - 1]!.v : chain ? 1 : 0;
  const outName = d.safeName(chain ? versionedName(fam ? `${fam.root}.${fam.ext}` : sample.fileName, lastV + 1, d.now, d.tz) : `Hợp đồng ${party || "mới"} ${ymdOf(d.now, d.tz)}`);
  d.persist(outName, out);
  // ghi phiên bản TRƯỚC khi giao (deliverFile thấy cùng byte ⇒ không ghi lần hai; dòng sổ web nhận ghi chú phiên bản)
  const keptLabels = fields.filter((f) => !plan.changes.some((c) => c.key === f.key && c.from !== c.to)).map((f) => f.label);
  // bản cha: sửa tiếp trong phiên ⇒ bản mới nhất; soạn lại từ một file đã có trong sổ ("sửa từ bản v2") ⇒ chính bản đó
  const baseHit = !session.family && d.versions ? d.versions.store.bySha(shaOf(data)) : null;
  const entry = {
    parent_v: fam ? (baseHit && baseHit.family === fam.family ? baseHit.v : lastV) : null,
    file_name: outName,
    sha: shaOf(out),
    at: d.now.toISOString(),
    origin: "cell_flow" as const,
    request: session.answers.slice(-3).join(" | "),
    changed: [
      ...plan.changes.filter((c) => c.from !== c.to).map((c) => ({ label: c.label, from: c.from, to: c.to })),
      ...editResults.filter((e) => e.applied).map((e) => ({ label: "Điều khoản", from: e.from, to: e.to })),
    ],
    added: session.extra.filter((_, i) => placed[i] && placed[i] !== "failed").map((e) => e.text),
    removed: [],
    kept: chain ? `giữ nguyên ${keptLabels.length} trường (${keptLabels.slice(0, 6).join(", ")}) và mọi điều khoản khác của v${lastV}` : `theo mẫu «${sample.name}»; các điều khoản khác của mẫu giữ nguyên`,
    notes: warnings,
  };
  let ver: VersionEntry | null = null;
  let verFamily = fam?.family;
  if (d.versions) {
    if (fam) ver = d.versions.store.append(fam.family, entry);
    else {
      const started = d.versions.store.start({ root: rootOfName(outName).root, ext: "docx", thread: d.versions.thread, first: { ...entry, parent_v: null } });
      ver = started?.versions[0] ?? null;
      verFamily = started?.family;
    }
  }
  d.log?.("contract.version", { v: ver?.v ?? null, chain, recorded: !!ver });
  // §12 C4: mọi bên ký trong file mới (giá trị đã thay, hoặc chữ gốc nếu giữ nguyên) ⇒ cổng gửi biết anh Truyền (bên A) là người nhận đúng
  // [2026-10-18 07:20 PM Johnny Chu - Chu Hoàng Anh] ca thật 19:11: anh Truyền là BÊN A nhưng bên A không phải trường đổi theo khách ⇒ thêm tên các bên đọc từ chính file
  const parties = [...new Set([...partyFieldsOf(fields).map((f) => plan.changes.find((c) => c.key === f.key)?.to ?? f.sample), ...partyNamesInDoc(docxParagraphTexts(out))])].filter((x) => x && x !== BLANK_MARK).slice(0, 8);
  d.saveMeta(d.sha(out), { template: sample.name, fileName: outName, at: d.now.toISOString(), party, changes: plan.changes.map((c) => ({ label: c.label, to: c.to })), parties });
  try {
    await d.deliver(outName, out, copy.fileCaption(sample.name));
  } catch (err) {
    stores.session.clear(d.ownerKey);
    return { reply: `Em đã soạn file nhưng chưa gửi được cho Boss xem: ${err instanceof Error ? err.message : String(err)}` };
  }
  stores.session.clear(d.ownerKey);
  stores.after.set(d.ownerKey, { sample, fields, values: session.values, extra: session.extra, answers: session.answers, fileName: outName, edits: session.edits ?? [], revise: !!session.revise, ...(verFamily ? { family: verFamily } : {}) }, d.now.getTime());
  return {
    reply: copy.doneCopy({
      versionLine: ver ? versionHeadline(ver, d.tz) : "",
      fileName: outName,
      sampleName: sample.name,
      changes: plan.changes,
      edits: editResults.filter((e) => e.applied),
      revise: !!session.revise,
      extras: session.extra.map((e, i) => ({ text: e.text, placed: placed[i] ?? "failed" })),
      blanks: plan.blanks.length > 0 ? plan.blanks.map((b) => `${b} (${BLANK_MARK})`) : [],
      warnings,
      registered: sample.source === "template",
    }),
  };
}

/* ───────────────────────────── K8: tự soạn một bản hợp đồng ───────────────────────────── */

async function selfWrite(session: Session, d: ContractDeps, stores: ContractStores): Promise<ContractResult> {
  const rate = d.rate();
  if (!rate.ok) {
    stores.session.clear(d.ownerKey);
    return { reply: rate.reason };
  }
  let errors: string[] = [];
  let parsed: ReturnType<typeof parseDraft> | undefined;
  // doc 82 §13: bản tự soạn cũng là một họ phiên bản (v1 = bản nháp đầu); "sửa …" ⇒ model thấy cả lịch sử
  const fam = session.family && d.versions ? d.versions.store.read(session.family) : null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await ask(d, draftPrompt(session.answers, dayOf(d.now, d.tz), errors, fam ? historyBlock(fam, d.tz) : ""), 6000, 90_000);
    if (raw === undefined) {
      stores.session.set(d.ownerKey, session, d.now.getTime());
      return { reply: copy.noProviderCopy() };
    }
    parsed = parseDraft(raw);
    d.log?.("contract.draft", { ok: parsed.ok, retry: attempt, blocks: parsed.ok ? parsed.blocks.length : 0 });
    if (parsed.ok) break;
    errors = [parsed.error];
  }
  if (!parsed || !parsed.ok) {
    stores.session.clear(d.ownerKey);
    return { reply: copy.draftFailedCopy() };
  }
  const data = await d.render(parsed.blocks, { title: parsed.title });
  const prev = fam ? fam.versions[fam.versions.length - 1]! : null;
  const outName = d.safeName(prev && fam ? versionedName(`${fam.root}.${fam.ext}`, prev.v + 1, d.now, d.tz) : `${parsed.title} ${ymdOf(d.now, d.tz)}`);
  d.persist(outName, data);
  // so đoạn với bản trước (đọc lại từ kho chat) ⇒ cái mới / cái bỏ / cái giữ
  let diff = { added: [] as string[], removed: [] as string[], kept: 0 };
  if (prev) {
    const old = d.chatDocs().filter((x) => x.fileName === prev.file_name).sort((a, b) => b.savedAt - a.savedAt)[0];
    const oldData = old ? d.loadDoc(old.relPath) : null;
    if (oldData) diff = diffParagraphs(docxParagraphTexts(oldData), docxParagraphTexts(data));
  }
  const entry = {
    parent_v: prev?.v ?? null,
    file_name: outName,
    sha: shaOf(data),
    at: d.now.toISOString(),
    origin: "cell_flow" as const,
    request: session.answers.slice(-3).join(" | "),
    changed: [],
    added: diff.added,
    removed: diff.removed,
    kept: prev ? `giữ ${diff.kept} đoạn của v${prev.v}` : "bản nháp đầu do trợ lý soạn",
    notes: ["Bản do trợ lý AI soạn - chủ hoặc luật sư xem lại trước khi dùng"],
  };
  let ver: VersionEntry | null = null;
  let verFamily = fam?.family;
  if (d.versions) {
    if (fam) ver = d.versions.store.append(fam.family, entry);
    else {
      const started = d.versions.store.start({ root: rootOfName(outName).root, ext: "docx", thread: d.versions.thread, first: entry });
      ver = started?.versions[0] ?? null;
      verFamily = started?.family;
    }
  }
  try {
    await d.deliver(outName, data, `Bản nháp ${parsed.title} do trợ lý soạn - Boss xem kỹ trước khi dùng nhé.`);
  } catch (err) {
    stores.session.clear(d.ownerKey);
    return { reply: `Em đã soạn nhưng chưa gửi được file cho Boss xem: ${err instanceof Error ? err.message : String(err)}` };
  }
  stores.session.clear(d.ownerKey);
  stores.draft.set(d.ownerKey, { answers: session.answers, fileName: outName, ...(verFamily ? { family: verFamily } : {}) }, d.now.getTime());
  return { reply: `${ver ? `${versionHeadline(ver, d.tz)}\n` : ""}${copy.draftDoneCopy(outName)}` };
}

/* ───────────────────────────── ⑤ lưu làm mẫu ───────────────────────────── */

async function saveAfter(after: After, text: string, d: ContractDeps, stores: ContractStores): Promise<ContractResult> {
  if (after.sample.source === "template") return { reply: copy.alreadyTemplateCopy(after.sample.name) };
  const ld = await loadSample(after.sample, d);
  if (!ld.ok) return { reply: ld.reply };
  const data = ld.data;
  const name = templateNameOf(text) || after.sample.name.replace(/\.docx$/i, "");
  const r = d.saveTemplate({ name, fileName: after.sample.fileName, data, fields: after.fields }, /thay mẫu cũ|ghi đè/i.test(text));
  stores.after.clear(d.ownerKey);
  return { reply: r.ok ? copy.savedTemplateCopy(r.name, after.fields.map((f) => f.label)) : copy.saveFailedCopy(r.message) };
}

/** "lưu làm mẫu" khi chưa vừa soạn: dùng .docx chủ vừa gửi, LLM ① đề xuất trường, mã kiểm rồi lưu */
async function saveRecent(text: string, d: ContractDeps, stores: ContractStores): Promise<ContractResult> {
  const recent = d.chatDocs().filter((x) => d.now.getTime() - x.savedAt <= 60 * 60_000).sort((a, b) => b.savedAt - a.savedAt)[0];
  if (!recent) return { reply: copy.nothingToSaveCopy() };
  if (!d.llm) return undefined;
  const data = d.loadDoc(recent.relPath);
  if (!data) return { reply: copy.cantOpenCopy(recent.fileName) };
  const body = await d.extractText(data).catch(() => "");
  if (!body.trim()) return { reply: copy.scanCopy(recent.fileName) };
  const rate = d.rate();
  if (!rate.ok) return { reply: rate.reason };
  const fields = await proposeFields(body, d);
  if (!fields) return { reply: copy.noFieldsCopy(recent.fileName) };
  const name = templateNameOf(text) || recent.fileName.replace(/\.docx$/i, "");
  const r = d.saveTemplate({ name, fileName: recent.fileName, data, fields }, /thay mẫu cũ|ghi đè/i.test(text));
  stores.session.clear(d.ownerKey);
  return { reply: r.ok ? copy.savedTemplateCopy(r.name, fields.map((f) => f.label)) : copy.saveFailedCopy(r.message) };
}

