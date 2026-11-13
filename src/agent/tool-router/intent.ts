/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-19 03:19 PM Johnny Chu - Chu Hoàng Anh] doc 122 §4.1 (W2) — lớp Ý ĐỊNH `intent@1`: model NHỎ (mục đích `router`) chỉ nhìn danh mục NHÓM việc, không nhìn tool.

/**
 * Đầu vào nhỏ (tin hiện tại + 3 tin trước + câu cell vừa hỏi + 17 dòng nhóm) ⇒ JSON:
 *   { kind: chat | do | status | multi | unclear, tasks: [{ goal, group, after }], ambiguity: none | which_tool | missing_slot | scope, confidence: 0..1 }
 * Mã kiểm mọi trường (nhóm phải thuộc EXECUTOR_GROUPS, tối đa 5 việc, `after` trỏ về việc trước). Sai / hết giờ / confidence < 0.6 ⇒ `null`: lượt chạy như trước W2
 * (bộ tool đầy đủ). Lớp này CHỈ thu hẹp, không bao giờ chạy tool.
 */
import { EXECUTOR_GROUPS, GROUP_LABELS, type ExecutorGroup } from "../../executors/executor-registry.js";
import type { SmallLlm } from "../outreach-wording.js";
import { rankTools, type ToolEntry } from "./tool-index.js";
import type { RouterView } from "../turn-view.js";

export const INTENT_KINDS = ["chat", "do", "status", "multi", "unclear"] as const;
export const INTENT_AMBIGUITY = ["none", "which_tool", "missing_slot", "scope"] as const;
export type IntentKind = (typeof INTENT_KINDS)[number];
export type IntentAmbiguity = (typeof INTENT_AMBIGUITY)[number];
export type IntentTask = { goal: string; group: ExecutorGroup; after: number | null };
export type Intent = { kind: IntentKind; tasks: IntentTask[]; ambiguity: IntentAmbiguity; confidence: number; view?: RouterView };
// [2026-10-25 01:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.136 S136-S3b — `view`: the person asks the assistant to answer AS IT WOULD A CUSTOMER (role-play customer care) ⇒ "as_customer";
// asks to stop that ⇒ "self"; anything else ⇒ absent. Read by the model, never by a regex (owner rule); turn-view.ts keeps it per chat.
export const INTENT_VIEWS = ["as_customer", "self"] as const;

export const INTENT_MIN_CONFIDENCE = 0.6;
/** dấu hiệu để test / log nhận ra lời gọi này */
export const INTENT_MARKER = "BỘ NHẬN Ý ĐỊNH";

const catalog = (): string => EXECUTOR_GROUPS.map((g) => `- ${g}: ${GROUP_LABELS[g]}`).join("\n");

const SYSTEM = (): string =>
  `Bạn là ${INTENT_MARKER} của trợ lý. Đọc tin của người dùng (kèm vài tin trước) và cho biết họ MUỐN GÌ. Chỉ trả về DUY NHẤT một JSON, không giải thích, không markdown:\n` +
  '{"kind":"chat|do|status|multi|unclear","tasks":[{"goal":"<việc, một câu>","group":"<mã nhóm>","after":null|<số thứ tự việc trước, tính từ 0>}],"ambiguity":"none|which_tool|missing_slot|scope","confidence":0.0-1.0}\n' +
  "kind: chat = trò chuyện / hỏi ý kiến / kể chuyện / cảm ơn (tasks rỗng) · do = nhờ làm MỘT việc · multi = nhờ ≥ 2 việc · " +
  'status = hỏi tình trạng ("đã tạo … chưa?", "xong chưa") · unclear = không đoán được người dùng muốn gì.\n' +
  "ambiguity: none = đủ rõ · which_tool = hai nhóm / hai cách làm đều hợp · missing_slot = thiếu thông tin bắt buộc · scope = chưa rõ làm tới đâu / theo hướng nào.\n" +
  'Thêm khoá "view" vào JSON CHỈ khi người dùng nói rõ, còn lại KHÔNG có khoá này: "view":"as_customer" = họ muốn trợ lý trả lời NHƯ ĐANG NÓI VỚI KHÁCH HÀNG ' +
  '(xem như khách, đóng vai / đứng vai chăm sóc khách, thử trả lời khách) · "view":"self" = họ bảo thôi vai đó, quay lại làm trợ lý của họ.\n' +
  "Chọn group CHỈ trong danh mục dưới đây; mỗi việc đúng một nhóm; tối đa 5 việc; việc cần kết quả của việc trước thì ghi after. " +
  'Câu ngắn kiểu "làm đi", "có", "ok" thì dựa vào TIN TRƯỚC / CÂU CELL VỪA HỎI. Không bịa việc người dùng không nhờ.\n\nDANH MỤC NHÓM:\n' +
  catalog();

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}…` : s);

/** câu quá ngắn / chỉ là xã giao: không tốn một lời gọi model */
export function intentWorthAsking(text: string): boolean {
  const t = text.trim();
  return t.length >= 6 && !/^(?:ok|oke|okie|dạ|vâng|ừ|ừm|vâng ạ|cảm ơn|cám ơn|thanks?|chào|hi|hello|xin chào|tạm biệt)(?:[\s.!,]*(?:em|anh|chị|nhé|nha|ạ|nhiều)){0,3}[\s.!]*$/iu.test(t);
}

export function parseIntent(raw: string): Intent | null {
  const m = /\{[\s\S]*\}/.exec(raw.replace(/```(?:json)?/g, ""));
  if (!m) return null;
  let j: { kind?: unknown; tasks?: unknown; ambiguity?: unknown; confidence?: unknown };
  try {
    j = JSON.parse(m[0]) as typeof j;
  } catch {
    return null;
  }
  if (typeof j.kind !== "string" || !(INTENT_KINDS as readonly string[]).includes(j.kind)) return null;
  const conf = typeof j.confidence === "number" && Number.isFinite(j.confidence) ? Math.min(1, Math.max(0, j.confidence)) : 0;
  const ambiguity = (INTENT_AMBIGUITY as readonly string[]).includes(String(j.ambiguity)) ? (j.ambiguity as IntentAmbiguity) : "none";
  const tasks: IntentTask[] = [];
  for (const t of Array.isArray(j.tasks) ? (j.tasks as unknown[]).slice(0, 5) : []) {
    const o = t as { goal?: unknown; group?: unknown; after?: unknown } | null;
    if (!o || typeof o.group !== "string" || !(EXECUTOR_GROUPS as readonly string[]).includes(o.group)) continue;
    const after = typeof o.after === "number" && Number.isInteger(o.after) && o.after >= 0 && o.after < tasks.length ? o.after : null;
    tasks.push({ goal: clip(typeof o.goal === "string" ? o.goal.trim() : "", 200), group: o.group as ExecutorGroup, after });
  }
  const said = String((j as { view?: unknown }).view ?? "");
  const view = (INTENT_VIEWS as readonly string[]).includes(said) ? (said as RouterView) : undefined;
  return { kind: j.kind as IntentKind, tasks, ambiguity, confidence: conf, ...(view ? { view } : {}) };
}

export type IntentDeps = {
  text: string;
  recent?: readonly string[];
  /** câu cell vừa hỏi lại (thẻ chọn / bộ chọn tool) — "có", "1", "soạn đi" trả lời câu này */
  pendingQuestion?: string;
  llm?: SmallLlm;
  log?: (msg: string, data?: Record<string, unknown>) => void;
};

/**
 * Cầu chì: lỗi / hết giờ / không đọc được liên tiếp ≥ 3 lần ⇒ tắt 10 phút (mỗi lượt không phải chờ thêm 6 giây vô ích). Một lần thành công ⇒ đóng lại.
 * "chưa đủ tin cậy" KHÔNG tính là lỗi (model nhỏ vẫn chạy tốt).
 */
const BREAKER_AT = 3;
const BREAKER_MS = 10 * 60_000;
let fails = 0;
let openUntil = 0;
export function intentBreakerOpen(now = Date.now()): boolean {
  return now < openUntil;
}
export function resetIntentBreaker(): void {
  fails = 0;
  openUntil = 0;
}
function noteIntent(ok: boolean, now = Date.now()): void {
  if (ok) {
    fails = 0;
    return;
  }
  if (++fails >= BREAKER_AT) {
    openUntil = now + BREAKER_MS;
    fails = 0;
  }
}

/** Không ném: lỗi / hết giờ / không đọc được / chưa đủ tin cậy ⇒ null (lượt chạy như cũ). */
export async function runIntent(d: IntentDeps): Promise<Intent | null> {
  if (!d.llm || !intentWorthAsking(d.text)) return null;
  if (intentBreakerOpen()) {
    d.log?.("intent.breaker_open", {});
    return null;
  }
  const recent = (d.recent ?? []).slice(-3).map((r) => `- ${clip(r, 240)}`).join("\n");
  const user =
    `${recent ? `TIN TRƯỚC ĐÓ CỦA NGƯỜI DÙNG:\n${recent}\n\n` : ""}${d.pendingQuestion ? `CÂU CELL VỪA HỎI LẠI: «${clip(d.pendingQuestion, 240)}»\n\n` : ""}TIN HIỆN TẠI:\n${clip(d.text.trim(), 1500)}`;
  let raw: string;
  try {
    raw = await d.llm(SYSTEM(), user, { maxTokens: 1200, timeoutMs: 6_000 }); // chỗ cho suy nghĩ ngầm (ca 13067)
  } catch (err) {
    d.log?.("intent.llm_error", { err: err instanceof Error ? err.message.slice(0, 160) : String(err).slice(0, 160) });
    noteIntent(false);
    return null;
  }
  const it = parseIntent(raw);
  noteIntent(!!it);
  d.log?.("intent.raw", { raw: clip(raw.replace(/\s+/g, " "), 300), ok: !!it });
  if (!it || it.confidence < INTENT_MIN_CONFIDENCE) return null;
  return it;
}

/**
 * [2026-10-19 05:11 PM Johnny Chu - Chu Hoàng Anh] Ca thật 19/10 lượt 13012 ("research tìm kiếm rồi làm file word gửi anh nhé"): `context_budget` ghi systemTokens 24.340 + toolTokens 51.712
 * (≈ 76k token CỐ ĐỊNH mỗi lượt: 83 tool MCP của site + tool native). Bước 1 (hai web_fetch) đã chạm trần 128k ⇒ vòng dừng, lượt chốt không tool chạy 56 giây, lượt quá giờ 90 giây, chủ nhận
 * "trục trặc". Ý định bằng model chưa chạy được (ô `router` trống / cầu chì) ⇒ DỰNG Ý ĐỊNH bằng xếp hạng thuần mã (từ khoá + câu mẫu của registry, không model, < 1 ms):
 * chỉ khi tool đầu đạt ≥ 6 điểm (rõ ràng); lấy tối đa 3 nhóm đứng đầu. Mơ hồ / không khớp ⇒ null (bộ tool đầy đủ như cũ). Lối ra vẫn là `more_tools(nhóm)`.
 */
export function heuristicIntent(text: string, index: readonly ToolEntry[], satisfied?: ReadonlySet<string>): Intent | null {
  if (!intentWorthAsking(text)) return null;
  const pool = index.filter((e) => e.group && e.requires.every((r) => satisfied?.has(r)));
  const top = rankTools(text, pool, 8, 6);
  if (top.length === 0) return null;
  const groups: ExecutorGroup[] = [];
  for (const r of top) {
    const g = pool.find((e) => e.key === r.key)?.group;
    if (g && !groups.includes(g)) groups.push(g);
    if (groups.length >= 3) break;
  }
  if (groups.length === 0) return null;
  return { kind: groups.length > 1 ? "multi" : "do", tasks: groups.map((g) => ({ goal: g, group: g, after: null })), ambiguity: "none", confidence: 0.65 };
}
