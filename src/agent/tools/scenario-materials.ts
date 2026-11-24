/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
/**
 * [2026-10-08 12:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-PKG — cell gom ĐỦ nguyên liệu rồi mới giao site (HIL cũ của Automation đã tắt).
 *
 * Website chỉ nhận yêu cầu: `prompt` (câu gốc của người dùng) + `input` (gói JSON nguyên liệu đầy đủ). Mỗi input của kịch bản
 * (gói automation-scenario@1.3 `inputs[]`) mang `source`: `ask_user` ⇒ hỏi người dùng (câu `ask`), `cell_tool:<tên>` ⇒ trợ lý tự
 * làm (viết, tạo ảnh rồi gửi LINK), `site_default` ⇒ site tự điền. Hàm ở đây THUẦN: chỉ đọc gói của lượt + tham số model gọi.
 * Không thấy kịch bản trong gói ⇒ null (site vẫn gác lần cuối: 422 scenario_input_missing / scenario_input_invalid).
 */
import type { AutomationScenarioInput, AutomationScenarioItem } from "../../brain-core/packs/pack-items.js";
import { bizcityParseScenarioRef } from "../../brain-core/mcp/site-tools.js";

import { DRAFT_REF, wordCount } from "./scenario-draft.js";

export const SCENARIO_PROMPT_MAX_CHARS = 2000;
const URL_RE = /^https?:\/\/\S+$/i;

export type ScenarioMaterialGap = { name: string; lines: string[] };

function blank(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);
}

/** Lời dặn model cho MỘT nguyên liệu còn thiếu, theo nguồn đã khai */
function howToGet(p: AutomationScenarioInput): string {
  const label = p.label || p.name;
  const src = p.source ?? "ask_user";
  if (src.startsWith("cell_tool:")) {
    const t = src.slice("cell_tool:".length);
    if (t === "create_image" || p.type === "image") return `«${label}» (input.${p.name}): tự tạo ảnh bằng công cụ tạo ảnh rồi điền LINK ảnh (https://…) vào input.${p.name}.`;
    if (t === "compose") return `«${label}» (input.${p.name}): tự viết từ yêu cầu của người dùng rồi điền vào input.${p.name}.`;
    return `«${label}» (input.${p.name}): tự lấy bằng công cụ ${t} rồi điền vào input.${p.name}.`;
  }
  return `«${label}» (input.${p.name}): hỏi người dùng — "${p.ask || `Bạn cho mình ${label} nhé?`}"${p.type === "image" ? " (cần ảnh: người dùng gửi ảnh thì dùng LINK của ảnh đó)" : ""}.`;
}

/** Sai dạng một nguyên liệu đã có (rỗng ⇒ đúng) */
function badType(p: AutomationScenarioInput, v: unknown): string {
  const label = p.label || p.name;
  if (p.type === "image" || p.type === "audio" || p.type === "url") {
    if (typeof v !== "string" || !URL_RE.test(v.trim())) return `«${label}» (input.${p.name}) phải là LINK http/https${p.type === "image" ? " của ảnh, không phải mô tả ảnh — tạo/lấy ảnh rồi gửi link" : ""}.`;
  } else if (p.type === "number") {
    if (!(typeof v === "number" || (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))))) return `«${label}» (input.${p.name}) phải là một con số.`;
  } else if (p.type === "date") {
    if (typeof v !== "string" || Number.isNaN(Date.parse(v))) return `«${label}» (input.${p.name}) phải là ngày giờ hợp lệ (ví dụ 2026-10-09 09:00).`;
  }
  return "";
}

/**
 * Nguyên liệu của lời gọi `automation_run_scenario` còn thiếu / sai dạng so với kịch bản trong gói ⇒ {name, lines}; đủ ⇒ null.
 * `site_default` không bắt cell điền (site tự lấy mặc định).
 */
export function bizcityScenarioMaterialGap(items: readonly AutomationScenarioItem[] | undefined, args: Record<string, unknown>): ScenarioMaterialGap | null {
  if (!items?.length) return null;
  const raw = typeof args.scenario_ref === "string" && args.scenario_ref ? args.scenario_ref : typeof args.scenario === "string" ? args.scenario : "";
  const ref = bizcityParseScenarioRef(raw);
  const it = ref ? items.find((x) => x.slug === ref.slug) : undefined;
  if (!it) return null;
  const input = args.input && typeof args.input === "object" && !Array.isArray(args.input) ? (args.input as Record<string, unknown>) : {};
  const lines: string[] = [];
  for (const p of it.inputs) {
    const v = input[p.name];
    if (blank(v)) {
      if (p.required && p.source !== "site_default") lines.push(howToGet(p));
      continue;
    }
    const bad = badType(p, v);
    if (bad) lines.push(bad);
    // [2026-10-09 05:15 PM Johnny Chu - Chu Hoàng Anh] số từ tối thiểu: chặn TẠI CELL trước khi gọi site (ca 15:38: 42 từ ⇒ site từ chối ⇒ cell bỏ cuộc)
    if (!bad && p.min_words && typeof v === "string") {
      const words = (v.match(/[\p{L}\p{N}]+/gu) ?? []).length;
      if (words < p.min_words) {
        lines.push(`«${p.label || p.name}» (input.${p.name}) mới có ${words} từ — phải là BÀI VIẾT HOÀN CHỈNH ít nhất ${p.min_words} từ do bạn tự viết đủ (không phải lời dặn hay tóm tắt). Bài dài KHÔNG đặt trong tham số (hỏng JSON): hãy viết trọn bài thành văn bản thường ngay trong lượt này, ngay TRƯỚC lời gọi công cụ, rồi gọi lại với input.${p.name} = "${DRAFT_REF}" — hệ thống tự điền bài vừa viết.`);
      }
    }
  }
  return lines.length ? { name: it.name, lines } : null;
}

/**
 * [2026-10-09 05:20 PM Johnny Chu - Chu Hoàng Anh] R-AF-12 — điền bản nháp (chữ thường model viết ngay trước lời gọi) vào input có `min_words`:
 * giá trị là "@draft", hoặc quá ngắn trong khi bản nháp đủ số từ. Không có bản nháp đủ dài ⇒ giữ nguyên (cổng báo thiếu như cũ).
 */
export function bizcityApplyDraft(items: readonly AutomationScenarioItem[] | undefined, args: Record<string, unknown>, draft: string | undefined): Record<string, unknown> {
  if (!items?.length || !draft) return args;
  const raw = typeof args.scenario_ref === "string" && args.scenario_ref ? args.scenario_ref : typeof args.scenario === "string" ? args.scenario : "";
  const ref = bizcityParseScenarioRef(raw);
  const it = ref ? items.find((x) => x.slug === ref.slug) : undefined;
  if (!it) return args;
  const input = args.input && typeof args.input === "object" && !Array.isArray(args.input) ? { ...(args.input as Record<string, unknown>) } : {};
  const draftWords = wordCount(draft);
  let changed = false;
  for (const p of it.inputs) {
    if (!p.min_words || draftWords < p.min_words) continue;
    const v = input[p.name];
    const isRef = typeof v === "string" && v.trim() === DRAFT_REF;
    if (isRef || blank(v) || (typeof v === "string" && wordCount(v) < p.min_words)) {
      input[p.name] = draft;
      changed = true;
    }
  }
  return changed ? { ...args, input } : args;
}

/** Câu trả về model khi còn thiếu nguyên liệu: chưa gọi site, làm đủ rồi gọi lại */
export function bizcityScenarioMaterialText(gap: ScenarioMaterialGap): string {
  return `scenario_materials_missing: kịch bản «${gap.name}» chưa đủ nguyên liệu — website không hỏi lại, nên CHƯA gửi. Chuẩn bị đủ rồi gọi lại automation_run_scenario (kèm prompt + input đầy đủ):\n- ${gap.lines.join("\n- ")}\nCần hỏi người dùng thì hỏi gộp một lần trong một tin.`;
}

/**
 * `prompt` gửi site = CÂU NGƯỜI DÙNG NHẮN (hợp đồng: "yêu cầu gốc"; site điền `{{trigger.text}}` từ nó).
 * - Lần xem trước: câu người dùng vừa nhắn, kể cả khi model tự viết prompt khác.
 *   [2026-10-09 03:30 PM Johnny Chu - Chu Hoàng Anh] Ca thật tranghana.vn 15:06: model viết "Viết và chuẩn bị bản xem trước … chỉ đăng sau khi người dùng
 *   xác nhận" ⇒ thành tiêu đề bài + mô tả ảnh.
 * - Không có câu người dùng (việc theo lịch): giữ prompt model.
 * - Lần xác nhận (có confirm_token): prompt đã lưu của bản xem trước (`args.prompt` do bizcityConfirmArgs đưa lại, hoặc
 *   `previewPrompt`). Site băm cả prompt vào confirm_token, lệch là token hỏng.
 */
export function bizcityScenarioPrompt(args: Record<string, unknown>, userText: string | undefined, previewPrompt: string | undefined): Record<string, unknown> {
  const own = typeof args.prompt === "string" ? args.prompt.trim() : "";
  const confirming = typeof args.confirm_token === "string" && args.confirm_token !== "";
  const said = userText?.trim() ?? "";
  const p = confirming ? (own || previewPrompt?.trim() || "") : (said || own);
  return p ? { ...args, prompt: p.slice(0, SCENARIO_PROMPT_MAX_CHARS) } : args;
}
