// @axis twin-agent-axis@1 surface channel
import { z } from "zod";
import type { Executor } from "../executors/executor-registry.js";
import type { ExecutorReadiness } from "./skill-readiness.js";
import { skillBodyHash, stripFrontmatter, SKILL_BODY_MAX } from "./skill-plan.js";
import { twinSkillCheck, TWIN_SKILL_CONTRACT, TWIN_SKILL_STEPS_MAX, type SkillCheck } from "./twin-skill.js";

/**
 * PHASE-0.117 S117-K4 (doc 20 §2.3) — the "understand" compiler: natural Vietnamese ⇒ a DRAFT `twin-skill@1`. Pure (no DB, no network):
 *   ① fixed rules, always: app name ⇒ connector, verb ⇒ highest risk (`twinSkillHints`)
 *   ② ONE model call, done by the caller with the existing skill_compile budget: the prompt lists ONLY the executors this person may use
 *      (readiness ≠ unsupported, from `offerableExecutors`) — the model picks, never invents (`buildTwinSkillPrompt` / `parseTwinSkillReply`)
 *   ③ merge: an executor outside the list ⇒ `compiled.unresolved`; a sheet write gets `dedupe_by: source_ref` and a read-back step if the
 *      model left it out; a send gets its recipient from a suggestion step at approval; R2 / R3 approvals are added by `twinSkillCheck`.
 * The result is a draft + the checker's verdict. Nothing is stored here: the person saves it in the Editor (R-SKILL: no silent publish).
 */
// [2026-10-17 03:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K4 — new file.

const plain = (s: string) => String(s ?? "").replace(/[*_`>#]/g, " ").replace(/\s+/g, " ").trim();
const fold = (s: string) => " " + plain(s).toLowerCase() + " ";

/** ① app name ⇒ connector (doc 20 §2.3 step 1). Order matters only for readability; every hit is kept. */
const APP_RULES: { connector: string; words: string[] }[] = [
  { connector: "gmail", words: ["gmail", " thư ", " email ", " mail "] },
  { connector: "sheets", words: ["google sheets", " sheets", " sheet ", "bảng tính", " sổ thu chi", " sổ "] },
  { connector: "drive", words: ["google drive", " drive "] },
  { connector: "zalo_personal", words: [" zalo"] },
  { connector: "fb_composio", words: ["fanpage", "messenger", "facebook"] },
];
/** ① verb ⇒ risk (highest wins). */
const VERB_RULES: { risk: "R0" | "R1" | "R2" | "R3"; words: string[] }[] = [
  { risk: "R3", words: ["đặt đơn", "thanh toán", "chuyển khoản"] },
  { risk: "R2", words: [" gửi ", " đăng ", "trả lời", " nhắn "] },
  { risk: "R1", words: [" ghi ", " lưu ", " soạn ", " tạo "] },
  { risk: "R0", words: [" đọc ", " tìm ", " xem ", " tra "] },
];

export type TwinSkillHints = { connectors: string[]; max_risk: "R0" | "R1" | "R2" | "R3" | null };

export function twinSkillHints(text: string): TwinSkillHints {
  const t = fold(text);
  const connectors = APP_RULES.filter((r) => r.words.some((w) => t.includes(w))).map((r) => r.connector);
  const hit = VERB_RULES.find((r) => r.words.some((w) => t.includes(w)));
  return { connectors, max_risk: hit ? hit.risk : null };
}

// ── ② prompt + reply ────────────────────────────────────────────────────────────────────────────────────────────────

const replySchema = z.object({
  intent: z.array(z.string().min(2).max(120)).max(6).default([]),
  steps: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/).optional(),
        executor: z.string().max(80),
        input_from: z.string().max(40).optional(),
        say: z.string().max(200).default(""),
      }),
    )
    .max(TWIN_SKILL_STEPS_MAX)
    .default([]),
});
export type TwinSkillReply = z.infer<typeof replySchema>;

export function buildTwinSkillPrompt(input: { name: string; text: string; offer: readonly ExecutorReadiness[]; labels: ReadonlyMap<string, string>; hints: TwinSkillHints }): string {
  const list = input.offer.slice(0, 80).map((e) => `${e.executor} (${e.risk}) — ${input.labels.get(e.executor) ?? ""}`).join("\n");
  return [
    "Bạn đọc một VIỆC mà người dùng muốn trợ lý làm lặp lại (tiếng Việt tự nhiên) và trả về JSON THUẦN, không giải thích, không ```.",
    'Dạng: {"intent": ["…"], "steps": [{"id":"read_mail","executor":"…","input_from":"…","say":"…"}]}',
    "- intent: 2–5 câu người dùng có thể nói để gọi việc này.",
    "- steps: theo đúng thứ tự việc; `executor` là MỘT mã trong danh sách dưới đây; `input_from` là id của bước TRƯỚC mà bước này dùng kết quả; `say` ≤ 20 từ.",
    "- Không bịa mã ngoài danh sách. Không thêm bước người dùng không nói. Không ghi số điện thoại, email hay tên người nhận vào bất kỳ trường nào.",
    `Ứng dụng nhắc tới: ${input.hints.connectors.join(", ") || "-"}; mức cao nhất: ${input.hints.max_risk ?? "-"}`,
    "Mã được dùng:",
    list || "(không có)",
    `Tên việc: ${plain(input.name).slice(0, 120)}`,
    "VIỆC:",
    stripFrontmatter(input.text).slice(0, SKILL_BODY_MAX),
  ].join("\n");
}

export function parseTwinSkillReply(text: string): TwinSkillReply | null {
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

// ── ③ merge into a draft ────────────────────────────────────────────────────────────────────────────────────────────

const STORE = new Set(["sheets"]);

export type TwinSkillDraftInput = {
  skill_id: string;
  name: string;
  text: string;
  owner_ref: string;
  reply: TwinSkillReply | null;
  registry: readonly Executor[];
  /** executors this person may use (readiness ≠ unsupported) */
  offer: readonly ExecutorReadiness[];
};
export type TwinSkillDraft = { draft: Record<string, unknown> | null; check: SkillCheck | null; hints: TwinSkillHints; unresolved: string[] };

export function buildTwinSkillDraft(i: TwinSkillDraftInput): TwinSkillDraft {
  const hints = twinSkillHints(i.text);
  const unresolved: string[] = [];
  const byId = new Map(i.registry.map((e) => [e.id, e]));
  const allowed = new Set(i.offer.map((o) => o.executor));
  if (!i.reply || i.reply.steps.length === 0) {
    unresolved.push("chưa tách được bước — viết rõ từng việc (đọc gì, ghi vào đâu, gửi cho ai)");
    return { draft: null, check: null, hints, unresolved };
  }

  type Step = { id: string; executor: string; input_from?: string; dedupe_by?: "source_ref"; verify_of?: string; to?: { pick_at_approval: string } };
  const steps: Step[] = [];
  const ids = new Set<string>();
  const idOf = (want: string | undefined, ex: string) => {
    let base = want && /^[a-z][a-z0-9_]{0,35}$/.test(want) ? want : ex.replace(/\./g, "_").slice(0, 30);
    if (!/^[a-z]/.test(base)) base = "s_" + base;
    let id = base;
    for (let n = 2; ids.has(id); n++) id = `${base}_${n}`;
    ids.add(id);
    return id;
  };
  const rename = new Map<string, string>();

  for (const st of i.reply.steps) {
    const ex = byId.get(st.executor);
    if (!ex || !allowed.has(st.executor)) {
      unresolved.push(`bước "${plain(st.say || st.executor).slice(0, 60)}" chưa có cách làm (${st.executor.slice(0, 40)})`);
      continue;
    }
    const id = idOf(st.id, ex.id);
    if (st.id) rename.set(st.id, id);
    const from = st.input_from ? rename.get(st.input_from) : steps.length ? steps[steps.length - 1].id : undefined;
    const step: Step = { id, executor: ex.id, ...(from ? { input_from: from } : {}) };
    if (ex.risk === "R1" && ex.side_effect === "draft" && STORE.has(ex.connector)) {
      step.dedupe_by = "source_ref";
      steps.push(step);
      // read back what was written before anything else uses it (R-SKILL-11 + verify before send)
      const reader = i.registry.find((r) => r.connector === ex.connector && r.risk === "R0" && r.side_effect === "read" && allowed.has(r.id) && /\.get$/.test(r.id));
      const next = i.reply.steps[i.reply.steps.indexOf(st) + 1];
      if (reader && !(next && next.executor === reader.id)) {
        steps.push({ id: idOf(`verify_${id}`.slice(0, 40), reader.id), executor: reader.id, verify_of: id });
      }
      continue;
    }
    if (ex.side_effect === "external_send" && ex.id !== "fb.comment.reply" && ex.id !== "zalo.message.reply") {
      const suggest = [...steps].reverse().find((s) => s.executor === "contact.suggest");
      if (suggest) step.to = { pick_at_approval: suggest.id };
      else unresolved.push("chọn người nhận lúc duyệt — thêm bước gợi ý liên hệ (contact.suggest)");
    }
    if (ex.side_effect === "external_send" || ex.side_effect === "publish") {
      if (!steps.some((s) => s.executor === "reply.compose")) unresolved.push("bước gửi cần một mẫu tin cố định (reply.compose) trước nó");
    }
    steps.push(step);
  }
  // a verify step written by the model points at the write just before it
  steps.forEach((s, k) => {
    const ex = byId.get(s.executor);
    const prev = steps[k - 1];
    const pex = prev ? byId.get(prev.executor) : undefined;
    if (!s.verify_of && ex && pex && ex.risk === "R0" && pex.connector === ex.connector && STORE.has(ex.connector) && pex.risk === "R1") {
      s.verify_of = prev.id;
      delete s.input_from;
    }
  });
  if (!steps.length) return { draft: null, check: null, hints, unresolved };

  const connectors = new Map<string, string[]>();
  for (const s of steps) {
    const c = byId.get(s.executor)?.connector ?? "cell";
    connectors.set(c, [...new Set([...(connectors.get(c) ?? []), s.executor])]);
  }
  const draft = {
    contract: TWIN_SKILL_CONTRACT,
    skill_id: i.skill_id,
    name: plain(i.name).slice(0, 120) || "Việc mới",
    version: 1,
    body_hash: skillBodyHash(i.text),
    owner: { user_ref: i.owner_ref, visibility: "private" },
    status: "draft",
    intent: { examples: i.reply.intent.map((x) => plain(x).slice(0, 200)).filter(Boolean).slice(0, 10) },
    inputs: { required: [], defaults: {} },
    connectors: [...connectors].map(([id, executors]) => ({ id, executors })),
    steps,
    policy: { approvals: [], auto_r1: false },
    result: { outputs: [], evidence: {} },
    compiled: { by: "model", unresolved: unresolved.slice(0, 30).map((u) => u.slice(0, 120)), est_steps: steps.length },
  };
  return { draft, check: twinSkillCheck(draft, i.registry), hints, unresolved };
}
