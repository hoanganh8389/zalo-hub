/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-18 09:53 PM Johnny Chu - Chu Hoàng Anh] TOOL-ROUTER v1 — bộ chọn tool CHUNG của brain core khi model chính không gọi được tool.

/**
 * Vì sao: model qua provider hiện tại trả `toolCalls: []` và chỉ KỂ là đã làm ("đã lưu vào biên bản, ID PROJ-…", "đang render ảnh…"). Vá từng việc bằng một luồng
 * regex riêng không theo kịp 100–200 tool. Đường chung:
 *   ① xếp hạng ứng viên từ registry (tool-index.ts) — không model;
 *   ② model nhỏ (KHÔNG tool) chọn MỘT tool trong ứng viên + điền tham số, trả JSON; hoặc "none"; hoặc một câu hỏi lại khi thiếu tham số bắt buộc;
 *   ③ mã kiểm tham số bằng CHÍNH schema của tool (`asSchema(tool.inputSchema).validate`), sai ⇒ thử lại một lần kèm lỗi;
 *   ④ chính sách theo rủi ro: R0/R1 (đọc / nháp) ⇒ CELL CHẠY tool thật; R2/R3 (gửi ra ngoài / tiền / quyền) ⇒ không chạy, chỉ dặn model đây là việc cần chủ duyệt;
 *   ⑤ kết quả THẬT đi vào lượt model chính như một khối "[CELL ĐÃ CHẠY CÔNG CỤ THẬT]" để nó viết câu trả lời theo đúng kết quả.
 * Không ném: lỗi ở đâu cũng trả `{kind:"none"}` (lượt chạy như cũ).
 */
import { asSchema } from "ai";
import type { SmallLlm } from "../outreach-wording.js";
import { fold, rankTools, type ToolEntry } from "./tool-index.js";
import { rememberAsk, takeAsk } from "./pending-ask.js";
import type { PendingContext, PendingReply } from "./pending-reply.js";
import { asksManyDocs } from "../turn-context/route.js"; // [2026-10-27 09:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B2

export type RunnableTool = { description?: string; inputSchema?: unknown; execute?: (input: unknown, opts: { toolCallId: string; messages: [] }) => unknown };

export type RouterResult =
  | { kind: "none"; reason: string; candidates: string[] }
  | { kind: "ask"; tool: string; question: string; candidates: string[] }
  | { kind: "ran"; tool: string; args: Record<string, unknown>; output: unknown; failed: boolean; note: string; candidates: string[] }
  | { kind: "hint"; tool: string; args: Record<string, unknown>; note: string; candidates: string[] };

export type RouterDeps = {
  text: string;
  /** vài tin gần nhất của người gửi (cũ → mới), để hiểu "cái đó", "file vừa rồi" */
  recent?: readonly string[];
  tools: Readonly<Record<string, RunnableTool | undefined>>;
  index: readonly ToolEntry[];
  llm?: SmallLlm;
  /** tool do luồng riêng của cell sở hữu (hợp đồng, gửi thay, vẽ ảnh…) — không định tuyến lại */
  exclude?: ReadonlySet<string>;
  /** [2026-10-18 10:34 PM Johnny Chu - Chu Hoàng Anh] TOOL-ROUTER v1.1 — vai của người gửi: khách chỉ thấy tool khách được dùng (R-EXEC-10) */
  role?: "owner" | "staff" | "customer";
  /** [2026-10-18 11:29 PM Johnny Chu - Chu Hoàng Anh] v1.3 — khoá cuộc trò chuyện (`<account>:<thread>`) để nhớ câu cell vừa hỏi lại; bỏ trống ⇒ không nhớ */
  pendingKey?: string;
  /** [2026-10-19 03:06 PM Johnny Chu - Chu Hoàng Anh] doc 122 R-REGISTRY-V2 — điều kiện tiên quyết lượt này ĐÃ thoả (vd "file_in_turn"); tool có `requires` chưa thoả không là ứng viên */
  satisfied?: ReadonlySet<string>;
  /** [2026-10-19 03:41 PM Johnny Chu - Chu Hoàng Anh] doc 122 W3 — chỉ xét các tool này (người dùng vừa CHỌN trên thẻ làm rõ ⇒ không chọn lại giữa các tool khác) */
  only?: ReadonlySet<string>;
  /** [2026-10-19 07:43 PM Johnny Chu - Chu Hoàng Anh] doc 122 §15 — đọc câu trả lời cho câu bộ chọn vừa hỏi (model `fast`); null ⇒ regex */
  classifyReply?: (ctx: PendingContext, text: string) => Promise<PendingReply | null>;
  log?: (msg: string, data?: Record<string, unknown>) => void;
  /** [2026-10-24 02:14 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B10 — the document the person just sent here (brain-api/focus-doc): fills a missing `doc_code` instead of asking for it */
  focusDoc?: { code: string; title: string };
  /** [2026-10-24 03:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B6 (TC-10) — the Turn Context route's direct tool: first candidate when it is in the index (args / risk still checked as usual) */
  prefer?: string;
};

/** [2026-10-24 02:14 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B10 — THUẦN: the tool takes a `doc_code`, the model left it empty, a focus document exists ⇒ the args with that code */
export function withFocusDocCode(json: unknown, args: Record<string, unknown>, focus: { code: string } | undefined): Record<string, unknown> | null {
  if (!focus) return null;
  const props = json && typeof json === "object" ? (json as { properties?: Record<string, unknown> }).properties : undefined;
  if (!props || !("doc_code" in props)) return null;
  const has = typeof args.doc_code === "string" && args.doc_code.trim() !== "";
  return has ? null : { ...args, doc_code: focus.code };
}

/** tool KHÔNG bao giờ do bộ chọn chạy: duyệt gửi, tiền, quyền, thao tác nhóm không đảo ngược được */
export const NEVER_ROUTE = new Set(["approve_outbound", "connected_apps_approve", "place_order", "transfer_group_owner", "profile_set_policy", "create_website_account", "set_website_account_role", "kick_member", "undo_message"]);

const SYSTEM =
  "Bạn là bộ CHỌN CÔNG CỤ của trợ lý. Đọc yêu cầu của người dùng và danh sách công cụ ứng viên (tên, việc làm, tham số JSON Schema). " +
  "Chỉ trả về DUY NHẤT một JSON, không giải thích, không markdown:\n" +
  '{"tool":"<tên công cụ trong danh sách>"|"none","args":{...},"ask":"<câu hỏi lại ngắn>"|null}\n' +
  "QUY TẮC: (1) người dùng ĐANG NHỜ làm một việc mà một công cụ trong danh sách làm được ⇒ CHỌN công cụ đó (đừng trả \"none\" chỉ vì thiếu chi tiết: điền từ lời người dùng, thiếu thì dùng \"ask\"); " +
  "chỉ trả \"none\" khi là trò chuyện, hỏi ý kiến, hỏi tình trạng, kể chuyện, hoặc KHÔNG công cụ nào trong danh sách làm được việc đó (đừng gán việc cho công cụ không hợp: " +
  "đọc kỹ phần mô tả - công cụ chỉ mở / kết thúc phiên thì không phải công cụ ghi một ý); " +
  "(2) args điền đúng tên và kiểu theo JSON Schema; lấy giá trị từ lời người dùng, KHÔNG bịa số liệu, tên, ngày; nội dung cần ghi / soạn thì chép ĐỦ ý người dùng; " +
  "(3) thiếu tham số BẮT BUỘC mà không suy ra được ⇒ vẫn ghi tool, args phần có, và \"ask\" = MỘT câu hỏi lại ngắn bằng tiếng Việt; " +
  // [2026-10-19 09:30 PM Johnny Chu - Chu Hoàng Anh] ca 21:19 "làm lại file word gửi anh nhé" ⇒ hỏi "gửi lại file gốc" dù vừa bàn bài gout
  "\"làm lại / file đó / bản vừa rồi\" thì lấy chủ đề và nội dung từ TIN TRƯỚC ĐÓ (kể cả câu trợ lý vừa trả lời) — chỉ hỏi lại khi tin trước cũng không có; " +
  "(4) ngày giờ theo múi giờ Việt Nam, định dạng như schema yêu cầu.";

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}…` : s);

/** lệnh ngắn "làm đi": động từ việc + (đi | luôn | ngay | nhé | nha | giúp em)? — không có chữ nào khác */
const FOLLOW_UP_GO = /^\s*(?:ừ\s*,?\s*|ok\s*,?\s*|vâng\s*,?\s*)?(?:tạo|làm|soạn|vẽ|gửi|đăng|lưu|ghi|xuất|lập|viết|nhắc|đặt)(?:\s+(?:lại|file|giúp\s+(?:em|anh|mình)|đi|luôn|ngay|nhé|nha|nhen|cho\s+(?:em|anh|mình)|đó|này)){0,4}\s*[.!]*\s*$/iu;

// [2026-10-18 11:29 PM Johnny Chu - Chu Hoàng Anh] TOOL-ROUTER v1.3 — trả lời câu cell vừa hỏi lại
const YES_GO = /^\s*(?:có|ừ+m?|uh|ok[ea]?y?|okie|được|đc|vâng|dạ|đồng ý|chuẩn|chốt|đúng(?:\s+rồi)?)(?:\s*,?\s*(?:em|anh|chị|nhé|nha|đi|luôn|ạ|làm|tạo|soạn|vậy|thế|rồi)){0,4}\s*[.!]*\s*$/iu;
const NO_GO = /^\s*(?:không|ko|khỏi|thôi|hủy|huỷ|đừng|chưa cần)(?=[\s.,!]|$)/iu;
/** lời NHỜ làm (có động từ việc) và không phải câu hỏi tình trạng ("đã tạo … chưa?", "… xong chưa") — xét trên chữ đã bỏ dấu */
export function isRequest(text: string): boolean {
  const f = ` ${fold(text)} `;
  if (/ chua $/.test(f) || / (?:da|xong) .* chua /.test(f)) return false;
  return / (?:tao|lam|soan|luu|ghi|tim|nhac|dat|xuat|lap|viet|ve|dang|tra|tinh|doc|liet ke|tong hop|search|note) /.test(f);
}

async function schemaOf(t: RunnableTool): Promise<{ json: unknown; validate?: (v: unknown) => Promise<{ success: true; value: unknown } | { success: false; error: unknown }> }> {
  try {
    const s = asSchema(t.inputSchema as never);
    const json = await s.jsonSchema;
    const v = s.validate;
    return { json, ...(v ? { validate: async (x: unknown) => (await v(x)) as { success: true; value: unknown } | { success: false; error: unknown } } : {}) };
  } catch {
    return { json: {} };
  }
}

function parseJson(raw: string): { tool?: unknown; args?: unknown; ask?: unknown } | null {
  const m = /\{[\s\S]*\}/.exec(raw.replace(/```(?:json)?/g, ""));
  if (!m) return null;
  try {
    return JSON.parse(m[0]) as { tool?: unknown; args?: unknown; ask?: unknown };
  } catch {
    return null;
  }
}

const errorText = (out: unknown): string | null => {
  const o = out as { ok?: unknown; loi?: unknown; error?: unknown } | null;
  if (o && typeof o === "object") {
    if (typeof o.loi === "string") return o.loi;
    if (o.ok === false) return typeof o.error === "string" ? o.error : "công cụ báo không thành công";
  }
  return null;
};

async function drain(out: unknown): Promise<unknown> {
  if (out && typeof (out as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === "function") {
    let last: unknown;
    for await (const part of out as AsyncIterable<unknown>) last = part;
    return last;
  }
  return out;
}

export function ranNote(e: ToolEntry, args: Record<string, unknown>, output: unknown, failed: boolean): string {
  const body = clip(typeof output === "string" ? output : JSON.stringify(output ?? null), 3000);
  return (
    `[CELL ĐÃ CHẠY CÔNG CỤ THẬT ngay trước tin này: ${e.label} (${e.key})]\nTham số: ${clip(JSON.stringify(args), 600)}\nKết quả${failed ? " (LỖI)" : ""}: ${body}\n` +
    (failed
      ? "Công cụ BÁO LỖI: nói thật với người dùng lý do trên, không nói là đã làm được, không bịa cách khác.\n---"
      : "Viết câu trả lời dựa ĐÚNG kết quả trên (tên, mã, link chỉ lấy từ kết quả). KHÔNG gọi lại công cụ này, KHÔNG nói đã làm thêm việc nào khác ngoài kết quả trên.\n---")
  );
}

export function hintNote(e: ToolEntry, args: Record<string, unknown>): string {
  return (
    `[CELL GHI NHẬN: yêu cầu này là việc của công cụ «${e.label}» (${e.key}) — việc ${e.risk === "R3" ? "liên quan tiền / quyền" : "gửi ra ngoài / đăng công khai"}, CẦN CHỦ DUYỆT, cell CHƯA làm.]\n` +
    `Tham số dự kiến: ${clip(JSON.stringify(args), 600)}\nNói rõ với người dùng là CHƯA làm; nếu có công cụ soạn nháp thì soạn nháp và chờ duyệt; TUYỆT ĐỐI không nói "đã đăng / đã gửi / đã lưu".\n---`
  );
}

export async function runToolRouter(d: RouterDeps): Promise<RouterResult> {
  const text = d.text.trim();
  const none = (reason: string, candidates: string[] = []): RouterResult => ({ kind: "none", reason, candidates });
  if (!text || !d.llm) return none(!text ? "empty" : "no_llm");
  const index = d.index.filter((e) => d.tools[e.key] && !NEVER_ROUTE.has(e.key) && !d.exclude?.has(e.key) && (d.role !== "customer" || e.customerOk) && e.requires.every((r) => d.satisfied?.has(r)) && (!d.only || d.only.has(e.key)));
  const pending = d.pendingKey ? takeAsk(d.pendingKey) : undefined;
  let pe = pending ? index.find((e) => e.key === pending.tool) : undefined;
  // [2026-10-19 07:43 PM Johnny Chu - Chu Hoàng Anh] doc 122 §15 (R-PENDING-REPLY) — model `fast` đọc tin này là đồng ý / huỷ / đưa dữ liệu / việc mới; không có model ⇒ regex YES_GO / NO_GO cũ
  const pr = pe && pending && d.classifyReply ? await d.classifyReply({ kind: "router_ask", question: pending.question, options: [] }, text) : null;
  if (pe && (pr ? pr.relation === "cancel" : NO_GO.test(text))) return none("pending_declined", [pe.key]);
  if (pe && pr && pr.relation !== "answer") {
    d.log?.("tool_router.pending_dropped", { tool: pe.key, relation: pr.relation });
    pe = undefined; // việc mới / đổi chủ đề / trò chuyện: không kéo câu hỏi cũ vào
  }
  // "có", "ok", "soạn đi" sau câu cell vừa hỏi ⇒ tham số đã có mà hợp lệ thì chạy luôn, không hỏi model
  if (pe && pending && (pr ? pr.relation === "answer" && !pr.value : text.length <= 40 && (YES_GO.test(text) || FOLLOW_UP_GO.test(text)))) {
    const s = await schemaOf(d.tools[pe.key]!);
    const check = s.validate ? await s.validate(pending.args) : { success: true as const, value: pending.args };
    if (check.success) {
      d.log?.("tool_router.pending_yes", { tool: pe.key });
      return finish(d, pe, (check.value ?? pending.args) as Record<string, unknown>, [pe.key]);
    }
  }
  // [2026-10-18 11:00 PM Johnny Chu - Chu Hoàng Anh] câu NGẮN kiểu "tạo đi", "làm luôn đi", "đăng đi" là lệnh làm tiếp việc vừa bàn ⇒ xếp hạng theo cả tin liền trước của người dùng
  // (ca 22:58 "tạo đi" sau cuộc bàn về file excel). "ok", "dạ", "cảm ơn" KHÔNG thuộc loại này (không bao giờ kéo lại việc cũ).
  const followUp = FOLLOW_UP_GO.test(text) && text.length <= 40;
  // câu của người dùng (không phải câu trả lời của trợ lý, đánh nhãn "(trợ lý vừa trả lời)" ở agent-loop)
  const lastAsk = followUp ? [...(d.recent ?? [])].reverse().find((r) => r.trim().length >= 12 && !r.startsWith("(trợ lý")) ?? "" : "";
  const ranked = rankTools(lastAsk ? `${lastAsk}\n${text}` : text, index);
  let cands = ranked.map((r) => index.find((e) => e.key === r.key)!);
  // [2026-10-18 11:29 PM Johnny Chu - Chu Hoàng Anh] TOOL-ROUTER v1.3 — lượt trước cell HỎI LẠI về một tool ⇒ tool đó đứng đầu ứng viên, model nhỏ thấy câu đã hỏi + tham số đã có
  if (pe) cands = [pe, ...cands.filter((c) => c.key !== pe.key)].slice(0, 6);
  // [2026-10-24 03:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B6 — no pending question: the direct tool of the Turn Context goes first (it may be outside the ranked list)
  const pref = !pe && d.prefer ? index.find((e) => e.key === d.prefer) : undefined;
  if (pref) cands = [pref, ...cands.filter((c) => c.key !== pref.key)].slice(0, 6);
  let keys = cands.map((c) => c.key);
  if (cands.length === 0) return none("no_candidate");
  let schemas = await Promise.all(cands.map((c) => schemaOf(d.tools[c.key]!)));
  const listOf = () =>
    cands.map((c, i) => `- ${c.key} — ${c.label}: ${clip(c.description, 300)}\n  tham số: ${clip(JSON.stringify(schemas[i]!.json), 900)}`).join("\n");
  const recent = (d.recent ?? []).slice(-3).map((r) => `- ${clip(r, 300)}`).join("\n");
  // [2026-10-24 02:14 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B10 — the small model sees which document "file này / tóm tắt" points at
  // [2026-10-27 09:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B2 — the person asks for SEVERAL files ⇒ no focus doc code (neither the note nor the auto-fill); the model lists with journal_find
  const focusDoc = d.focusDoc && !asksManyDocs(text) ? d.focusDoc : undefined;
  if (d.focusDoc && !focusDoc) d.log?.("tool_router.focus_doc_skipped_many", { code: d.focusDoc.code });
  const focusNote = focusDoc ? `\n\nTÀI LIỆU NGƯỜI DÙNG VỪA GỬI Ở ĐÂY: ${focusDoc.code} «${clip(focusDoc.title, 120)}». Yêu cầu không nêu tài liệu khác ⇒ doc_code = "${focusDoc.code}", KHÔNG hỏi mã.` : "";
  const pendingNote = pe && pending
    ? `\n\nLƯỢT TRƯỚC CELL ĐÃ HỎI LẠI người dùng về công cụ ${pe.key}: «${clip(pending.question, 300)}». Tham số đã có: ${clip(JSON.stringify(pending.args), 900)}. ` +
      "Tin hiện tại là câu trả lời: GHÉP vào tham số đã có và chọn lại công cụ đó (trừ khi người dùng đổi hẳn sang việc khác)."
    : "";
  // một tool trội hẳn + câu là lời NHỜ làm (không phải hỏi tình trạng) ⇒ model nhỏ trả "none" thì hỏi lại MỘT lần chỉ với tool đó (ca 12792 / 12794)
  const top = ranked[0];
  const dominant = !!top && top.score >= 6 && (ranked.length === 1 || top.score >= ranked[1]!.score + 3);
  let focused = false;
  let errors = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    let raw: string;
    try {
      raw = await d.llm(
        SYSTEM,
        `${recent ? `TIN TRƯỚC ĐÓ CỦA NGƯỜI DÙNG:\n${recent}\n\n` : ""}YÊU CẦU:\n${clip(text, 2500)}\n\nCÔNG CỤ ỨNG VIÊN:\n${listOf()}${focusNote}${pendingNote}${errors}`,
        { maxTokens: 1500, timeoutMs: 25_000 },
      );
    } catch (err) {
      return none(`llm_error: ${err instanceof Error ? err.message : String(err)}`, keys);
    }
    const j = parseJson(raw);
    // câu trả lời THÔ của model nhỏ (cắt) — chẩn đoán "vì sao none / không đọc được" từ log, không đoán
    d.log?.("tool_router.raw", { attempt, focused, raw: clip(raw.replace(/\s+/g, " "), 320), candidates: keys });
    if (!j || typeof j.tool !== "string") return none("unparsable", keys);
    if (j.tool === "none") {
      if (!focused && dominant && isRequest(text)) {
        focused = true;
        cands = [cands.find((c) => c.key === top!.key) ?? cands[0]!];
        schemas = [schemas[keys.indexOf(cands[0]!.key)] ?? (await schemaOf(d.tools[cands[0]!.key]!))];
        keys = [cands[0]!.key];
        errors =
          `\n\nLẦN TRƯỚC bạn trả "none", nhưng người dùng ĐANG NHỜ làm việc và ${keys[0]} là công cụ khớp rõ nhất. ` +
          "Chọn nó và điền args từ lời người dùng (thiếu thì để trống phần không bắt buộc). Chỉ trả \"none\" nếu chắc chắn công cụ này KHÔNG làm được việc đó.";
        d.log?.("tool_router.focus", { tool: keys[0], score: top!.score });
        continue;
      }
      return none(focused ? "model_none_focused" : "model_none", keys);
    }
    const i = keys.indexOf(j.tool);
    if (i < 0) return none(`not_a_candidate:${j.tool.slice(0, 40)}`, keys);
    const e = cands[i]!;
    const args = j.args && typeof j.args === "object" && !Array.isArray(j.args) ? (j.args as Record<string, unknown>) : {};
    const ask = typeof j.ask === "string" && j.ask.trim() ? clip(j.ask.trim(), 300) : "";
    // v1.3: KIỂM THAM SỐ TRƯỚC. Đủ và đúng ⇒ chạy, bỏ câu hỏi phụ (ca 12795: args Excel đã hợp lệ mà cell vẫn hỏi "có muốn gửi danh sách…").
    // Chỉ hỏi lại khi tham số THIẾU / SAI thật.
    const check = schemas[i]!.validate ? await schemas[i]!.validate!(args) : { success: true as const, value: args };
    if (check.success) return finish(d, e, (check.value ?? args) as Record<string, unknown>, keys);
    // [2026-10-24 02:14 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B10 (ca 02:07 "tóm tắt cho anh" ⇒ "Anh gửi mã tài liệu…") — the missing code is the file just sent ⇒ fill it and run, never ask
    const filled = withFocusDocCode(schemas[i]!.json, args, focusDoc);
    if (filled) {
      const again = schemas[i]!.validate ? await schemas[i]!.validate!(filled) : { success: true as const, value: filled };
      if (again.success) {
        d.log?.("tool_router.focus_doc_filled", { tool: e.key, code: focusDoc!.code });
        return finish(d, e, (again.value ?? filled) as Record<string, unknown>, keys);
      }
    }
    if (ask) {
      if (d.pendingKey) rememberAsk(d.pendingKey, { tool: e.key, args, question: ask });
      return { kind: "ask", tool: e.key, question: ask, candidates: keys };
    }
    errors = `\n\nLẦN TRƯỚC chọn ${e.key} nhưng tham số SAI: ${clip(String((check.error as { message?: unknown })?.message ?? check.error), 400)}. Sửa lại đúng schema.`;
    d.log?.("tool_router.invalid_args", { tool: e.key, attempt });
  }
  return none("invalid_args_twice", keys);
}

/** R0/R1 (và R2 trả lời trong chính chat) ⇒ chạy thật; R2 gửi ra ngoài / R3 / không có execute ⇒ chỉ ghi nhận */
async function finish(d: RouterDeps, e: ToolEntry, valid: Record<string, unknown>, keys: string[]): Promise<RouterResult> {
  // R2 chỉ-trong-cuộc-trò-chuyện (thẻ sản phẩm, QR đơn, sticker, thả cảm xúc) là câu trả lời ngay trong chat của người gửi ⇒ chạy được; R2 gửi ra ngoài / R3 ⇒ chỉ ghi nhận
  if (e.risk === "R3" || (e.risk === "R2" && !e.inThread)) return { kind: "hint", tool: e.key, args: valid, note: hintNote(e, valid), candidates: keys };
  const exec = d.tools[e.key]!.execute;
  if (!exec) return { kind: "hint", tool: e.key, args: valid, note: hintNote(e, valid), candidates: keys };
  let output: unknown;
  try {
    output = await drain(await exec(valid, { toolCallId: `cell-router-${e.key}`, messages: [] }));
  } catch (err) {
    output = { ok: false, loi: err instanceof Error ? err.message : String(err) };
  }
  const failed = errorText(output) !== null;
  return { kind: "ran", tool: e.key, args: valid, output, failed, note: ranNote(e, valid, output, failed), candidates: keys };
}
