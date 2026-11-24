/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-12 12:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P28 (doc 70 §3.2) — luật bác sĩ cho "phân tích sâu": trước khi xếp việc MPR, tự hỏi đã rõ
// (a) dùng công cụ / mảng nào và (b) tra trong sổ nào chưa. Đủ rõ ⇒ nói một câu "Hiểu" rồi chạy luôn (Q99-10). Chưa rõ ⇒ MỘT câu hỏi ≤ 3 lựa chọn, ≤ 2 vòng. Thuần.
import { foldVi } from "../brain-core/knowledge/bm25.js";
import type { FocusDecision } from "./notebook-focus.js";

/** env DEEP_ROUTE=off ⇒ behaviour before 0.99 vòng 3 (queue exactly what the model asked) */
export const deepRouteOn = (): boolean => (process.env.DEEP_ROUTE ?? "").toLowerCase() !== "off";

export const DEEP_ROUTE_MAX_ROUNDS = 2;
export const DEEP_ROUTE_MAX_OPTIONS = 3;

/** What the owner can be routed to: an MPR vertical, the harness (business numbers + web), or a quick answer from the notebooks */
export type DeepPick = string; // vertical key | "harness" | "quick"

/**
 * Domain keywords (folded, whole words). One table, shared by the tool and its tests. Business numbers belong to the harness
 * (S101-B30 split), so `woo_bizops` / `crm_customer` are reached only when the model names them AND nothing says "numbers".
 */
export const DEEP_DOMAIN_KEYWORDS: ReadonlyArray<readonly [DeepPick, RegExp]> = [
  ["nutri", /\b(dinh duong|thuc don|an uong|bua an|bua phu|an dam|sua cong thuc|vitamin|canxi|can nang|tang can|coi xuong|lactose|calo|suy dinh duong)\b/g],
  ["med", /\b(benh|trieu chung|xet nghiem|bac si|kham benh|thuoc|y khoa|dieu tri|tieu chay|tieu hoa|di ung|nhiem trung)\b/g],
  ["astro", /\b(la so|chiem tinh|cung hoang dao|tu vi|van han|than so hoc)\b/g],
  ["law", /\b(luat|phap luat|phap ly|dieu khoan|khoi kien|tranh chap|nghi dinh)\b/g],
  ["tax", /\b(thue|vat|quyet toan|hoa don dien tu|ke khai)\b/g],
  ["gov", /\b(chinh sach|nha nuoc|thong tu|quy dinh moi|ho tro doanh nghiep)\b/g],
  ["scholar", /\b(hoc thuat|nghien cuu khoa hoc|bai bao|luan van|cong trinh)\b/g],
  ["social", /\b(facebook|tiktok|mang xa hoi|xu huong mang|kenh youtube)\b/g],
  ["company", /\b(cong ty|doanh nghiep|ma so thue|doi thu)\b/g],
  ["products", /\b(vat tu|nguyen lieu|thong so ky thuat|so sanh san pham)\b/g],
  ["harness", /\b(doanh so|doanh thu|don hang|ton kho|loi nhuan|ban hang|bao cao ban|so lieu kinh doanh|khach mua)\b/g],
];
/** The owner points at the notebooks (scope signal, not a domain) */
const NOTEBOOK_SIGNAL = /\b(notebook|so ghi chu|so tay|ghi chu|theo so|trong so|ghi nho|so cua)\b/;
/** The owner names the engine ⇒ explicit (R6) when a domain is also named */
const ENGINE_SIGNAL = /\b(mpr|deep research)\b/;
/** Domains whose MPR may read the owner's notebooks without asking (scope is optional for them) */
const NOTEBOOK_AWARE = new Set(["notebooks", "nutri", "med", "astro", "law", "tax", "gov", "scholar"]);

const LABEL: Record<string, string> = {
  notebooks: "theo sổ ghi chú", nutri: "dinh dưỡng", med: "y khoa", astro: "lá số", law: "pháp luật", tax: "thuế", gov: "chính sách nhà nước",
  scholar: "học thuật", social: "mạng xã hội", company: "doanh nghiệp", products: "sản phẩm / vật tư", quick: "nghiên cứu web nhanh",
  deep: "nghiên cứu web sâu", woo_bizops: "bán hàng", crm_customer: "khách hàng", harness: "số liệu kinh doanh (harness)",
};
export const deepPickLabel = (p: DeepPick): string => LABEL[p] ?? p;

export type ToolScore = { pick: DeepPick; score: number; hits: number };

function hitsOf(re: RegExp, text: string): number {
  return new Set(text.match(new RegExp(re.source, "g")) ?? []).size;
}

/**
 * Tool axis (pure). Distinct keyword hits in the question + the owner's own words weigh 1 (score 60 + 15 per extra hit),
 * hits only in the recent conversation weigh less (45 + 10 per extra, ≤ 70). The model's own vertical gets +10 when the
 * words agree. "theo notebook" with no domain ⇒ `notebooks` at 70 (the engine is clear: MPR over the notebooks).
 */
export function scoreDeepTools(i: { question: string; ownerText?: string; context?: string; modelVertical?: string }): { scores: ToolScore[]; notebookSignal: boolean; explicit: boolean } {
  const direct = foldVi(`${i.question} ${i.ownerText ?? ""}`);
  const ctx = foldVi(i.context ?? "");
  const scores: ToolScore[] = [];
  for (const [pick, re] of DEEP_DOMAIN_KEYWORDS) {
    const d = hitsOf(re, direct);
    const c = hitsOf(re, ctx);
    let score = d > 0 ? Math.min(100, 60 + 15 * (d - 1)) : c > 0 ? Math.min(70, 45 + 10 * (c - 1)) : 0;
    if (score > 0 && i.modelVertical === pick) score = Math.min(100, score + 10);
    if (score > 0) scores.push({ pick, score, hits: d + c });
  }
  const notebookSignal = NOTEBOOK_SIGNAL.test(direct);
  if (notebookSignal && !scores.some((s) => s.pick !== "harness")) scores.push({ pick: "notebooks", score: 70, hits: 1 });
  if (!scores.length && i.modelVertical) scores.push({ pick: i.modelVertical, score: 30, hits: 0 }); // the model's guess alone is never enough
  scores.sort((a, b) => b.score - a.score || b.hits - a.hits);
  const explicit = ENGINE_SIGNAL.test(foldVi(i.ownerText ?? "")) && (scores[0]?.score ?? 0) >= 60;
  return { scores, notebookSignal, explicit };
}

export type DeepRoute =
  | { kind: "run"; rule: "R1" | "R5" | "R6"; pick: DeepPick; notebookIds: number[]; understood: string }
  | { kind: "ask"; rule: "R2" | "R3" | "R4"; round: number; options: DeepPick[]; question: string }
  | { kind: "harness"; understood: string }
  | { kind: "quick" };

/** "1" / "số 2" / "cái thứ ba" / a label word / "nhanh" against the options offered last turn (pure) */
export function parseDeepPick(text: string | undefined, offered: readonly DeepPick[]): DeepPick | null {
  const p = foldVi(text ?? "").trim();
  if (!p || !offered.length) return null;
  const ordinal: Record<string, number> = { nhat: 1, dau: 1, hai: 2, ba: 3 };
  const m = /\b([1-3])\b/.exec(p);
  let n = m ? Number(m[1]) : 0;
  for (const [w, k] of Object.entries(ordinal)) if (!n && new RegExp(`\\b(thu|cai|so) ${w}\\b`).test(p)) n = k;
  if (n >= 1 && n <= offered.length) return offered[n - 1]!;
  if (/\b(nhanh|tra nhanh|tra loi nhanh)\b/.test(p) && offered.includes("quick")) return "quick";
  return offered.find((o) => o !== "quick" && p.includes(foldVi(deepPickLabel(o)).split(" ")[0]!)) ?? null;
}

/**
 * R1–R6 (pure). `focus` is the notebook decision of doc 60 for this question (null = no candidates / not computed).
 * Scope is REQUIRED when the owner points at the notebooks or the pick is `notebooks`; optional for notebook-aware domains
 * (strong notebooks are added, a notebook question is never asked); not used for the others.
 */
export function decideDeepRoute(i: {
  scores: readonly ToolScore[];
  notebookSignal: boolean;
  explicit: boolean;
  focus: FocusDecision | null;
  threshold: number;
  round: number;
  /** owner answered our last question with one of these */
  picked?: DeepPick | null;
  titles?: ReadonlyMap<number, string>;
}): DeepRoute {
  const T = i.threshold;
  const top = i.scores[0];
  const forced = i.picked ?? null;
  if (forced === "quick") return { kind: "quick" };
  const pick = forced ?? top?.pick ?? null;
  if (pick === "harness") return { kind: "harness", understood: "Đây là phân tích số liệu kinh doanh — dùng nghiên cứu sâu (harness), không dùng MPR." };
  const toolClear = !!forced || i.explicit || (!!top && top.score >= T);
  const scopeNeeded = i.notebookSignal || pick === "notebooks";
  const focusIds = i.focus?.kind === "results" ? i.focus.ids : [];
  const scopeClear = !scopeNeeded || i.focus === null || i.focus.kind === "results";
  const ids = scopeNeeded || (pick && NOTEBOOK_AWARE.has(pick) && i.focus?.kind === "results" && i.focus.rule !== "F0" && i.focus.rule !== "F7") ? focusIds : [];
  const say = (p: DeepPick, nb: readonly number[]) => {
    const names = nb.map((id) => i.titles?.get(id) ?? `sổ #${id}`).join(", ");
    return `Em phân tích sâu (MPR, mảng ${deepPickLabel(p)})${nb.length ? ` trên ${nb.length} sổ: ${names}` : ""}. Chạy nền vài phút, xong em gửi vào đây; muốn huỷ thì nhắn "dừng phân tích".`;
  };

  if (i.round >= DEEP_ROUTE_MAX_ROUNDS && pick) {
    const nb = ids.length ? ids : i.focus?.kind === "need_choice" ? i.focus.options.map((o) => o.id) : [];
    return { kind: "run", rule: "R5", pick, notebookIds: nb.slice(0, 5), understood: `${say(pick, nb.slice(0, 5))} (Chạy theo lựa chọn khớp nhất vì chưa chọn được.)` };
  }
  if (toolClear && scopeClear && pick) return { kind: "run", rule: i.explicit && !forced ? "R6" : "R1", pick, notebookIds: ids.slice(0, 5), understood: say(pick, ids.slice(0, 5)) };

  const round = i.round + 1;
  const toolOptions: DeepPick[] = [...new Set(i.scores.filter((s) => s.pick !== "harness").map((s) => s.pick))].slice(0, 2);
  if (!toolOptions.length) toolOptions.push("notebooks");
  const opts: DeepPick[] = [...toolOptions, "quick"].slice(0, DEEP_ROUTE_MAX_OPTIONS);
  const toolLines = opts.map((o, k) => `${k + 1}. ${o === "quick" ? "Trả lời nhanh từ sổ ngay (không chạy nền)" : `Phân tích sâu MPR — ${deepPickLabel(o)} (vài phút)`}`);
  if (toolClear && !scopeClear && i.focus?.kind === "need_choice") {
    const lines = i.focus.options.map((o, k) => `${k + 1}. ${o.title}`);
    return {
      kind: "ask", rule: "R2", round, options: [pick!],
      question: [`Em sẽ phân tích sâu (MPR, mảng ${deepPickLabel(pick!)}). Boss muốn em dựa trên sổ nào ạ?`, ...lines, 'Chọn số (vd "1 và 2"), gõ tên sổ khác, hoặc "tất cả gần đây".'].join("\n"),
    };
  }
  if (!toolClear && scopeClear) {
    return { kind: "ask", rule: "R3", round, options: opts, question: ["Boss muốn em làm theo cách nào ạ?", ...toolLines, "Chọn số, hoặc nói rõ mảng cần phân tích."].join("\n") };
  }
  const nbHint = i.focus?.kind === "need_choice" && i.focus.options.length ? ` — sổ gần nhất: ${i.focus.options.map((o) => o.title).join(", ")}` : "";
  return {
    kind: "ask", rule: "R4", round, options: opts,
    question: ["Để phân tích đúng, Boss cho em biết:", ...toolLines, `Và nếu cần dựa trên sổ, nói tên sổ hoặc chủ đề${nbHint}.`].join("\n"),
  };
}

// ── fact `deep_route` (doc 70 §3.2): rides next to `notebook_focus`, 30 min, never drives the flow ──

export const DEEP_FACT_TTL_MS = 30 * 60_000;
export type DeepFact = { offered: DeepPick[]; round: number; at: number };
const facts = new Map<string, DeepFact>();

export function readDeepFact(key: string, now = Date.now()): DeepFact | null {
  const f = facts.get(key);
  if (!f) return null;
  if (now - f.at > DEEP_FACT_TTL_MS) {
    facts.delete(key);
    return null;
  }
  return f;
}
export function writeDeepFact(key: string, f: DeepFact): void {
  if (facts.size > 5_000) for (const [k, v] of facts) if (f.at - v.at > DEEP_FACT_TTL_MS) facts.delete(k);
  facts.set(key, f);
}
export function clearDeepFact(key: string): void {
  facts.delete(key);
}
export function resetDeepFacts(): void {
  facts.clear();
}

/** "dừng phân tích" / "huỷ phân tích" / "thôi khỏi phân tích" */
export function asksToCancelDeep(text: string | undefined): boolean {
  return /\b(dung|huy|thoi khoi|bo) (phan tich|nghien cuu|mpr)\b/.test(foldVi(text ?? ""));
}
