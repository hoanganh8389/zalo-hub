/**
 * Bizcity Central Brain - `skill-plan@1`: lời dặn của chủ ("Nếu tôi yêu cầu …, thì hãy …") ⇒ kế hoạch máy đọc (PHASE-0.101 S102-B9/B2/B3,
 * doc 102 §6.3 + §6.9, D102-8, R-BCB-14 (g)). Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md / LICENSE.
 *
 * Module THUẦN (không DB, không mạng, không model) — để test chặt:
 *  ① `extractSkillRules` — luật cứng đọc lời tự nhiên: URL/tên miền ⇒ nguồn, "file Excel" ⇒ đầu ra, "các cột: A · B" ⇒ cột, "6 tháng gần đây" ⇒ thời hạn,
 *     "Đừng …/Không …" ⇒ điều cấm, "Nếu tôi yêu cầu X, thì" ⇒ câu kích hoạt, "[…]" còn sót ⇒ chỗ chưa điền, bước đánh số ⇒ bước (tool đoán thô);
 *  ② `buildSkillCompilePrompt` / `parseSkillCompileReply` — phần model (ánh xạ bước ⇒ tool THẬT, câu hỏi tương đương); model sai ⇒ bỏ qua phần đó;
 *  ③ `mergeSkillPlan` — chỉ giữ tool có trong catalog; tool lạ ⇒ `unresolved`;
 *  K1 `matchSkillPlans` — khớp câu người dùng với câu kích hoạt (cùng chuẩn hoá với khớp kịch bản), một skill / lượt;
 *  K2 `skillPinnedSection` — khối "Đang làm theo skill …" đặt CUỐI prompt; `skillStepCap` — trần bước lượt có skill (Q102-3: 20, ≤ 30).
 * Không phải vòng suy nghĩ thứ hai (R-BCB-1): dịch chạy MỘT lần lúc lưu (việc nền), lượt chat chỉ đọc kế hoạch đã có.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B9 — new file.

import { createHash } from "node:crypto";
import { z } from "zod";
import { bizcityNormalizeTerm } from "../agent/tools/scenario-match.js";
import { delegationPieceSchema, parseDelegation, stripDelegation, type DelegationPiece } from "./skill-delegation.js";

export const SKILL_PLAN_CONTRACT = "skill-plan@1.0.0";
export const SKILL_PLAN_MAX_BYTES = 4096;
export const SKILL_BODY_MAX = 8192;
/** Q102-3: lượt có skill ghim — mặc định 20 bước, không quá 30 */
export const SKILL_STEPS_DEFAULT = 20;
export const SKILL_STEPS_MAX = 30;

export type SkillOutputKind = "text" | "xlsx" | "csv" | "docx" | "pdf";
export type SkillPlanStep = { n: number; say: string; tool: string };
export type SkillPlan = {
  contract: string;
  name: string;
  version: number;
  body_hash: string;
  triggers: string[];
  sources: string[];
  steps: SkillPlanStep[];
  output: { kind: SkillOutputKind; columns: string[] };
  /** Q102-5 C: strict (mặc định) | prefer */
  sources_mode: "strict" | "prefer";
  window: string;
  forbid: string[];
  unresolved: string[];
  est_steps: number;
  /** `rules` = chỉ luật cứng (model lỗi / chưa gọi) · `model` = có phần model */
  by: "rules" | "model";
  /** [2026-10-22 12:08 AM Johnny Chu - Chu Hoàng Anh] S127-B20 — the skill's `delegation` block (twin-skill@1.1): the pieces the planner must follow; absent = old road */
  delegation?: DelegationPiece[];
};

/** 16 hex đầu của sha256 thân skill — cùng cách site tính (`class-skills-pack-exporter.php`) */
export function skillBodyHash(body: string): string {
  return createHash("sha256").update(String(body ?? "").replace(/\r\n/g, "\n").trim(), "utf8").digest("hex").slice(0, 16);
}

// ── ① luật cứng ──────────────────────────────────────────────────────────────────────────────────────────────────────

const URL_RE = /https?:\/\/[^\s)<>\]\["'`*]+/gi;
const BARE_DOMAIN_RE = /(?<![@\w.-])((?:[a-z0-9-]+\.)+(?:vn|com|org|net|gov|edu|int|io|info|co|uk|us|eu|asia))(?![\w-])/gi;
const PLACEHOLDER_RE = /\[([^\]\n]{1,120})\]/g;
const NUMBERED_RE = /^\s*(\d{1,2})[.)]\s+(.+)$/;

/** Bỏ đánh dấu Markdown nhẹ (**, __, `, >) và gộp khoảng trắng */
function plain(s: string): string {
  return String(s ?? "")
    .replace(/[*_`>]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Bỏ frontmatter `---…---` ở đầu thân (nếu site gửi cả file) */
export function stripFrontmatter(raw: string): string {
  const s = String(raw ?? "").replace(/\r\n/g, "\n");
  const m = /^---\n[\s\S]*?\n---\n?/.exec(s);
  return m ? s.slice(m[0].length) : s;
}

export function hostOf(u: string): string {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function pushUnique(arr: string[], v: string, max: number): void {
  const t = v.trim();
  if (t && !arr.includes(t) && arr.length < max) arr.push(t);
}

/** Đoán tool thô từ chữ của một bước (model ② sửa lại theo catalog thật) */
export function guessToolOfStep(text: string): string {
  const n = bizcityNormalizeTerm(text);
  if (/\b(excel|xlsx|bang tinh)\b/.test(n)) return "create_excel_file";
  if (/\bcsv\b/.test(n)) return "create_csv_file";
  if (/\b(vao (cac )?trang|mo (trang|link)|doc (trang|link|bai)|truy cap)\b/.test(n)) return "web_fetch";
  if (/\b(tim|tra cuu|search|nghien cuu)\b/.test(n)) return "web_search";
  return "";
}

function outputKindOf(n: string): SkillOutputKind {
  if (/\b(excel|xlsx|bang tinh)\b/.test(n)) return "xlsx";
  if (/\bcsv\b/.test(n)) return "csv";
  if (/\b(word|docx)\b/.test(n)) return "docx";
  if (/\bpdf\b/.test(n)) return "pdf";
  return "text";
}

/** Câu "Nếu tôi yêu cầu/nhờ/hỏi/bảo X, thì" / "Khi tôi bảo "X"" / mô tả "Dùng khi tôi yêu cầu X:" ⇒ X (bỏ chỗ trống […]) */
function triggerPhrasesOf(text: string): string[] {
  const out: string[] = [];
  const re = /(?:nếu|khi)\s+tôi\s+(?:yêu cầu|nhờ|hỏi|bảo|cần|muốn)\s+(?:về\s+)?(.{3,160}?)(?:,\s*thì|\s+thì|:|\.|$)/giu;
  for (const line of String(text ?? "").split("\n")) {
    // chỗ trống "[… ví dụ: X]" ⇒ X; chỗ trống khác ⇒ bỏ — TRƯỚC khi bắt câu (dấu ":" trong ngoặc không được cắt câu)
    const l = plain(line.replace(/\[([^\]\n]*?)\]/g, (_x, inner: string) => {
      const ex = /(?:ví dụ|vd)\s*:\s*(.+)$/iu.exec(inner);
      return ex ? ex[1]!.trim() : "";
    }));
    for (const m of l.matchAll(re)) {
      const cleaned = (m[1] ?? "").replace(/^["“«]+|["”»]+$/g, "").replace(/\s+/g, " ").trim();
      if (cleaned.length >= 3) pushUnique(out, cleaned.slice(0, 80), 8);
    }
  }
  return out;
}

export type SkillRuleFacts = Omit<SkillPlan, "contract" | "name" | "version" | "body_hash" | "est_steps" | "by" | "sources_mode">;

export function extractSkillRules(bodyRaw: string, description = ""): SkillRuleFacts {
  const body = stripDelegation(stripFrontmatter(bodyRaw)).slice(0, SKILL_BODY_MAX); // S127-B20: the delegation block is read by parseDelegation, not as rules
  const lines = body.split("\n");
  const n = bizcityNormalizeTerm(body);

  const sources: string[] = [];
  for (const m of body.matchAll(URL_RE)) {
    const h = hostOf(m[0]);
    if (h) pushUnique(sources, h, 20);
  }
  const noUrl = body.replace(URL_RE, " ");
  for (const m of noUrl.matchAll(BARE_DOMAIN_RE)) pushUnique(sources, m[1]!.toLowerCase().replace(/^www\./, ""), 20);

  const triggers: string[] = [];
  for (const t of [...triggerPhrasesOf(description), ...triggerPhrasesOf(body)]) pushUnique(triggers, t, 8);

  let columns: string[] = [];
  for (const l of lines) {
    const m = /(?:các\s+)?cột\s*(?:là|gồm)?\s*:\s*(.+)$/iu.exec(plain(l));
    if (!m) continue;
    columns = m[1]!
      .replace(/[.。]+$/, "")
      .split(/\s*(?:·|\||,|;|\/|•|\s-\s)\s*/u)
      .map((c) => c.replace(PLACEHOLDER_RE, "").trim())
      .filter((c) => c.length > 0 && c.length <= 40)
      .slice(0, 20);
    if (columns.length) break;
  }

  const win = /(\d{1,3})\s*(ngày|tuần|tháng|năm)\s*(?:gần đây|qua|trở lại|gần nhất|trước)/iu.exec(body.replace(/[*_\[\]]/g, ""));
  const window = win ? `${win[1]} ${win[2]}` : "";

  const forbid: string[] = [];
  let inForbid = false;
  for (const l of lines) {
    const p = plain(l);
    if (/^#{1,6}\s/.test(l.trim()) || p === "") {
      if (/^#{1,6}\s/.test(l.trim())) inForbid = /^(đừng|không làm|lưu ý)/iu.test(p.replace(/^#+\s*/, ""));
      continue;
    }
    if (/^(đừng|lưu ý)\s*:?\s*$/iu.test(p)) {
      inForbid = true;
      continue;
    }
    const item = p.replace(/^[-*•]\s*/, "");
    const isNeg = /^(đừng|không\s+(được|tự|bịa|dùng|gửi|hứa|đổi|sửa))/iu.test(item);
    if (isNeg || (inForbid && /^[-*•]/.test(l.trim()))) pushUnique(forbid, item.replace(PLACEHOLDER_RE, "…").slice(0, 160), 8);
    if (/^\s*\d{1,2}[.)]\s/.test(l)) inForbid = false;
  }

  const steps: SkillPlanStep[] = [];
  for (const l of lines) {
    const m = NUMBERED_RE.exec(l);
    if (!m) continue;
    const say = plain(m[2]!).replace(PLACEHOLDER_RE, (_x, inner: string) => {
      const ex = /(?:ví dụ|vd)\s*:\s*(.+)$/iu.exec(inner);
      return ex ? ex[1]!.trim() : "…";
    });
    if (say && steps.length < 12) steps.push({ n: steps.length + 1, say: say.slice(0, 160), tool: guessToolOfStep(say) });
  }

  const unresolved: string[] = [];
  for (const m of body.matchAll(PLACEHOLDER_RE)) {
    const inner = m[1]!.trim();
    if (/^(x| )$/i.test(inner)) continue; // ô đánh dấu [x] / [ ]
    pushUnique(unresolved, `[${inner.slice(0, 80)}]`, 6);
  }

  return { triggers, sources, steps, output: { kind: outputKindOf(n), columns }, window, forbid, unresolved };
}

export function estimateSteps(f: Pick<SkillRuleFacts, "steps" | "sources" | "output">): number {
  const fetches = Math.min(f.sources.length, 6);
  const fileStep = f.output.kind === "text" ? 0 : 1;
  return Math.max(2, f.steps.length + fetches + fileStep + 1);
}

// ── ② phần model ─────────────────────────────────────────────────────────────────────────────────────────────────────

const replySchema = z.object({
  triggers: z.array(z.string().min(2).max(80)).max(8).default([]),
  steps: z.array(z.object({ n: z.number().int().min(1).max(20).optional(), say: z.string().min(1).max(200), tool: z.string().max(80).default("") })).max(12).default([]),
});
export type SkillCompileReply = z.infer<typeof replySchema>;

export function buildSkillCompilePrompt(input: { name: string; description: string; body: string; catalog: readonly string[]; rules: SkillRuleFacts }): string {
  const tools = input.catalog.slice(0, 120).join(", ");
  return [
    "Bạn đọc một LỜI DẶN mà chủ cửa hàng viết cho trợ lý (tiếng Việt tự nhiên) và trả về JSON THUẦN, không giải thích, không ```.",
    'Dạng: {"triggers": ["…"], "steps": [{"n":1,"say":"…","tool":"…"}]}',
    "- triggers: 3–6 cách người dùng có thể HỎI để cần lời dặn này (ngắn, ≤ 10 từ, tiếng Việt thường ngày, không dấu ngoặc).",
    "- steps: các bước theo đúng thứ tự lời dặn; `say` ≤ 20 từ; `tool` là MỘT tên trong danh sách tool dưới đây hoặc chuỗi rỗng nếu bước đó chỉ là suy nghĩ/viết.",
    "- Không bịa tool ngoài danh sách. Không thêm bước chủ không dặn.",
    `Tool có thật: ${tools}`,
    `Tên skill: ${input.name}`,
    `Mô tả: ${plain(input.description).slice(0, 300)}`,
    `Luật cứng đã đọc được: nguồn=${input.rules.sources.join(", ") || "-"}; đầu ra=${input.rules.output.kind}; cột=${input.rules.output.columns.join(" · ") || "-"}`,
    "LỜI DẶN:",
    stripDelegation(stripFrontmatter(input.body)).slice(0, SKILL_BODY_MAX),
  ].join("\n");
}

/** JSON của model ⇒ phần trả lời đã kiểm; sai dạng ⇒ null (giữ kế hoạch luật cứng). */
export function parseSkillCompileReply(text: string): SkillCompileReply | null {
  const s = String(text ?? "");
  const a = s.indexOf("{");
  const b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try {
    const r = replySchema.safeParse(JSON.parse(s.slice(a, b + 1)));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

// ── ③ gộp + kiểm catalog ─────────────────────────────────────────────────────────────────────────────────────────────

/** Tên tool trong lời dặn/model có thể là `skills.get` hoặc khoá model `skills_get` — chuẩn về tên catalog */
function canonicalTool(t: string, catalog: ReadonlySet<string>): string {
  const x = t.trim();
  if (!x) return "";
  if (catalog.has(x)) return x;
  for (const c of catalog) if (c.replace(/\./g, "_") === x) return c;
  return "";
}

export function mergeSkillPlan(input: {
  name: string;
  version: number;
  body: string;
  rules: SkillRuleFacts;
  reply: SkillCompileReply | null;
  catalog: readonly string[];
}): SkillPlan {
  const catalog = new Set(input.catalog);
  const unresolved = [...input.rules.unresolved];
  const triggers = [...input.rules.triggers];
  for (const t of input.reply?.triggers ?? []) pushUnique(triggers, plain(t).slice(0, 80), 8);
  const source = input.reply && input.reply.steps.length > 0 ? input.reply.steps : input.rules.steps;
  const steps: SkillPlanStep[] = [];
  for (const st of source.slice(0, 12)) {
    const asked = String(st.tool ?? "");
    const tool = canonicalTool(asked, catalog);
    if (asked && !tool) pushUnique(unresolved, `công cụ "${asked.slice(0, 40)}" chưa có ở trợ lý`, 8);
    steps.push({ n: steps.length + 1, say: plain(st.say).slice(0, 160), tool });
  }
  // S127-B20: the `delegation` block is read by CODE (never the model); a broken block is reported, the skill still runs the old way
  const deleg = parseDelegation(input.body);
  for (const p of deleg.problems) pushUnique(unresolved, `mục uỷ quyền chưa đúng (${p.slice(0, 60)})`, 8);
  const base = {
    contract: SKILL_PLAN_CONTRACT,
    name: input.name,
    version: Math.max(1, Math.floor(input.version) || 1),
    body_hash: skillBodyHash(input.body),
    triggers,
    sources: input.rules.sources,
    steps,
    output: input.rules.output,
    sources_mode: sourcesModeOf(input.body),
    window: input.rules.window,
    forbid: input.rules.forbid,
    unresolved,
    est_steps: 0,
    by: (input.reply ? "model" : "rules") as SkillPlan["by"],
  };
  base.est_steps = estimateSteps(base);
  const fitted = fitPlan(base);
  return deleg.pieces.length ? { ...fitted, delegation: deleg.pieces } : fitted;
}

/** Giữ kế hoạch ≤ 4 KB: cắt bớt từ phần ít quan trọng (forbid, steps.say, triggers) */
export function fitPlan(p: SkillPlan): SkillPlan {
  const size = (x: SkillPlan) => Buffer.byteLength(JSON.stringify(x), "utf8");
  const out: SkillPlan = { ...p, steps: p.steps.map((s) => ({ ...s })), forbid: [...p.forbid], triggers: [...p.triggers] };
  while (size(out) > SKILL_PLAN_MAX_BYTES && out.forbid.length > 2) out.forbid.pop();
  if (size(out) > SKILL_PLAN_MAX_BYTES) for (const s of out.steps) s.say = s.say.slice(0, 80);
  while (size(out) > SKILL_PLAN_MAX_BYTES && out.triggers.length > 3) out.triggers.pop();
  while (size(out) > SKILL_PLAN_MAX_BYTES && out.steps.length > 4) out.steps.pop();
  return out;
}

export const skillPlanSchema = z.object({
  contract: z.string(),
  name: z.string(),
  version: z.number(),
  body_hash: z.string(),
  triggers: z.array(z.string()),
  sources: z.array(z.string()),
  steps: z.array(z.object({ n: z.number(), say: z.string(), tool: z.string() })),
  output: z.object({ kind: z.enum(["text", "xlsx", "csv", "docx", "pdf"]), columns: z.array(z.string()) }),
  sources_mode: z.enum(["strict", "prefer"]).default("strict"),
  window: z.string(),
  forbid: z.array(z.string()),
  unresolved: z.array(z.string()),
  est_steps: z.number(),
  by: z.enum(["rules", "model"]),
  delegation: z.array(delegationPieceSchema).max(8).optional(),
});

export function parseStoredPlan(json: string): SkillPlan | null {
  try {
    const r = skillPlanSchema.safeParse(JSON.parse(json));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

// ── lời thường cho chủ ("Trợ lý hiểu thế này") ────────────────────────────────────────────────────────────────────────

const TOOL_SAY: Record<string, string> = {
  web_search: "tìm trên mạng",
  web_fetch: "mở trang để đọc",
  create_excel_file: "tạo file Excel",
  create_csv_file: "tạo file CSV",
  "knowledge.search": "tra sổ tay của website",
  "skills.get": "đọc skill",
  "sales.summary": "xem doanh số",
  "commerce.list_orders": "xem đơn hàng",
  "commerce.search_products": "tìm sản phẩm",
  "crm.customer.lookup": "tra khách hàng",
};
const OUTPUT_SAY: Record<SkillOutputKind, string> = { text: "trả lời trong tin nhắn", xlsx: "file Excel", csv: "file CSV", docx: "file Word", pdf: "file PDF" };

export function skillPlanSummaryVi(p: SkillPlan): string[] {
  const out: string[] = [];
  if (p.triggers.length) out.push(`Khi bạn hỏi kiểu: ${p.triggers.slice(0, 4).map((t) => `«${t}»`).join(", ")}`);
  else out.push("Chưa thấy câu kiểu \"Nếu tôi yêu cầu …\" — trợ lý chỉ dùng skill khi tự nhận ra.");
  if (p.sources.length) out.push(`${p.sources_mode === "prefer" ? "Ưu tiên tìm ở" : "Chỉ tìm ở"}: ${p.sources.slice(0, 8).join(", ")}`);
  if (p.window) out.push(`Chỉ lấy thông tin ${p.window} gần đây`);
  if (p.steps.length) {
    out.push(
      `Các bước: ${p.steps
        .slice(0, 8)
        .map((s) => `${s.n}) ${s.say}${s.tool ? ` (${TOOL_SAY[s.tool] ?? s.tool})` : ""}`)
        .join(" · ")}`,
    );
  }
  out.push(`Gửi bạn: ${OUTPUT_SAY[p.output.kind]}${p.output.columns.length ? ` — cột ${p.output.columns.join(" · ")}` : ""}`);
  if (p.forbid.length) out.push(`Không: ${p.forbid.slice(0, 4).join("; ")}`);
  if (p.unresolved.length) out.push(`⚠ Còn chỗ chưa rõ: ${p.unresolved.join(", ")}`);
  return out;
}

// ── K1 khớp skill ────────────────────────────────────────────────────────────────────────────────────────────────────

const wordsOf = (s: string): string[] => bizcityNormalizeTerm(s).split(/[^a-z0-9]+/).filter(Boolean);
const STOP = new Set(["cho", "cua", "len", "mot", "cac", "nhung", "voi", "va", "the", "nay", "do", "da", "se", "duoc", "khong", "toi", "minh", "ban", "giup", "hay", "nhe", "lai", "ra", "vao", "tu", "trong", "ve", "tim", "kiem"]);
const meaningful = (w: string): boolean => w.length >= 3 && !STOP.has(w);

export type SkillMatch = { name: string; plan: SkillPlan; score: number; strength: "phrase" | "words" | "scheduled" };

/**
 * Một skill cho lượt (hoặc null). Trúng NGUYÊN câu kích hoạt (theo ranh giới từ) ⇒ "phrase"; không thì ≥ 2 từ có nghĩa của một câu kích hoạt
 * VÀ ≥ 60 % từ có nghĩa của câu đó ⇒ "words". Cùng điểm ⇒ giữ thứ tự đầu vào. Không model.
 */
export function matchSkillPlans(text: string, plans: readonly SkillPlan[]): SkillMatch | null {
  return matchSkillCandidates(text, plans, 1)[0] ?? null;
}

// [2026-10-22 11:43 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W4 S127-SK1 — G-SK-1: the matcher keeps the best THREE (not one), so when the router model
// refuses #1 the next candidate is already in that same call. `matchSkillPlans` stays the top-1 of this list (same scores, same tie order) for old callers.
export const SKILL_CANDIDATES_MAX = 3;

/** ≤ `max` skills whose triggers hit the sentence, best first (score desc; equal score ⇒ input order). Pure, no model. */
export function matchSkillCandidates(text: string, plans: readonly SkillPlan[], max = SKILL_CANDIDATES_MAX): SkillMatch[] {
  const words = wordsOf(text);
  if (words.length === 0 || max < 1) return [];
  const padded = ` ${words.join(" ")} `;
  const textWords = new Set(words);
  const found: SkillMatch[] = [];
  for (const plan of plans) {
    let score = 0;
    let strength: SkillMatch["strength"] | null = null;
    for (const t of plan.triggers) {
      const tw = wordsOf(t);
      if (tw.length === 0) continue;
      if (tw.length >= 2 && padded.includes(` ${tw.join(" ")} `)) {
        const s = 10_000 + tw.length;
        if (s > score) [score, strength] = [s, "phrase"];
        continue;
      }
      const m = [...new Set(tw.filter(meaningful))];
      const hits = m.filter((w) => textWords.has(w)).length;
      if (m.length > 0 && hits >= 2 && hits / m.length >= 0.6) {
        const s = 100 * hits + Math.round((hits / m.length) * 10);
        if (s > score && strength !== "phrase") [score, strength] = [s, "words"];
      }
    }
    if (strength) found.push({ name: plan.name, plan, score, strength });
  }
  const seen = new Set<string>();
  return found
    .map((h, k) => ({ h, k }))
    .sort((a, b) => b.h.score - a.h.score || a.k - b.k)
    .map(({ h }) => h)
    .filter((h) => (seen.has(h.name) ? false : (seen.add(h.name), true)))
    .slice(0, max);
}

/** Q102-3: trần bước lượt có skill ghim — ít nhất 20, theo ước lượng + 3, không quá 30; không bao giờ hạ trần đang có. */
export function skillStepCap(current: number, plan: SkillPlan | null): number {
  if (!plan) return current;
  const want = Math.min(SKILL_STEPS_MAX, Math.max(SKILL_STEPS_DEFAULT, plan.est_steps + 3));
  return Math.max(current, want);
}

// ── K2 khối ghim ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Khối "Đang làm theo skill" (đặt CUỐI prompt, đổi theo câu). `readKey` = khoá tool đọc nguyên văn skill nếu lượt có. */
export function skillPinnedSection(plan: SkillPlan, readKey: string | null): string {
  const lines = [`Câu này khớp skill \`${plan.name}\` (v${plan.version}) chủ đã duyệt — LÀM THEO kế hoạch dưới đây, không cần đọc lại skill:`];
  if (plan.sources.length) lines.push(plan.sources_mode === "prefer" ? `- Ưu tiên các nguồn: ${plan.sources.join(", ")}; thiếu mới tìm nơi khác và ghi rõ nguồn ngoài danh sách.` : `- Chỉ dùng các nguồn: ${plan.sources.join(", ")} (công cụ tìm/đọc đã tự giới hạn; link người dùng tự gửi vẫn đọc được).`);
  if (plan.window) lines.push(`- Chỉ lấy thông tin ${plan.window} gần đây.`);
  for (const s of plan.steps) lines.push(`- Bước ${s.n}: ${s.say}${s.tool ? ` [${s.tool}]` : ""}`);
  if (plan.output.kind !== "text") {
    lines.push(`- Kết quả BẮT BUỘC là ${OUTPUT_SAY[plan.output.kind]}${plan.output.columns.length ? ` với các cột: ${plan.output.columns.join(" · ")}` : ""}; gửi file trước, rồi tóm tắt ngắn trong tin.`);
  }
  for (const f of plan.forbid.slice(0, 4)) lines.push(`- Không: ${f}`);
  lines.push("- Không tìm thấy thì nói thẳng là không tìm thấy; không bịa link hay số liệu.");
  if (readKey) lines.push(`(Cần nguyên văn lời dặn thì gọi \`${readKey}\` với name="${plan.name}".)`);
  return lines.join("\n");
}

// ── K3 khoá nguồn + K4 kiểm link (PHASE-0.101 S102-B4/B5, doc 102 §6.3, Q102-5 C) ────────────────────────────────────────
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B4/B5 — thi hành ở TOOL, không ở lời dặn model (R-BCB-14 (f)).

/** Cổng nguồn của lượt có skill ghim — cell đặt vào `axis.skillPinned`, tool đọc. */
export type SkillSourceGuard = {
  name: string;
  sources: string[];
  mode: "strict" | "prefer";
  /** thời hạn của skill ("6 tháng") */
  window: string;
  /** link người dùng TỰ gửi trong lượt — luôn được đọc (ý người hỏi đứng trên skill) */
  userUrls: string[];
  /** đếm cho trace: lần chặn web_fetch, dòng Excel bị loại */
  blockedFetch: number;
  droppedRows: number;
  /** T102-2: lần đọc được chỉ vì người dùng tự dán URL/tên miền đó (ngoài `sources` của skill) */
  userSourceUsed: number;
};

const URL_IN_TEXT_RE = /https?:\/\/[^\s<>"'`)\]]+/gi;

export function urlsInText(text: string): string[] {
  const out: string[] = [];
  for (const m of String(text ?? "").matchAll(URL_IN_TEXT_RE)) pushUnique(out, m[0].replace(/[.,;:!?]+$/, ""), 20);
  return out;
}

export function hostInSources(host: string, sources: readonly string[]): boolean {
  const h = host.toLowerCase().replace(/^www\./, "");
  return h !== "" && sources.some((d) => {
    const s = d.toLowerCase().replace(/^www\./, "");
    return h === s || h.endsWith(`.${s}`);
  });
}

/**
 * Link trong lượt có skill thuộc nhóm nào: "sources" (khớp danh sách skill, hoặc skill không giới hạn nguồn) ·
 * "user" (không khớp danh sách, nhưng người dùng tự gửi URL/tên miền này trong tin — T102-2 "dòng log user_supplied_source") ·
 * "blocked" (không khớp gì). // [2026-10-12 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B4 (T102-2 — phân biệt nguồn khớp skill hay người dùng tự gửi)
 */
export function skillUrlSource(url: string, g: Pick<SkillSourceGuard, "sources" | "userUrls">): "sources" | "user" | "blocked" {
  if (g.sources.length === 0) return "sources";
  const h = hostOf(url);
  if (!h) return "blocked";
  if (hostInSources(h, g.sources)) return "sources";
  return g.userUrls.some((u) => u === url || hostOf(u) === h) ? "user" : "blocked";
}

/** Link được phép trong lượt có skill: thuộc nguồn, hoặc người dùng tự gửi (cùng URL hoặc cùng tên miền). */
export function skillUrlAllowed(url: string, g: Pick<SkillSourceGuard, "sources" | "userUrls">): boolean {
  return skillUrlSource(url, g) !== "blocked";
}

/** "6 tháng" ⇒ khoảng thời gian nhỏ nhất của bộ tìm kiếm PHỦ được thời hạn; > 1 năm ⇒ không lọc. */
export function skillTimeRange(window: string): "day" | "week" | "month" | "year" | undefined {
  const m = /^(\d{1,3})\s*(ngày|tuần|tháng|năm)$/u.exec(String(window ?? "").trim());
  if (!m) return undefined;
  const days = Number(m[1]) * ({ ngày: 1, tuần: 7, tháng: 31, năm: 366 } as Record<string, number>)[m[2]!]!;
  if (days <= 1) return "day";
  if (days <= 7) return "week";
  if (days <= 31) return "month";
  if (days <= 366) return "year";
  return undefined;
}

/** chữ của một ô bất kỳ dạng: chuỗi, hoặc object ô đã parse ({kind, value, url…}) */
function cellText(c: unknown): string {
  if (typeof c === "string") return c;
  if (c && typeof c === "object") return Object.values(c as Record<string, unknown>).filter((v): v is string => typeof v === "string").join(" ");
  return "";
}

/**
 * K4 kiểm link từng dòng: dòng có ≥ 1 link mà KHÔNG link nào được phép ⇒ bỏ (chống link bịa / nguồn ngoài danh sách). Dòng không có link giữ nguyên.
 * THUẦN; trả bảng mới + số dòng bị bỏ.
 */
export function filterRowsBySources<S extends { rows: unknown[][] }>(sheets: readonly S[], g: Pick<SkillSourceGuard, "sources" | "userUrls">): { sheets: S[]; dropped: number } {
  if (g.sources.length === 0) return { sheets: [...sheets], dropped: 0 };
  let dropped = 0;
  const out = sheets.map((sh) => {
    const rows = sh.rows.filter((row) => {
      const urls = row.flatMap((c) => urlsInText(cellText(c)));
      if (urls.length === 0) return true;
      const ok = urls.some((u) => skillUrlAllowed(u, g));
      if (!ok) dropped++;
      return ok;
    });
    return { ...sh, rows };
  });
  return { sheets: out, dropped };
}

/** "ưu tiên các trang …" / `sources_mode: prefer` trong lời dặn ⇒ mềm; mặc định chặn cứng (Q102-5 C) */
export function sourcesModeOf(raw: string): "strict" | "prefer" {
  const s = String(raw ?? "");
  if (/sources_mode\s*:\s*prefer/i.test(s)) return "prefer";
  // \b của JS không hiểu chữ có dấu ⇒ ranh giới bằng "không phải chữ cái" (\p{L})
  return /(?:^|[^\p{L}])ưu tiên\s+(?:các\s+)?(?:trang|nguồn)(?!\p{L})/iu.test(s) ? "prefer" : "strict";
}

/** Câu nhắc của bước chốt ép tạo file (K4) */
export function skillFileWrapUpPrompt(plan: SkillPlan, toolKey: string): string {
  const cols = plan.output.columns.length ? ` với đúng các cột: ${plan.output.columns.join(" · ")}` : "";
  return [
    `Skill \`${plan.name}\` bắt buộc gửi ${OUTPUT_SAY[plan.output.kind]} nhưng lượt này chưa tạo.`,
    `Gọi \`${toolKey}\` NGAY BÂY GIỜ từ dữ liệu đã thu thập ở trên${cols}.`,
    "Chỉ đưa dòng có nguồn thật đã đọc được; không bịa link, không bịa số.",
    "Không có kết quả nào ⇒ vẫn tạo file với một dòng ghi \"Không tìm thấy kết quả phù hợp\".",
  ].join(" ");
}

/**
 * K4 quyết định (THUẦN): lượt có skill ghim cần làm gì với file đầu ra.
 * `none` = skill không đòi file · `made` = đã gọi tool tạo file · `unavailable` = tool không có trong lượt (gói/agent tắt) · `force` = ép bước chốt.
 */
export function skillFileAction(
  plan: Pick<SkillPlan, "output"> | null,
  steps: readonly { toolCalls: readonly { toolName: string }[] }[],
  available: (key: string) => boolean,
): { action: "none" | "made" | "unavailable" | "force"; toolKey: string | null } {
  const toolKey = plan?.output.kind === "xlsx" ? "create_excel_file" : plan?.output.kind === "csv" ? "create_csv_file" : null;
  if (!toolKey) return { action: "none", toolKey: null };
  if (steps.some((s) => s.toolCalls.some((c) => c.toolName === toolKey))) return { action: "made", toolKey };
  return { action: available(toolKey) ? "force" : "unavailable", toolKey };
}
