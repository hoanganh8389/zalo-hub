// @axis twin-agent-axis@1 tool create_landing_page
/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-16 10:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B2 — new file: owner/staff tool `create_landing_page` (mode `content`, R1 draft).
import { tool } from "ai";
import { z } from "zod";
import { callSiteTool, mcpEligible, siteScopeOf } from "../../../brain-core/mcp/site-tools.js";
import { recordMcpCall, type TurnAxis } from "../../turn-axis.js";
import { interpretMcpResult, isMcpPolicyCode, policyRefusalText } from "../mcp-result.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";

/**
 * PHASE-0.118 (doc 30) - the model fills structured args from the owner's words; this tool then calls TWO site system tools
 * (CELL_SYSTEM_MCP_TOOLS, the model never sees them), one after the other, both writes (8 s ceiling):
 *   1. `cf7.form.create`  (only when form.enabled)  → { form_id, shortcode, recipient_masked }
 *   2. `wp.landing.draft` { spec: page-spec@1 }       → { page_id, title, status:"draft", transport, preview_url, edit_url, sections, spec_hash }
 * The cell writes nothing to WordPress and calls no LLM here; the site compiles the spec (Flatsome / Gutenberg). No fallback
 * path and no outbox: a site that does not advertise both tools is "not ready". The page stays a DRAFT - publishing is a
 * separate confirmed step that does not exist yet (do not promise it).
 */
export const CREATE_LANDING_PAGE_GATE = { mode: "content", group: "action" } as const;
export const FORM_CREATE_TOOL = "cf7.form.create";
export const LANDING_DRAFT_TOOL = "wp.landing.draft";

const FIELD_NAME_RE = /^[a-z0-9_-]{1,30}$/;
const SLUG_RE = /^[a-z0-9-]{1,60}$/;
const PHONE_RE = /^[0-9+ ]{1,20}$/;

export const formFieldSchema = z.object({
  type: z.enum(["text", "email", "tel", "textarea"]).describe("Loại ô nhập: text = chữ ngắn, email, tel = số điện thoại, textarea = nhiều dòng"),
  name: z.string().regex(FIELD_NAME_RE).describe("Mã ô nhập viết thường không dấu (a-z, 0-9, _ hoặc -), tối đa 30 ký tự, vd ho_ten, so_dien_thoai"),
  label: z.string().min(1).max(60).describe("Nhãn hiển thị cho khách, tiếng Việt, tối đa 60 ký tự"),
  required: z.boolean().describe("Bắt buộc nhập hay không"),
});

export const createLandingPageSchema = z.object({
  title: z.string().min(1).max(120).describe("Tên trang (hiện trên tab trình duyệt và trong danh sách trang), tối đa 120 ký tự"),
  slug: z.string().regex(SLUG_RE).optional().describe("Đường dẫn ngắn không dấu (a-z, 0-9, dấu gạch ngang), tối đa 60 ký tự; bỏ trống để website tự đặt"),
  headline: z.string().min(1).max(120).describe("Tiêu đề lớn đầu trang, tối đa 120 ký tự"),
  subheadline: z.string().max(240).optional().describe("Dòng giới thiệu ngắn dưới tiêu đề, tối đa 240 ký tự"),
  benefits: z
    .array(z.object({ title: z.string().min(1).max(60).describe("Tên lợi ích, tối đa 60 ký tự"), text: z.string().min(1).max(200).describe("Mô tả lợi ích, tối đa 200 ký tự") }))
    .max(6)
    .optional()
    .describe("Các lợi ích / điểm nổi bật (tối đa 6)"),
  body: z.string().max(1500).optional().describe("Đoạn văn mô tả thêm, chữ thường, tối đa 1500 ký tự (không HTML, không mã)"),
  cta_label: z.string().max(30).optional().describe('Chữ trên nút kêu gọi hành động, tối đa 30 ký tự (mặc định "Đặt ngay")'),
  cta_phone: z.string().regex(PHONE_RE).optional().describe("Số điện thoại cho nút gọi: chỉ chữ số, dấu + và khoảng trắng, tối đa 20 ký tự. CHỈ điền khi chủ nói rõ số; không đoán"),
  form: z
    .object({
      enabled: z.boolean().describe("true = tạo form thu thông tin khách và gắn vào trang"),
      title: z.string().max(80).optional().describe("Tiêu đề form, tối đa 80 ký tự"),
      fields: z.array(formFieldSchema).max(6).describe("Các ô nhập của form (tối đa 6), vd họ tên + số điện thoại"),
      // [2026-10-17 01:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 Q118-4: mặc định thư về email của người đang nhờ; chỉ điền khi chủ NÓI RÕ một địa chỉ khác
      // [2026-10-19 04:40 PM Johnny Chu - Chu Hoàng Anh] KHÔNG dùng .email(): zod 4 sinh pattern có lookahead, Azure/OpenAI từ chối cả request (lượt 13004). refine không vào JSON schema; mô tả đã dặn đúng một địa chỉ email.
      recipient_email: z.string().trim().max(100).refine((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), { message: "Email không hợp lệ" }).optional().describe("Email nhận thư từ form. BỎ TRỐNG = email của chính chủ (người đang nhờ). CHỈ điền khi chủ nói rõ một địa chỉ khác; không đoán"),
      submit_label: z.string().max(30).optional().describe("Chữ trên nút gửi form, tối đa 30 ký tự"),
      success_message: z.string().max(200).optional().describe("Lời báo sau khi khách gửi form, tối đa 200 ký tự"),
    })
    .optional()
    .describe("Form liên hệ / đăng ký; bỏ trống nếu chủ không yêu cầu form"),
});

export type CreateLandingPageInput = z.infer<typeof createLandingPageSchema>;

type Section = Record<string, unknown>;

/** page-spec@1 (doc 30 §2) from the validated input; `formId` = the CF7 id the site returned (null = no form) */
export function buildPageSpec(input: CreateLandingPageInput, formId: number | null): Record<string, unknown> {
  const phone = input.cta_phone?.replace(/\s+/g, "") ?? "";
  const target = formId !== null ? "#form" : phone ? `tel:${phone}` : "#";
  const label = input.cta_label?.trim() || "Đặt ngay";
  const sections: Section[] = [
    { type: "hero", headline: input.headline, ...(input.subheadline ? { sub: input.subheadline } : {}), cta: { label, target } },
  ];
  if (input.benefits?.length) sections.push({ type: "benefits", items: input.benefits.map((b) => ({ title: b.title, text: b.text })) });
  if (input.body) sections.push({ type: "text", body: input.body });
  if (formId !== null) sections.push({ type: "form", form_ref: `cf7:${formId}`, anchor: "form", ...(input.form?.title ? { title: input.form.title } : {}) });
  if (phone) sections.push({ type: "cta", headline: input.headline, button: { label, tel: phone } });
  return { title: input.title, ...(input.slug ? { slug: input.slug } : {}), kind: "landing", sections };
}

const SITE_NOT_READY = "site_not_ready: website chưa sẵn sàng dựng trang (chưa bật công cụ dựng landing page hoặc chưa kết nối). Nói thật với chủ, không tự dựng bằng cách khác.";

export type CallRes = { ok: true; data: Record<string, unknown> } | { ok: false; text: ReturnType<typeof ketQuaLoi>; policy: boolean; message: string };

// [2026-10-16 11:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-L7/B2: exported for publish_landing_page; `ledgerName` = the name written on the ledger row (a preview must not count as a "job"), `okWhen` = what a successful answer means (default: the site answered ok)
export async function writeCall(axis: TurnAxis, name: string, args: Record<string, unknown>, call: typeof callSiteTool, ledgerName: string = name, okWhen?: (data: Record<string, unknown>) => boolean): Promise<CallRes> {
  const t0 = Date.now();
  const r = await call(siteScopeOf(axis), name, args, { readOnly: false, seq: (axis.mcpCalls?.length ?? 0) + 1 });
  const ms = Date.now() - t0;
  const out = interpretMcpResult(r);
  if (out.kind === "ok") {
    recordMcpCall(axis, { tool: ledgerName, ms, ok: okWhen ? okWhen(out.data) : true, degraded: false });
    return { ok: true, data: out.data };
  }
  const policy = (out.kind === "tool_error" || out.kind === "fail") && isMcpPolicyCode(out.code);
  recordMcpCall(axis, { tool: ledgerName, ms, ok: false, degraded: !policy });
  if (policy) return { ok: false, policy: true, message: out.kind === "tool_error" ? out.message : out.reason, text: policyRefusalText(out) };
  const message = out.kind === "tool_error" ? out.message : out.timeout ? "website không trả lời kịp (quá 8 giây)" : `lỗi kết nối (${out.code})`;
  return { ok: false, policy: false, message, text: ketQuaLoi(message) };
}

const oneLine = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

export type LandingOutcome = { text: string | ReturnType<typeof ketQuaLoi>; formId: number | null; pageId: number | null };

/** The whole flow, with an injectable `call` for tests. Never throws on site errors (they come back as text). */
export async function createLandingPage(axis: TurnAxis, input: CreateLandingPageInput, call: typeof callSiteTool = callSiteTool): Promise<LandingOutcome> {
  const none = (text: LandingOutcome["text"]): LandingOutcome => ({ text, formId: null, pageId: null });
  if (!axis || (axis.role !== "owner" && axis.role !== "staff")) return none(ketQuaLoi("not_owner_turn: chỉ chủ hoặc nhân sự được cấp quyền mới dựng trang web được."));
  if (!axis.modes.includes("content")) return none(ketQuaLoi("mode_not_allowed: tài khoản này chưa được cấp quyền dựng trang web."));
  const wantForm = input.form?.enabled === true;
  if (wantForm && input.form!.fields.length === 0) return none(ketQuaLoi("form_fields_missing: form cần ít nhất một ô nhập (vd họ tên, số điện thoại). Hỏi chủ cần thu thông tin gì."));
  const names = new Set(axis.siteTools?.map((d) => d.name));
  if (!mcpEligible(axis) || !names.has(LANDING_DRAFT_TOOL) || (wantForm && !names.has(FORM_CREATE_TOOL))) return none(ketQuaLoi(SITE_NOT_READY));

  let formId: number | null = null;
  let formMail = ""; // [2026-10-17 01:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 Q118-4: email nhận (đã che) site trả về
  if (wantForm) {
    const f = input.form!;
    const r = await writeCall(
      axis,
      FORM_CREATE_TOOL,
      {
        title: f.title?.trim() || input.title.slice(0, 80),
        fields: f.fields,
        ...(f.submit_label ? { submit_label: f.submit_label } : {}),
        ...(f.success_message ? { success_message: f.success_message } : {}),
        ...(f.recipient_email?.trim() ? { recipient_email: f.recipient_email.trim() } : {}), // [2026-10-17 01:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 Q118-4
      },
      call,
    );
    if (!r.ok) return none(r.policy ? r.text : ketQuaLoi(`Chưa tạo được form nên CHƯA tạo trang: ${r.message} Nói thật với chủ; không thử lại tự động.`));
    const id = r.data.form_id;
    if (typeof id !== "number" || !Number.isInteger(id) || id <= 0) return none(ketQuaLoi("Website tạo form nhưng không trả mã form hợp lệ nên CHƯA tạo trang. Nói thật với chủ."));
    formId = id;
    formMail = oneLine(r.data.recipient_masked, 80);
  }

  const r = await writeCall(axis, LANDING_DRAFT_TOOL, { spec: buildPageSpec(input, formId) }, call, LANDING_DRAFT_TOOL, (d) => d.duplicate !== true); // [2026-10-17 01:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B3: bản nháp cũ trả lại khi gọi lại không tính điểm lần hai
  if (!r.ok) {
    if (r.policy) return { text: r.text, formId, pageId: null };
    const formNote = formId !== null ? ` Form ĐÃ tạo (mã ${formId}) nhưng trang CHƯA tạo.` : "";
    return { text: ketQuaLoi(`Chưa dựng được trang: ${r.message}.${formNote} Nói thật với chủ; không tự thử lại.`), formId, pageId: null };
  }
  const d = r.data;
  const preview = oneLine(d.preview_url, 500);
  const edit = oneLine(d.edit_url, 500);
  const pageId = typeof d.page_id === "number" && Number.isInteger(d.page_id) ? d.page_id : null;
  if (!preview || pageId === null) {
    return { text: ketQuaLoi(`Website báo đã nhận nhưng không trả đủ link xem trước nên chưa chắc trang đã tạo.${formId !== null ? ` Form đã tạo (mã ${formId}).` : ""} Nói thật với chủ, không bịa link.`), formId, pageId };
  }
  const transport = d.transport === "gutenberg" ? "Gutenberg" : d.transport === "flatsome" ? "Flatsome" : oneLine(d.transport, 20) || "không rõ";
  const lines = [
    `Đã dựng trang «${oneLine(d.title, 120) || input.title}» - bản nháp (chưa công khai), dạng ${transport}.`,
    `Xem trước: ${preview}`,
    ...(edit ? [`Chỉnh sửa: ${edit}`] : []),
    ...(formId !== null ? [`Form liên hệ đã tạo (mã ${formId})${formMail ? `, thư gửi về ${formMail}` : ""}.`] : []),
    `Mã trang: ${pageId}. Muốn đăng công khai: hỏi chủ rồi dùng publish_landing_page với mã này (có xem trước, chủ xác nhận); khi chưa đăng, đừng báo là trang đã lên.`,
    "Báo cho chủ đúng các dòng trên, không thêm link nào khác.",
  ];
  return { text: lines.join("\n"), formId, pageId };
}

export function createCreateLandingPageTool(ctx: Pick<ToolContext, "axis">) {
  const done = new Map<string, LandingOutcome>();
  return tool({
    description:
      "DỰNG TRANG LANDING PAGE (bản NHÁP) trên website của chủ từ lời chủ nói: tiêu đề, lợi ích, nút gọi, có thể kèm form thu thông tin khách. Tool tạo trang ở trạng thái nháp và trả link xem trước; KHÔNG đăng công khai. Chỉ điền thứ chủ đã nói hoặc suy ra hiển nhiên từ yêu cầu; thiếu thứ bắt buộc (vd chưa rõ bán gì) thì hỏi chủ trước, không bịa số điện thoại hay giá. Gọi MỘT lần cho mỗi trang.",
    inputSchema: createLandingPageSchema,
    execute: async (input) => {
      const axis = ctx.axis;
      if (!axis) return ketQuaLoi("not_owner_turn: chỉ chủ hoặc nhân sự được cấp quyền mới dựng trang web được.");
      try {
        const key = JSON.stringify(input);
        const prev = done.get(key);
        if (prev) return prev.text; // the model repeating the same call must not create a second page
        const out = await createLandingPage(axis, input);
        if (out.pageId !== null || out.formId !== null) done.set(key, out);
        return out.text;
      } catch (err) {
        return ketQuaLoi(`Dựng trang lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}
