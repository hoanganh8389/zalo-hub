// @axis twin-agent-axis@1 tool save_contract_template
// @axis twin-agent-axis@1 tool list_contract_templates
// @axis twin-agent-axis@1 tool compose_contract
/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-17 11:17 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT1/CT2 — new file: ba tool hợp đồng mẫu của chủ (lưu mẫu · liệt kê · soạn cho khách mới).
import { tool } from "ai";
import { z } from "zod";
import { botTimeZone } from "../../../config/runtime-tuning-settings.js";
import { BLANK_MARK, countOccurrences, FIELD_KINDS, planCompose, squash, validateFieldDefs, type ComposePlan, type TemplateField } from "../../../contract-templates/compose.js";
import { saveGeneratedMeta, sha256, type GeneratedMeta } from "../../../contract-templates/generated-meta.js"; // [2026-10-17 11:27 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT3
import { findTemplate, listTemplates, readTemplateFile, saveTemplate, type TemplateRecord } from "../../../contract-templates/template-store.js";
import { listStoredDocuments, loadStoredDocument, persistDocumentBytes } from "../../../conversation/media-store.js";
import { checkDocumentRateLimit } from "../../../documents/document-rate-limit.js";
import { safeFileName } from "../../../documents/document-limits.js";
import { fillDocx } from "../../../documents/docx-fill.js";
import { extractDocxText, MAX_FULL_READ_CHARS } from "../../../documents/extract-document-text.js";
import { extensionFromFileName } from "../../../zalo/zalo-message-parser.js";
import { captureOwnerRemember } from "../../owner-capture.js";
import type { TurnAxis } from "../../turn-axis.js";
import { deliverFile } from "../deliver-generated-file.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";
import { pickDocument } from "./read-file-tool.js";
import { contractDraftEntry, type ContractDraftEntry } from "../../../contract-templates/contract-job.js"; // [2026-10-21 11:32 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 R120-06
import { turnSiteScopeOf } from "../../../brain-core/mcp/site-tools.js";
import { brainApi, doorOf, JOURNAL_TOOL } from "../../../brain-api/index.js"; // [2026-10-24 12:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B2

/**
 * PHASE-0.120 doc 70 - nghiệp vụ "hợp đồng mẫu → soạn cho khách khác → gửi". Ba tool của CHỦ (chat riêng, cổng `owner_dm` như list_threads / find_recipient):
 *   save_contract_template   chủ gửi file .docx rồi nói "lưu làm hợp đồng mẫu"; model đề xuất các TRƯỜNG thay đổi, mã KIỂM đoạn chữ mẫu có thật trong file
 *   list_contract_templates  các mẫu đang có + trường của từng mẫu
 *   compose_contract         điền giá trị khách mới vào CHÍNH file gốc (giữ định dạng), tiền/bằng chữ/ngày do code tính, gửi file cho CHỦ xem
 * KHÔNG có đường gửi cho khách ở đây (D120-26): gửi luôn qua `send_to_contact` của 0.120 (một cửa gửi, R2, nháp → duyệt). Bản đã soạn được lưu vào kho file chat
 * (`gen-…`) để cổng gửi của 0.120 đính kèm lại. Không gọi provider, không lên Hub (BR-11).
 */
const NOT_OWNER = "Chỉ CHỦ tài khoản, trong chat RIÊNG với số, mới lưu / soạn hợp đồng mẫu được. Nếu đang ở nhóm thì hẹn anh nhắn riêng.";
const oneLine = (s: string, max: number): string => s.replace(/\s+/g, " ").trim().slice(0, max);

export const fieldSchema = z.object({
  key: z.string().min(1).max(30).describe("Khoá ngắn không dấu, a-z 0-9 _, bắt đầu bằng chữ (vd so_hd, ben_b, tong_tien)"),
  label: z.string().min(1).max(60).describe("Nhãn tiếng Việt hiển thị cho chủ (vd 'Tên bên B')"),
  sample: z.string().min(2).max(200).describe("Đoạn chữ MẪU đang có trong file, chép NGUYÊN VĂN (vd 'Công ty TNHH Biển Xanh', '36.000.000', 'ngày 16 tháng 10 năm 2026')"),
  kind: z.enum(FIELD_KINDS).describe("text = chữ · number = số đếm · money = số tiền đồng · money_words = số tiền bằng chữ (cần of) · date = ngày"),
  required: z.boolean().describe("Bắt buộc có giá trị khi soạn cho khách mới"),
  role: z.enum(["party"]).optional().describe("Đặt \"party\" cho ĐÚNG MỘT trường chứa tên bên B (khách) để cell hỏi lại nếu gửi nhầm người"),
  of: z.string().max(30).optional().describe("Chỉ với money_words: khoá của trường money mà chữ này đọc ra"),
  blank: z.boolean().optional().describe("true = khi soạn cho khách mới KHÔNG điền mà để TRỐNG (………) cho chủ tự điền trong Word. Chủ đã chốt: SỐ HỢP ĐỒNG luôn để trống. Chỉ kiểu text/number"),
});

export const saveSchema = z.object({
  name: z.string().min(1).max(80).describe("Tên mẫu dễ nhớ, vd 'Hợp đồng dịch vụ du lịch Phương Nam'"),
  file_name: z.string().max(200).optional().describe("Một phần tên file .docx trong cuộc trò chuyện này; bỏ trống = file .docx mới nhất"),
  fields: z.array(fieldSchema).min(1).max(40).describe("Các trường THAY ĐỔI theo từng khách (bên B, số hợp đồng, ngày, tiền...). Điều khoản cố định KHÔNG đưa vào"),
  replace_existing: z.boolean().optional().describe("true = thay mẫu cùng tên đã có bằng file này"),
});
export type SaveInput = z.infer<typeof saveSchema>;

export const composeSchema = z.object({
  template: z.string().min(1).max(80).describe("Tên (hoặc một phần tên) của hợp đồng mẫu"),
  values: z
    .array(z.object({ key: z.string().min(1).max(30), value: z.string().max(300) }))
    .max(40)
    .describe("Giá trị cho từng trường (key = khoá trường). KHÔNG điền money_words: bằng chữ tự tính từ số tiền"),
  output_name: z.string().max(120).optional().describe("Tên file kết quả (.docx); bỏ trống = tự đặt"),
});
export type ComposeInput = z.infer<typeof composeSchema>;

export type Who = { accountId: string; threadId: string; isOwner: boolean };

export type ContractDeps = {
  listDocs: typeof listStoredDocuments;
  loadDoc: typeof loadStoredDocument;
  extractText: (data: Buffer) => Promise<string>;
  save: typeof saveTemplate;
  list: typeof listTemplates;
  find: typeof findTemplate;
  readFile: typeof readTemplateFile;
  persist: typeof persistDocumentBytes;
  /** [2026-10-17 11:27 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT3: bản ghi về file vừa soạn, để cổng gửi nhận ra "hợp đồng do cell soạn" */
  saveMeta: (accountId: string, fileSha: string, meta: GeneratedMeta) => void;
  /** gửi file cho CHỦ xem trong chat hiện tại */
  deliver: (fileName: string, data: Buffer, caption: string) => Promise<string>;
  /** ghi một dòng vào notebook; trả "queued" | "unavailable" | "off" */
  remember: (text: string, title: string) => Promise<"queued" | "unavailable" | "off">;
  rate: (key: string) => { ok: true } | { ok: false; reason: string };
  /** [2026-10-21 11:32 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 R120-06 — ghi dòng `biz.contract` của bản vừa soạn vào sổ của chủ (site `journal.record`); false = không ghi được, KHÔNG chặn việc soạn */
  record: (entry: ContractDraftEntry) => Promise<boolean>;
  now: () => Date;
};

const fmtDay = (d: Date): string => new Intl.DateTimeFormat("vi-VN", { timeZone: botTimeZone(), day: "2-digit", month: "2-digit", year: "numeric" }).format(d);

export const realDeps = (over: Partial<ContractDeps> = {}): ContractDeps => ({
  listDocs: listStoredDocuments,
  loadDoc: loadStoredDocument,
  extractText: (data) => extractDocxText(data, MAX_FULL_READ_CHARS),
  save: saveTemplate,
  list: listTemplates,
  find: findTemplate,
  readFile: readTemplateFile,
  persist: persistDocumentBytes,
  saveMeta: saveGeneratedMeta,
  deliver: async () => "",
  remember: async () => "unavailable",
  rate: (key) => checkDocumentRateLimit(key),
  record: async () => false,
  now: () => new Date(),
  ...over,
});

const fieldLine = (f: TemplateField, n?: number): string => `${f.label} [${f.kind}${f.required ? ", bắt buộc" : ""}${f.blank ? ", để trống khi soạn" : ""}]${n !== undefined ? ` ×${n}` : ""}`;

/* ───────────────────────────── save_contract_template ───────────────────────────── */

export async function saveContractTemplate(who: Who, input: SaveInput, deps: ContractDeps): Promise<string | ReturnType<typeof ketQuaLoi>> {
  if (!who.isOwner) return ketQuaLoi(NOT_OWNER);
  const docs = deps.listDocs(who.accountId, who.threadId).filter((d) => extensionFromFileName(d.fileName) === "docx");
  if (docs.length === 0) {
    return ketQuaLoi("Trong cuộc trò chuyện này chưa có file .docx nào được lưu. Nhờ chủ gửi file hợp đồng (.docx, không phải PDF/ảnh) vào CHAT RIÊNG này rồi nói lại; đừng bịa nội dung mẫu.");
  }
  const pick = pickDocument(docs, { file_name: input.file_name });
  if (!pick.chosen) {
    return ketQuaLoi(`Không có file .docx nào khớp "${input.file_name ?? ""}". File .docx đang có: ${docs.slice(0, 8).map((d) => d.fileName).join(" · ")}. Hỏi chủ dùng file nào.`);
  }
  const doc = pick.chosen;
  const data = deps.loadDoc(doc.relPath);
  if (!data) return ketQuaLoi(`Không mở được bản lưu của ${doc.fileName} (có thể đã quá hạn lưu). Nhờ chủ gửi lại file.`);

  let text: string;
  try {
    text = await deps.extractText(data);
  } catch (err) {
    return ketQuaLoi(`Không đọc được nội dung ${doc.fileName}: ${err instanceof Error ? err.message : String(err)}. File có thể hỏng hoặc đặt mật khẩu.`);
  }
  if (!text.trim()) return ketQuaLoi(`File ${doc.fileName} không có chữ đọc được (có thể là bản scan). Mẫu cần file Word có chữ thật.`);

  const fields = input.fields as TemplateField[];
  const check = validateFieldDefs(fields, text);
  if (!check.ok) {
    return ketQuaLoi(
      `Chưa lưu mẫu - danh sách trường chưa đúng với nội dung file:\n- ${check.errors.slice(0, 8).join("\n- ")}\n` +
        "Sửa các trường trên (đoạn mẫu phải chép NGUYÊN VĂN từ file, không chồng lấn nhau) rồi gọi lại. Có thể đọc lại file bằng read_file để chép đúng.",
    );
  }
  const saved = deps.save(who.accountId, { name: input.name, fileName: doc.fileName, data, fields }, { replace: input.replace_existing, now: deps.now });
  if (!saved.ok) return ketQuaLoi(`Chưa lưu được mẫu: ${saved.message}`);

  const day = fmtDay(deps.now());
  const note = await deps.remember(
    `Hợp đồng mẫu «${saved.record.name}» (file ${doc.fileName}) đã lưu ngày ${day}: ${fields.length} trường thay đổi theo khách (${fields.map((f) => f.label).join(", ")}). Dùng để soạn hợp đồng cho khách khác.`,
    `Hợp đồng mẫu: ${saved.record.name}`,
  );
  const lines = [
    `Đã LƯU hợp đồng mẫu «${saved.record.name}»${saved.replaced ? " (thay bản cũ)" : ""} từ file ${doc.fileName}, ngày ${day}.`,
    `${fields.length} trường thay đổi theo khách:`,
    ...fields.map((f) => `- ${fieldLine(f, check.counts[f.key])}`),
    note === "queued" ? "Đã ghi một dòng vào sổ ghi chú." : "Chưa ghi được vào sổ ghi chú (số này chưa nối máy chủ lưu sổ hoặc chủ đã tắt ghi nhớ) - mẫu vẫn đã lưu.",
    "Nhắc chủ: cell chỉ thay các trường trên, điều khoản còn lại giữ nguyên chữ - chủ tự kiểm điều khoản còn đúng quy định ở thời điểm dùng.",
    "Báo lại cho chủ đúng bảng trường trên; bước tiếp theo: chủ nhờ soạn hợp đồng cho khách mới.",
  ];
  return lines.join("\n");
}

/* ───────────────────────────── list_contract_templates ───────────────────────────── */

export function listContractTemplates(who: Who, deps: ContractDeps): ReturnType<typeof ketQuaLoi> | { count: number; templates: unknown[]; note: string } {
  if (!who.isOwner) return ketQuaLoi(NOT_OWNER);
  const all = deps.list(who.accountId);
  return {
    count: all.length,
    templates: all.map((t) => ({
      name: t.name,
      saved_at: t.savedAt.slice(0, 10),
      file: t.fileName,
      fields: t.fields.map((f) => ({ key: f.key, label: f.label, kind: f.kind, required: f.required, sample: f.sample, ...(f.of ? { of: f.of } : {}), ...(f.blank ? { blank: true } : {}) })),
    })),
    note: all.length === 0 ? "Chưa có hợp đồng mẫu nào. Chủ gửi file .docx vào chat riêng rồi nói 'lưu làm hợp đồng mẫu'." : "`sample` là chữ của khách CŨ trong mẫu - chỉ để biết trường nào thay chỗ nào, không đọc ra cho người khác.",
  };
}

/* ───────────────────────────── compose_contract ───────────────────────────── */

const changeTable = (plan: ComposePlan): string[] => plan.changes.map((c) => `- ${c.label}: «${oneLine(c.from, 50)}» → «${oneLine(c.to, 60)}»${c.occurrences > 1 ? ` (${c.occurrences} chỗ)` : ""}`);

export async function composeContract(who: Who, input: ComposeInput, deps: ContractDeps): Promise<string | ReturnType<typeof ketQuaLoi>> {
  if (!who.isOwner) return ketQuaLoi(NOT_OWNER);
  const found = deps.find(who.accountId, input.template);
  if (found.kind === "none") {
    const names = deps.list(who.accountId).map((t) => t.name);
    return ketQuaLoi(names.length ? `Không có hợp đồng mẫu nào khớp "${input.template}". Mẫu đang có: ${names.join(" · ")}. Hỏi chủ dùng mẫu nào.` : "Chưa có hợp đồng mẫu nào. Chủ gửi file .docx vào chat riêng rồi nói 'lưu làm hợp đồng mẫu' trước.");
  }
  if (found.kind === "ambiguous") return ketQuaLoi(`Có nhiều mẫu khớp "${input.template}": ${found.candidates.map((t) => t.name).join(" · ")}. Hỏi chủ chọn MỘT mẫu; không tự chọn.`);
  const rec: TemplateRecord = found.record;
  const original = deps.readFile(who.accountId, rec.id);
  if (!original) return ketQuaLoi(`Mất file gốc của mẫu «${rec.name}» trên đĩa của cell. Nhờ chủ gửi lại file và lưu lại mẫu.`);

  const rate = deps.rate(`${who.accountId}:${who.threadId}`);
  if (!rate.ok) return ketQuaLoi(rate.reason);

  const values: Record<string, string> = {};
  for (const v of input.values) {
    if (v.key in values) return ketQuaLoi(`Trường "${v.key}" được truyền hai lần. Mỗi trường chỉ một giá trị.`);
    values[v.key] = v.value;
  }
  let text: string;
  try {
    text = await deps.extractText(original);
  } catch (err) {
    return ketQuaLoi(`Không đọc được file gốc của mẫu «${rec.name}»: ${err instanceof Error ? err.message : String(err)}`);
  }
  const plan = planCompose(rec.fields, values, text);
  if (!plan.ok) {
    const parts: string[] = ["CHƯA dựng file - thông tin chưa đủ / chưa hợp lệ."];
    if (plan.missing.length) parts.push(`Còn thiếu (bắt buộc): ${plan.missing.join(", ")}.`);
    if (plan.errors.length) parts.push(`Cần sửa:\n- ${plan.errors.slice(0, 8).join("\n- ")}`);
    parts.push("Hỏi chủ MỘT câu gộp các thông tin còn thiếu/sai ở trên rồi gọi lại. TUYỆT ĐỐI không tự điền hay đoán mã số thuế, địa chỉ, số tiền.");
    return ketQuaLoi(parts.join("\n"));
  }

  const filled = fillDocx(original, plan.replacements);
  // chỗ KHÔNG thay được (chữ nằm trong khung/ô đặc biệt) với trường bắt buộc: không giao file có thể còn thông tin của khách cũ
  const notApplied = plan.changes.filter((c, i) => c.from !== c.to && (filled.counts[i] ?? 0) === 0);
  if (notApplied.length) {
    return ketQuaLoi(`CHƯA dựng file - không thay được ${notApplied.map((c) => `«${c.label}»`).join(", ")} trong file (chữ có thể nằm trong khung văn bản hoặc đối tượng đặc biệt). Báo chủ; chủ sửa tay trong Word hoặc dùng mẫu khác.`);
  }
  // BR-4: kiểm lại FILE MỚI - đoạn mẫu cũ còn sót chỗ nào không
  let outText = "";
  try {
    outText = squash(await deps.extractText(filled.data));
  } catch {
    outText = "";
  }
  const warnings = [...plan.warnings];
  for (const c of plan.changes) {
    if (c.from === c.to) continue;
    const left = outText ? countOccurrences(outText, c.from) : 0;
    if (left > 0) warnings.push(`${c.label}: chữ cũ «${oneLine(c.from, 40)}» vẫn còn ${left} chỗ trong file (có thể ở chỗ ngoài trường) - chủ cần kiểm.`);
  }
  if (!outText) warnings.push("Không kiểm lại được file mới sau khi thay - chủ nên mở file kiểm kỹ.");

  const outName = safeFileName(input.output_name?.trim() || `${rec.id}-${deps.now().toISOString().slice(0, 10)}`, "docx"); // safeFileName bỏ đuôi cũ và gắn .docx
  deps.persist(who.accountId, who.threadId, `gen-${deps.now().getTime()}`, outName, filled.data);
  const fileSha = sha256(filled.data);
  const meta: GeneratedMeta = { template: rec.name, fileName: outName, at: deps.now().toISOString(), party: plan.party, changes: plan.changes.map((c) => ({ label: c.label, to: c.to })) };
  deps.saveMeta(who.accountId, fileSha, meta);
  // [2026-10-21 11:32 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 R120-06 (BS-5) — the draft is a row of the contract's JB- (reviewing until the owner sends it); the send joins the same job
  const draftRow = contractDraftEntry(who.accountId, fileSha, meta);
  if (draftRow) await deps.record(draftRow).catch(() => false);
  const delivered = await deps.deliver(outName, filled.data, `Bản nháp hợp đồng theo mẫu «${rec.name}» - anh xem kỹ trước khi gửi khách nhé.`);

  return [
    `Đã dựng file ${outName} từ mẫu «${rec.name}» (mẫu lưu ngày ${rec.savedAt.slice(0, 10)}) và gửi cho CHỦ xem. CHƯA gửi cho khách.`,
    delivered,
    "Đã thay:",
    ...changeTable(plan),
    ...(plan.blanks.length ? [`Để TRỐNG (${BLANK_MARK}) cho chủ tự điền trong Word: ${plan.blanks.join(", ")}. Nhắc chủ điền trước khi gửi khách; KHÔNG tự đặt hay gợi ý số.`] : []),
    ...(warnings.length ? ["CẢNH BÁO (nói rõ với chủ):", ...warnings.map((w) => `- ${w}`)] : []),
    "Báo chủ bảng 'Đã thay' trên. Hỏi: có cần sửa gì không? Sửa ⇒ gọi lại compose_contract với giá trị mới. Chủ đồng ý ⇒ hỏi gửi cho ai và gửi bằng công cụ gửi thay chủ (send_to_contact) kèm file này; không có công cụ đó thì nói chủ gửi tay.",
  ].join("\n");
}

/* ───────────────────────────── tool factories ───────────────────────────── */

const isOwnerTurn = (axis: TurnAxis | undefined): boolean => Boolean(axis && axis.role === "owner");

const depsFor = (ctx: Pick<ToolContext, "axis" | "port" | "account" | "message" | "ghiNhanDaGui" | "isolated">): ContractDeps =>
  realDeps({
    record: async (entry) => {
      const axis = ctx.axis;
      // [2026-10-24 12:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B2 — door + record through brain-api (key ct:<sha16> unchanged)
      if (!axis || doorOf(axis.siteTools, null, JOURNAL_TOOL.record).state !== "ready") return false;
      const scope = turnSiteScopeOf(axis, ctx.isolated === true, JOURNAL_TOOL.record);
      if (!scope) return false;
      const o = await brainApi.record(scope, { entries: [entry as unknown as Record<string, unknown>] }, { axis });
      return o.ok;
    },
    deliver: (fileName, data, caption) => deliverFile(ctx, fileName, data, caption),
    remember: async (text, title) => {
      const axis = ctx.axis;
      if (!axis || !axis.userHash) return "unavailable";
      if (!axis.capture.remember) return "off";
      const r = await captureOwnerRemember(
        { tenantId: axis.tenantId, accountId: axis.accountId, userHash: axis.userHash, traceId: axis.traceId, role: axis.role },
        { msgId: axis.anchorMsgId, index: axis.rememberCalls++, text, title },
      );
      if (r === "queued") axis.captured++;
      return r === "queued" ? "queued" : "unavailable";
    },
  });

const whoOf = (ctx: Pick<ToolContext, "axis" | "account" | "message">): Who => ({ accountId: ctx.account.id, threadId: ctx.message.threadId, isOwner: isOwnerTurn(ctx.axis) });

type Ctx = Pick<ToolContext, "axis" | "port" | "account" | "message" | "ghiNhanDaGui" | "isolated">;

export function createSaveContractTemplateTool(ctx: Ctx) {
  return tool({
    description:
      "LƯU MỘT FILE WORD (.docx) làm HỢP ĐỒNG MẪU để soạn hợp đồng cho khách khác. Chỉ CHỦ, trong chat riêng. QUY TRÌNH: (1) file .docx đã nằm trong cuộc trò chuyện này (chủ gửi vào chat riêng); " +
      "(2) đọc cả file bằng read_file; (3) chọn các đoạn chữ THAY ĐỔI theo từng khách (số hợp đồng, bên B, địa chỉ, mã số thuế, người đại diện, ngày, tên dịch vụ, số lượng, đơn giá, thành tiền, bằng chữ…) - mỗi đoạn là một trường, " +
      "`sample` chép NGUYÊN VĂN từ file; trường chứa tên bên B (khách) đặt role=party; điều khoản cố định KHÔNG đưa vào; (4) đưa bảng trường cho chủ xem và gọi tool này khi chủ đồng ý. Tool kiểm từng `sample` có thật trong file; sai thì từ chối.",
    inputSchema: saveSchema,
    execute: async (input) => {
      try {
        return await saveContractTemplate(whoOf(ctx), input, depsFor(ctx));
      } catch (err) {
        return ketQuaLoi(`Lưu mẫu lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

export function createListContractTemplatesTool(ctx: Ctx) {
  return tool({
    description: "Liệt kê các HỢP ĐỒNG MẪU đã lưu (tên, ngày lưu, các trường cần điền). Chỉ CHỦ, chat riêng. Dùng trước khi soạn hợp đồng để biết cần hỏi chủ những gì.",
    inputSchema: z.object({}),
    execute: async () => {
      try {
        return listContractTemplates(whoOf(ctx), depsFor(ctx));
      } catch (err) {
        return ketQuaLoi(`Liệt kê mẫu lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

export function createComposeContractTool(ctx: Ctx) {
  return tool({
    description:
      "SOẠN HỢP ĐỒNG cho khách mới từ một HỢP ĐỒNG MẪU đã lưu: điền giá trị vào đúng các trường của mẫu, giữ nguyên điều khoản và định dạng, rồi GỬI FILE CHO CHỦ XEM (chưa gửi khách). Chỉ CHỦ, chat riêng. " +
      "Giá trị lấy từ lời chủ nói hoặc tra khách hàng; SỐ HỢP ĐỒNG luôn do chủ đưa (dạng …-YYYYMMDD), không bao giờ dùng lại số của mẫu; THIẾU trường bắt buộc thì hỏi chủ MỘT câu gộp, TUYỆT ĐỐI không đoán mã số thuế, địa chỉ, số tiền. " +
      "Tiền nhập số nguyên đồng (1.200.000); thành tiền do bạn nhân số khách × đơn giá và truyền vào; bằng chữ do cell tự tính, đừng truyền. Ngày dạng dd/mm/yyyy. " +
      "Sau khi gửi file, đọc lại cho chủ bảng 'Đã thay' và mọi CẢNH BÁO; chỉ khi chủ đồng ý mới gửi khách (qua công cụ gửi thay chủ).",
    inputSchema: composeSchema,
    execute: async (input) => {
      try {
        return await composeContract(whoOf(ctx), input, depsFor(ctx));
      } catch (err) {
        return ketQuaLoi(`Soạn hợp đồng lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

