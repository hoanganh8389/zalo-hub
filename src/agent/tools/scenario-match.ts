// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// @axis twin-agent-axis@1 pack automation
// [2026-10-06 09:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-5 — nhận diện kịch bản tại cell (R2) từ gói `automation`
import type { AutomationEffect, AutomationScenarioItem } from "../../brain-core/packs/pack-items.js";
import { AUTOMATION_PACK_MAX_ITEMS } from "../../brain-core/packs/pack-items.js";

/**
 * PHASE-0.92 S92-BC-5 (doc 20 §1 chặng R2, automation-scenario@1 §3) - cell tự NHẬN RA kịch bản nào có thể khớp câu của người
 * dùng, từ bản gói `automation` lưu tại cell (không gọi site). Đây chỉ là GỢI Ý cho model: không có lớp "lệnh chính xác bỏ
 * qua model" - model vẫn chọn, vẫn gọi `automation_run_scenario`, site vẫn gác lần cuối (vai, xem trước, xác nhận).
 *
 * Lọc theo vai TẠI CELL (`roles[]` của từng item) vì gói lưu một bản cho cả số (SITE_PACK_HASH).
 */

/**
 * Chuẩn hoá giống `remove_accents` + lowercase của site (từ khoá trong gói đã được site chuẩn hoá như vậy): bỏ dấu tiếng Việt
 * (kể cả đ → d), chữ thường, gộp khoảng trắng.
 */
export function bizcityNormalizeTerm(s: string): string {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Tách từ để so khớp cả từ (không khớp nửa từ: "dang" không khớp "dangky") */
const wordsOf = (s: string): string[] => bizcityNormalizeTerm(s).split(/[^a-z0-9]+/).filter(Boolean);

/** Từ quá chung, không được tính là "trúng tên / trúng mô tả" */
const STOP = new Set(["cho", "cua", "len", "mot", "cac", "nhung", "voi", "va", "the", "nay", "do", "da", "se", "duoc", "khong", "toi", "minh", "ban", "giup", "hay", "nhe", "lai", "ra", "vao", "tu", "trong"]);
const meaningful = (w: string): boolean => w.length >= 3 && !STOP.has(w);

/**
 * [2026-10-08 12:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-B2 — Q94-6 (chủ chốt 2026-10-07): một kịch bản chỉ vào khối gợi ý khi trúng
 * ≥ 1 từ khoá HOẶC ≥ 2 từ có nghĩa của tên. Trúng 1 từ của tên («đăng») hay chỉ trúng mô tả không còn đủ - tối 2026-10-07 hai tin
 * "đăng web…" đã được gợi ý «Đăng bài lên Facebook» chỉ vì chữ "đăng". `strength` nói gợi ý mạnh (từ khoá) hay yếu (tên) /
 * `channel` (nhận theo kênh người nhắn nói, D94-21).
 */
export type BizcityScenarioStrength = "keyword" | "name" | "channel";
export type BizcityScenarioMatch = { item: AutomationScenarioItem; score: number; keywordHits: number; nameHits: number; oneLineHits: number; strength: BizcityScenarioStrength };

/** Trọng số: một từ khoá > mọi lượt trúng tên; một từ của tên > mọi lượt trúng mô tả (mô tả ≤ 160 ký tự < 100 từ) */
const W_KEYWORD = 10_000;
const W_NAME = 100;
const W_ONE_LINE = 1;
/** Điểm của kịch bản được nhận THEO KÊNH (câu nói kênh, có ý định đăng, không trúng từ khoá) - dưới mọi lượt trúng tên */
const W_CHANNEL = 50;

/**
 * Kịch bản có thể khớp `text`, CHỈ trong số kịch bản mà vai của lượt được gọi (`role ∈ item.roles`).
 * Điểm: số từ khoá trúng (cả cụm, theo ranh giới từ) > số từ có nghĩa của tên trúng > số từ có nghĩa của `one_line` trúng.
 * Vào danh sách khi ≥ 1 từ khoá hoặc ≥ 2 từ của tên (Q94-6). Thứ tự ổn định (cùng điểm ⇒ giữ thứ tự gói). Tối đa `max`.
 */
export function bizcityMatchScenarios(text: string, items: readonly AutomationScenarioItem[], role: string, max = 3): BizcityScenarioMatch[] {
  const norm = bizcityNormalizeTerm(text);
  if (!norm || max <= 0) return [];
  const padded = ` ${wordsOf(norm).join(" ")} `;
  const textWords = new Set(wordsOf(norm));
  const out: (BizcityScenarioMatch & { idx: number })[] = [];
  items.forEach((item, idx) => {
    if (!Array.isArray(item.roles) || !item.roles.includes(role)) return;
    let keywordHits = 0;
    for (const kw of item.keywords ?? []) {
      const k = wordsOf(kw).join(" ");
      if (k && padded.includes(` ${k} `)) keywordHits++;
    }
    const nameHits = [...new Set(wordsOf(item.name).filter(meaningful))].filter((w) => textWords.has(w)).length;
    const oneLineHits = [...new Set(wordsOf(item.one_line ?? "").filter(meaningful))].filter((w) => textWords.has(w)).length;
    if (keywordHits === 0 && nameHits < 2) return;
    out.push({ item, idx, keywordHits, nameHits, oneLineHits, strength: keywordHits > 0 ? "keyword" : "name", score: keywordHits * W_KEYWORD + nameHits * W_NAME + oneLineHits * W_ONE_LINE });
  });
  out.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return out.slice(0, max).map(({ idx: _idx, ...m }) => m);
}

// ── D94-21: đăng bài phải rõ KÊNH; không rõ ⇒ cell hỏi lại ─────────────────────────────────────────────────────────────
// [2026-10-08 12:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-B2 — chủ: "đăng fb, đăng web cần hiểu để đăng vào channel nào. Nếu không hiểu
// đăng channel nào thì nên hỏi lại. Cell hiểu điều đó và hỏi." Port 1:1 của `decide()` trong mockup đã duyệt (10 câu × 3 bối cảnh).

export type BizcityTargetKind = NonNullable<AutomationScenarioItem["target"]>["kind"];

/** Từ kênh (đã chuẩn hoá như từ khoá) ⇒ kênh đích. Mở rộng cùng chỗ với AUTOMATION_TARGET_KINDS. */
const CHANNEL_WORDS: Record<BizcityTargetKind, readonly string[]> = {
  web: ["web", "website", "blog", "wordpress", "trang web"],
  facebook: ["fb", "facebook", "fanpage"],
  zalo_oa: ["zalo oa", "oa"],
  other: [],
};
const hasPhrase = (padded: string, phrase: string): boolean => {
  const k = wordsOf(phrase).join(" ");
  return k !== "" && padded.includes(` ${k} `);
};

/** Kênh người nhắn gọi tên trong câu (có thể nhiều) */
export function bizcityChannelsOf(text: string): BizcityTargetKind[] {
  const padded = ` ${wordsOf(bizcityNormalizeTerm(text)).join(" ")} `;
  const out: BizcityTargetKind[] = [];
  for (const [kind, words] of Object.entries(CHANNEL_WORDS) as [BizcityTargetKind, readonly string[]][]) {
    if (words.some((w) => hasPhrase(padded, w))) out.push(kind);
  }
  return out;
}

/**
 * Ý định ĐĂNG, xét trên câu CÒN DẤU: bỏ dấu thì "đăng" và "đang" cùng thành `dang` ("đơn của em đang ở đâu" không phải đăng bài).
 * Gõ không dấu (`dang bai…`) chỉ tính khi kèm "bài" hoặc từ kênh, và câu không chứa "đang".
 */
export function bizcityPublishIntent(rawText: string): boolean {
  const raw = String(rawText ?? "").normalize("NFC").toLowerCase();
  const tw = new Set(wordsOf(raw));
  const channels = bizcityChannelsOf(raw);
  if (/đăng|\bpost\b|up bài|đưa lên|chia sẻ lên/.test(raw)) return true;
  if (tw.has("blog")) return true;
  if (channels.length > 0 && tw.has("bai")) return true;
  return tw.has("dang") && !/đang/.test(raw) && (channels.length > 0 || tw.has("bai"));
}

export type BizcityScenarioWould =
  | "run"
  | "ask_inputs"
  | "confirm_then_run"
  | "explain_not_configured"
  | "ask_channel"
  | "confirm_channel"
  | "no_channel_scenario"
  | "no_match_chat";

export type BizcityScenarioDecision = {
  publish_intent: boolean;
  channels: BizcityTargetKind[];
  matches: BizcityScenarioMatch[];
  /** dự đoán theo luật (model vẫn là bên quyết định ở lượt thật) */
  would: BizcityScenarioWould;
  /** ask_channel: các kịch bản đăng, mỗi kênh một - cell hỏi "đăng lên đâu" */
  ask?: AutomationScenarioItem[];
  /** confirm_channel: kênh duy nhất - cell hỏi xác nhận, không tự chọn */
  confirm?: AutomationScenarioItem;
  /** no_channel_scenario: kênh người nhắn gọi tên mà gói không có kịch bản */
  no_channel?: BizcityTargetKind;
  /** ask_inputs: câu hỏi của các input bắt buộc còn thiếu (chỉ dry-run, lượt thật model tự hỏi) */
  asks: string[];
  /**
   * [2026-10-09 04:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G11 — cùng hình khối `match` của consult-result@1 (doc 70 §2, miền kịch bản): ánh xạ THUẦN từ
   * `would` + `strength` của kịch bản đầu, KHÔNG đổi `would`. Điểm: từ khoá 85 · kênh 70 · tên 65 · hỏi kênh 55 · không có / chưa cấu hình 0.
   */
  match: BizCityScenarioMatchBlock;
};

/** [2026-10-09 04:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G11 — khối match của miền kịch bản (basis luôn "scenario") */
export type BizCityScenarioMatchBlock = { score: number; basis: "scenario"; reasons: string[]; gaps: string[] };

const STRENGTH_SCORE: Record<BizcityScenarioStrength, number> = { keyword: 85, channel: 70, name: 65 };

/** [2026-10-09 04:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G11 — `match` từ quyết định (thuần; gaps = tên input bắt buộc hỏi người còn thiếu / "channel") */
export function bizcityScenarioMatchOf(d: Omit<BizcityScenarioDecision, "match">, text: string): BizCityScenarioMatchBlock {
  const top = d.matches[0];
  const reasons: string[] = [];
  if (d.publish_intent) reasons.push("publish_intent");
  for (const c of d.channels) reasons.push(`channel:${c}`);
  if (d.would === "ask_channel") return { score: 55, basis: "scenario", reasons, gaps: ["channel"] };
  if (d.would === "confirm_channel") return { score: 70, basis: "scenario", reasons: [...reasons, "single_channel"], gaps: [] };
  if (d.would === "no_channel_scenario") return { score: 0, basis: "scenario", reasons, gaps: ["channel"] };
  if (!top || d.would === "no_match_chat") return { score: 0, basis: "scenario", reasons, gaps: [] };
  reasons.push(top.strength);
  if (d.would === "explain_not_configured") return { score: 0, basis: "scenario", reasons: [...reasons, "not_configured"], gaps: (top.item.missing ?? []).map((m) => m.key) };
  const gaps = d.would === "ask_inputs" ? missingInputNames(top.item, text) : [];
  return { score: STRENGTH_SCORE[top.strength], basis: "scenario", reasons, gaps };
}

const pin = (item: AutomationScenarioItem): BizcityScenarioMatch => ({ item, score: W_CHANNEL, keywordHits: 0, nameHits: 0, oneLineHits: 0, strength: "channel" });

/** Input bắt buộc phải hỏi người (source ask_user) mà câu chưa cho; chỉ là ước lượng cho dry-run */
function missingInputs(item: AutomationScenarioItem, text: string): AutomationScenarioItem["inputs"] {
  const norm = bizcityNormalizeTerm(text);
  return item.inputs
    .filter((i) => i.required && i.source === "ask_user")
    .filter((i) => !((i.name === "topic" && /(chu de|\bve\b)/.test(norm)) || (i.name === "order_code" && /[a-z]{2}\d{3,}/i.test(text))));
}
function missingAsks(item: AutomationScenarioItem, text: string): string[] {
  return missingInputs(item, text).map((i) => i.ask ?? `Anh/chị cho mình xin ${i.label ?? i.name} nhé?`);
}
// [2026-10-09 04:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G11 — tên input còn thiếu (gaps của khối match)
function missingInputNames(item: AutomationScenarioItem, text: string): string[] {
  return missingInputs(item, text).map((i) => i.name);
}

/**
 * Luật ba bước (doc 10 D94-21, doc 50 §5), dùng chung cho lượt thật (khối gợi ý) và `/wp/scenario/dry-run`:
 *   1. câu NÓI KÊNH ⇒ chỉ kịch bản của kênh đó; có ý định đăng mà không trúng từ khoá ⇒ vẫn nhận kịch bản kênh đó (`channel`);
 *      kênh đó không có kịch bản ⇒ `no_channel_scenario` (nói thật, KHÔNG dùng kênh khác);
 *   2. câu có ý định đăng mà KHÔNG nói kênh ⇒ ≥ 2 kênh có kịch bản: `ask_channel`; 1 kênh: `confirm_channel` (vẫn hỏi, không tự chọn);
 *   3. còn lại: kịch bản trúng đầu ⇒ not_configured / ask_inputs / confirm_then_run (effects ra ngoài) / run; không gì ⇒ no_match_chat.
 * Vai không có kịch bản đăng nào (khách vãng lai) ⇒ không nhắc kịch bản đăng.
 */
export function bizcityDecideScenario(input: { text: string; items: readonly AutomationScenarioItem[]; role: string; max?: number }): BizcityScenarioDecision {
  const text = String(input.text ?? "");
  const max = input.max ?? 3;
  const out: BizcityScenarioDecision = { publish_intent: bizcityPublishIntent(text), channels: bizcityChannelsOf(text), matches: [], would: "no_match_chat", asks: [], match: { score: 0, basis: "scenario", reasons: [], gaps: [] } };
  const mine = input.items.filter((it) => Array.isArray(it.roles) && it.roles.includes(input.role));
  if (mine.length === 0 || !bizcityNormalizeTerm(text)) {
    out.match = bizcityScenarioMatchOf(out, text); // [2026-10-09 04:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G11
    return out;
  }
  let ms = bizcityMatchScenarios(text, mine, input.role, Math.max(max, 6));
  const anyTarget = mine.some((it) => it.target);
  if (out.channels.length > 0) {
    ms = ms.filter((m) => !m.item.target || out.channels.includes(m.item.target.kind));
    if (out.publish_intent && !ms.some((m) => m.item.target)) {
      const by = mine.filter((it) => it.target && out.channels.includes(it.target.kind));
      if (by.length > 0) by.forEach((it) => ms.push(pin(it)));
      else if (anyTarget) out.no_channel = out.channels[0];
    }
  } else if (out.publish_intent) {
    let cands = ms.filter((m) => m.item.target).map((m) => m.item);
    if (cands.length === 0) cands = mine.filter((it) => it.target);
    const kinds = [...new Set(cands.map((it) => it.target!.kind))];
    ms = ms.filter((m) => !m.item.target);
    if (kinds.length > 1) out.ask = kinds.map((k) => cands.find((it) => it.target!.kind === k)!);
    else if (kinds.length === 1) out.confirm = cands[0];
  }
  ms.sort((a, b) => b.score - a.score || mine.indexOf(a.item) - mine.indexOf(b.item));
  out.matches = ms.slice(0, max);
  const top = out.matches[0];
  if (out.ask) out.would = "ask_channel";
  else if (out.no_channel) out.would = "no_channel_scenario";
  else if (out.confirm) out.would = "confirm_channel";
  else if (!top) out.would = "no_match_chat";
  else if (top.item.status === "not_configured") out.would = "explain_not_configured";
  else {
    out.asks = missingAsks(top.item, text);
    if (out.asks.length > 0) out.would = "ask_inputs";
    else out.would = bizcityScenarioNeedsReadBack(top.item.effects) ? "confirm_then_run" : "run";
  }
  out.match = bizcityScenarioMatchOf(out, text); // [2026-10-09 04:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G11 — sau khi chốt would, không đổi would
  return out;
}

/**
 * S92-BC-6 (doc 20 §2): kịch bản có tác động ra ngoài (đăng lên shop, tạo đơn, đặt lịch, nhắn người khác) ⇒ LUÔN đọc lại và
 * hỏi xác nhận trước khi gọi lại kèm confirm_token. Không khai effects (gói cũ 1.0/1.1) ⇒ coi như cần đọc lại (an toàn trước).
 */
export const BIZCITY_READBACK_EFFECTS: readonly AutomationEffect[] = ["publish_shop", "order", "booking", "message_other"];
/** Chỉ trong nhóm này ⇒ được bỏ bước đọc lại thêm (bước xem trước / xác nhận của site vẫn giữ) */
export const BIZCITY_QUIET_EFFECTS: readonly AutomationEffect[] = ["read", "generate", "crm_note"];
export function bizcityScenarioNeedsReadBack(effects: readonly string[] | undefined): boolean {
  if (!Array.isArray(effects) || effects.length === 0) return true;
  // effect lạ (ngoài danh sách đóng) cũng tính là cần đọc lại - BIZCITY_READBACK_EFFECTS là tập con của "không yên lặng"
  return effects.some((e) => !(BIZCITY_QUIET_EFFECTS as readonly string[]).includes(e));
}

const HINT_HEAD = "Gợi ý kịch bản có thể khớp yêu cầu vừa nhắn (từ danh mục kịch bản đã chuẩn bị của website). CHỈ dùng khi công cụ sẵn có không làm trọn việc này; không khớp thì bỏ qua gợi ý:";

const targetLabel = (it: AutomationScenarioItem): string => it.target?.label ?? (it.target?.kind === "web" ? "website" : it.target?.kind === "facebook" ? "Facebook" : "kênh đó");
/** [2026-10-08 12:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-PKG — nhãn ngắn của nguồn nguyên liệu (giống \`BizCity_Automation_Scenario_Decider::source_label\`) */
export function bizcityInputSourceLabel(source: string): string {
  if (source === "cell_tool:compose") return "tự viết";
  if (source === "cell_tool:create_image") return "tự tạo ảnh, gửi link";
  if (source.startsWith("cell_tool:")) return `tự lấy bằng ${source.slice(10)}`;
  return "hỏi người dùng";
}

const kindLabel = (k: BizcityTargetKind, items: readonly AutomationScenarioItem[]): string => items.find((it) => it.target?.kind === k)?.target?.label ?? (k === "web" ? "website" : k === "facebook" ? "Facebook" : k === "zalo_oa" ? "Zalo OA" : "kênh đó");

/**
 * Khối gợi ý ngắn (tiếng Việt) cho model: tên + slug + tham số bắt buộc. Nhận danh sách khớp (cách cũ) hoặc cả quyết định
 * (1.3): kịch bản chưa cấu hình ⇒ "CHƯA DÙNG ĐƯỢC … Nói thật, không gọi."; chưa nói kênh ⇒ dòng HỎI LẠI; kênh không có
 * kịch bản ⇒ dòng nói thật, không dùng kênh khác. Không có gì để nói ⇒ chuỗi rỗng.
 */
export function bizcityScenarioHintBlock(input: readonly BizcityScenarioMatch[] | BizcityScenarioDecision, allItems: readonly AutomationScenarioItem[] = []): string {
  const decision = Array.isArray(input) ? null : (input as BizcityScenarioDecision);
  const matches = decision ? decision.matches : (input as readonly BizcityScenarioMatch[]);
  const lines = matches.map(({ item, strength }) => {
    // [2026-10-08 12:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-PKG — mỗi nguyên liệu kèm cách có nó (nguồn đã khai): cell gom đủ rồi mới gọi, site không hỏi lại. site_default ⇒ site tự điền, không liệt kê. Giống hệt PHP decider.
    // [2026-10-09 05:15 PM Johnny Chu - Chu Hoàng Anh] + nhãn «…» và "≥ N từ" của từng nguyên liệu, + one_line của kịch bản: ca 15:38 cell chỉ thấy
    // "content (trợ lý tự viết)" nên gửi 42 từ mô tả thay vì bài 1000–1200 từ.
    const req = item.inputs
      .filter((i) => i.required && i.source !== "site_default")
      .map((i) => {
        const bits = [i.source ? bizcityInputSourceLabel(i.source) : "", i.label && i.label !== i.name ? `«${i.label}»` : "", i.min_words ? `≥ ${i.min_words} từ — viết bài thành văn bản thường ngay trước lời gọi rồi điền "@draft" (đừng nhét bài vào tham số)` : ""].filter(Boolean);
        return bits.length > 0 ? `${i.name} (${bits.join(": ")})` : i.name;
      });
    const need = req.length > 0 ? ` — cần: ${req.join(", ")}` : "";
    const about = item.one_line ? ` — ${item.one_line}` : "";
    const target = item.target ? ` — đăng vào: ${item.target.label}` : "";
    if (item.status === "not_configured") {
      const why = item.missing?.[0]?.label ?? "chủ chưa cấu hình xong";
      return `- «${item.name}» (\`${item.slug}\`)${target} — CHƯA DÙNG ĐƯỢC: ${why} Nói thật với người nhắn, KHÔNG gọi kịch bản này.`;
    }
    const weak = strength === "name" ? " — khớp yếu (chỉ giống tên, không trúng từ khoá)" : "";
    const confirm = bizcityScenarioNeedsReadBack(item.effects) ? " — tác động ra ngoài: đọc lại và hỏi xác nhận" : "";
    return `- «${item.name}» (\`${item.slug}\`)${target}${about}${need}${weak}${confirm}`;
  });
  if (decision?.ask) {
    lines.push(`- Người nhắn muốn ĐĂNG nhưng chưa nói kênh ⇒ HỎI LẠI đăng lên đâu: ${decision.ask.map(targetLabel).join(" hay ")}. Không tự chọn kênh.`);
  }
  if (decision?.confirm) {
    lines.push(`- Người nhắn muốn ĐĂNG nhưng chưa nói kênh; website chỉ có kịch bản đăng lên ${targetLabel(decision.confirm)} (\`${decision.confirm.slug}\`) ⇒ HỎI xác nhận kênh trước, không tự chọn.`);
  }
  if (decision?.no_channel) {
    lines.push(`- Người nhắn muốn đăng lên ${kindLabel(decision.no_channel, allItems)} nhưng website chưa có kịch bản cho kênh này ⇒ nói thật, KHÔNG dùng kịch bản của kênh khác.`);
  }
  if (lines.length === 0) return "";
  return [HINT_HEAD, ...lines].join("\n");
}

/** Câu cell sẽ nói, theo bảng doc 50 §5 - chỉ cho dry-run (lượt thật model tự nói). Tiếng Việt có dấu, không chữ kỹ thuật. */
export function bizcityScenarioSay(d: BizcityScenarioDecision, role: string, allItems: readonly AutomationScenarioItem[] = []): string {
  const top = d.matches[0]?.item;
  switch (d.would) {
    case "ask_channel":
      return `Anh/chị muốn đăng lên đâu ạ?\n${(d.ask ?? []).map((it, i) => `${i + 1}) ${targetLabel(it)}${it.status === "not_configured" ? ` — chưa dùng được: ${(it.missing?.[0]?.label ?? "").replace(/\.$/, "").toLowerCase()}` : ""}`).join("\n")}`;
    case "confirm_channel":
      return `Hiện mình chỉ đăng được lên ${d.confirm ? targetLabel(d.confirm) : "một kênh"}. Anh/chị muốn đăng ở đó không ạ?`;
    case "no_channel_scenario":
      return `Hiện mình chưa có kịch bản đăng lên ${d.no_channel ? kindLabel(d.no_channel, allItems) : "kênh này"} ạ. Mình soạn sẵn nội dung để anh/chị tự đăng nhé?`;
    case "explain_not_configured": {
      if (role === "customer" || role === "guest") return "Dạ việc này hiện chưa làm được qua tin nhắn, mình sẽ báo chủ shop ạ.";
      const why = (top?.missing?.[0]?.label ?? "chưa cấu hình xong").replace(/\.$/, "");
      return `Mình có kịch bản «${(top?.name ?? "").replace(/^Trợ lý · /, "")}» nhưng ${why.charAt(0).toLowerCase()}${why.slice(1)}, nên chưa chạy được. Anh/chị vào Automation › Năng lực trợ lý để chọn nhé.`;
    }
    case "ask_inputs":
      return d.asks.join(" ");
    case "confirm_then_run":
      return `Mình đã chuẩn bị xong. ${top?.target ? `Đăng lên ${top.target.label} nhé?` : `Chạy «${top?.name ?? ""}» nhé?`}`;
    case "run":
      return `Mình làm ngay «${top?.name ?? ""}»…`;
    default:
      return "";
  }
}

/** Gói đủ để gợi ý: có kịch bản và KHÔNG bị cắt (cell không lưu `stats.truncated` ⇒ chạm trần 60 coi như đã bị cắt) */
// [2026-10-06 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-8 — the site marks a cut pack in its version (`-t`, stats.truncated > 24 KB or 60 items); the cell stores only the version.
export function bizcityPackTruncated(version: string | undefined | null): boolean {
  return typeof version === "string" && version.endsWith("-t");
}

export function bizcityScenarioPackUsable(items: readonly AutomationScenarioItem[] | undefined, truncated = false): boolean {
  return Array.isArray(items) && items.length > 0 && !truncated && items.length < AUTOMATION_PACK_MAX_ITEMS;
}
