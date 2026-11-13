// @axis twin-agent-axis@1 seam notebook-graph
/**
 * [2026-10-27 08:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.143 S143-B1…B4 (D143-1/2/3, notebook-graph-ask@1) — LAYER 2 of a notebook answer.
 * The site's `brain.graph_ask` (core/twinbrain, NO LLM) hands the GraphRAG evidence of the focused notebook as DATA; this module
 *   · asks for it (mandatory on a notebook turn unless focus.use_kg is false),
 *   · renders it as the prompt block (data in tags, R-PROMPT-CHAIN),
 *   · gates the answer by code: a `[nb:N/pM]` token that is not in the evidence is removed, the tokens that stay become `cited_passages`,
 *   · derives the nodes to light up (`kg_highlight`) and the follow-up chips from what the answer really used.
 * Everything except `fetchGraphEvidence` is pure.
 */
import { callSiteTool, mcpEligible, siteScopeOf, type SiteToolDescriptor } from "../brain-core/mcp/site-tools.js";
import { recordMcpCall, type TurnAxis } from "./turn-axis.js";
import { interpretMcpResult } from "./tools/mcp-result.js";
import { createLogger } from "../shared/logger.js";

const log = createLogger("notebook-graph");

export const GRAPH_ASK_TOOL = "brain.graph_ask";
export const GRAPH_ASK_TIMEOUT_MS = 8_000;
export const TOKEN_RE = /\[nb:(\d{1,12})\/p(\d{1,12})\]/g;
export const MAX_CHIPS = 4;

export type GraphMode = "graph" | "vector_fallback" | "keyword_fallback" | "empty";

export type GraphPassage = {
  token: string;
  notebook_id: number;
  passage_id: number;
  source_id: number;
  source_title: string;
  heading_path: string[];
  content: string;
  score: number;
  score_source: string;
  entity_ids: number[];
};
export type GraphTriple = { relation_id: number; head: string; predicate: string; tail: string; head_id: number; tail_id: number; text?: string };
export type GraphEntity = { id: number; name: string; type: string; weight: number };
export type GraphEvidence = {
  mode: GraphMode;
  reason?: string;
  summary: string;
  source_map: GraphPassage[];
  triples: GraphTriple[];
  entities: GraphEntity[];
  question_seeds: string[];
  stats: { seed_entities: number; seed_relations: number; expanded: number; reranked: number; took_ms: number; bin: string };
};

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);
const str = (v: unknown): string => (typeof v === "string" ? v : v == null ? "" : String(v));
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The site answer (envelope `{summary, data}` or the bare `data`) ⇒ evidence; null when it has no recognisable mode. Pure, tolerant. */
export function parseGraphEvidence(raw: unknown): GraphEvidence | null {
  const top = obj(raw);
  const d = obj(top.source_map !== undefined || top.mode !== undefined ? top : top.data);
  const mode = str(d.mode) as GraphMode;
  if (!["graph", "vector_fallback", "keyword_fallback", "empty"].includes(mode)) return null;
  const source_map: GraphPassage[] = arr(d.source_map)
    .map((p) => obj(p))
    .map((p) => ({
      token: str(p.token),
      notebook_id: num(p.notebook_id),
      passage_id: num(p.passage_id),
      source_id: num(p.source_id),
      source_title: str(p.source_title).slice(0, 160),
      heading_path: arr(p.heading_path).map(str).filter(Boolean).slice(0, 6),
      content: str(p.content).slice(0, 1200),
      score: num(p.score),
      score_source: str(p.score_source),
      entity_ids: arr(p.entity_ids).map(num).filter((n) => n > 0),
    }))
    // the token IS the identity: it must be exactly what the ids say, else the row is dropped (never trust a half-formed pair)
    .filter((p) => p.notebook_id > 0 && p.passage_id > 0 && p.token === `[nb:${p.notebook_id}/p${p.passage_id}]`);
  const st = obj(d.stats);
  return {
    mode,
    ...(d.reason ? { reason: str(d.reason) } : {}),
    summary: str(top.summary).slice(0, 300),
    source_map,
    triples: arr(d.triples)
      .map((t) => obj(t))
      .map((t) => ({ relation_id: num(t.relation_id), head: str(t.head), predicate: str(t.predicate), tail: str(t.tail), head_id: num(t.head_id), tail_id: num(t.tail_id), text: str(t.text) }))
      .slice(0, 12),
    entities: arr(d.entities)
      .map((e) => obj(e))
      .map((e) => ({ id: num(e.id), name: str(e.name), type: str(e.type), weight: num(e.weight) }))
      .filter((e) => e.id > 0)
      .slice(0, 24),
    question_seeds: arr(d.question_seeds).map(str).filter(Boolean).slice(0, 6),
    stats: { seed_entities: num(st.seed_entities), seed_relations: num(st.seed_relations), expanded: num(st.expanded), reranked: num(st.reranked), took_ms: num(st.took_ms), bin: str(st.bin) || "ok" },
  };
}

/** Ask the site for the evidence. null ⇒ the site could not / would not (listing lacks the tool, timeout, error): the turn goes on without it. */
export async function fetchGraphEvidence(axis: TurnAxis, query: string, opts: { sourceIds?: number[]; guruId?: number; topK?: number } = {}): Promise<GraphEvidence | null> {
  const nb = axis.focusNotebookId ?? 0;
  if (nb <= 0 || !mcpEligible(axis)) {
    log.info({ notebook: nb, why: nb <= 0 ? "no_focus" : "not_mcp_eligible" }, "graph_ask bỏ qua");
    return null;
  }
  const desc: SiteToolDescriptor | undefined = axis.siteTools?.find((d) => d.name === GRAPH_ASK_TOOL);
  if (!desc) {
    // the usual cause on a fresh deploy: the SITE has no brain.graph_ask yet (or its tools/list is cached for 60 s)
    log.warn({ notebook: nb, offered: axis.siteTools?.length ?? 0, listing: axis.siteToolsListing?.state ?? "none" }, "graph_ask: website không liệt kê brain.graph_ask cho lượt này");
    return null;
  }
  const t0 = Date.now();
  const r = await callSiteTool(
    siteScopeOf(axis),
    GRAPH_ASK_TOOL,
    { notebook_id: nb, query: query.slice(0, 2000), ...(opts.sourceIds?.length ? { source_ids: opts.sourceIds } : {}), ...(opts.guruId ? { guru_id: opts.guruId } : {}), top_k: opts.topK ?? 8 },
    { readOnly: true, seq: (axis.mcpCalls?.length ?? 0) + 1, timeoutMs: GRAPH_ASK_TIMEOUT_MS },
  );
  const out = interpretMcpResult(r);
  const ok = out.kind === "ok";
  if (!ok) log.warn({ notebook: nb, kind: out.kind, code: "code" in out ? out.code : "", message: "message" in out ? String(out.message ?? "").slice(0, 160) : "" }, "graph_ask: website không trả bằng chứng");
  recordMcpCall(axis, { tool: GRAPH_ASK_TOOL, ms: Date.now() - t0, ok, degraded: !ok });
  return ok ? parseGraphEvidence(out.data) : null;
}

/** words that make a question lean on the previous one ("phân khúc đạm NÀY có gì KHÁC") */
const FOLLOW_UP_RE = /(^|\s)(này|đó|ấy|trên|vậy|nó|khác|thêm|tiếp|còn|so với|thì sao)(\s|[?.!,]|$)/iu;

/**
 * [2026-10-27 11:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.143 (live T143-1, turn 3) — the graph is searched by MEANING, so "phân khúc đạm này có gì khác" alone finds nothing.
 * A short / referring question carries the previous user question with it. Pure.
 */
export function graphQueryOf(text: string, history: ReadonlyArray<{ role: string; content: string }> = []): string {
  const q = text.trim();
  const prev = [...history].reverse().find((h) => h.role === "user" && h.content.trim() && h.content.trim() !== q)?.content.trim() ?? "";
  if (!prev || (q.length >= 80 && !FOLLOW_UP_RE.test(q))) return q;
  if (!FOLLOW_UP_RE.test(q) && q.length >= 40) return q;
  return `${prev.slice(0, 300)} — ${q}`.slice(0, 2000);
}

/** One line for the timeline ("Quá trình AI suy luận"). Pure. */
export function timelineLabel(ev: GraphEvidence): string {
  return ev.mode === "empty"
    ? "Bóc đồ thị notebook · chưa thấy đoạn nào khớp"
    : `Bóc đồ thị notebook · ${ev.source_map.length} đoạn · ${ev.triples.length} quan hệ · ${ev.entities.length} thực thể`;
}

/**
 * The prompt block (R-PROMPT-CHAIN: data inside tags, rules outside). The model composes from THIS and may cite only the tokens listed.
 * `mode empty` / degraded modes say what the model must admit. Pure.
 */
export function evidenceBlock(ev: GraphEvidence, notebookId: number): string {
  const rules: string[] = [
    `Bằng chứng từ đồ thị tri thức của sổ #${notebookId} đã được tra sẵn cho câu hỏi này. Trả lời dựa trên các đoạn trong <bang_chung>; không lấy từ nguồn khác thay vào.`,
    `Mỗi ý lấy từ một đoạn thì viết mã của đoạn đó NGUYÊN VĂN ngay sau ý${ev.source_map[0] ? ` (ví dụ ${ev.source_map[0].token})` : ""}. Chỉ dùng mã có trong danh sách; không tự nghĩ ra mã; không dùng mã khi không lấy ý từ đoạn nào.`,
  ];
  if (ev.mode === "empty") {
    rules.push("Sổ không có đoạn nào khớp: nói thật là sổ đang chọn chưa có thông tin này, gợi ý người dùng thêm tài liệu hoặc hỏi lại bằng từ khác. Không đoán, không dùng mã trích dẫn.");
    return `${rules.join("\n")}\n<bang_chung>{"mode":"empty"}</bang_chung>`;
  }
  if (ev.mode === "keyword_fallback" || ev.stats.bin !== "ok") rules.push("Chỉ mục vector của sổ chưa sẵn sàng nên bằng chứng lấy theo từ khóa: nếu thiếu ý, nói rõ \"sổ chưa có chỉ mục vector đầy đủ\" thay vì kết luận là không có dữ liệu.");
  // [2026-10-27 11:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.143 (owner: "câu trả lời phải thể hiện độ hiểu như MPR") — the shape of the answer, from the graph, not a list of quotes
  rules.push(
    "Cách trả lời (ngắn gọn, đúng trọng tâm): (1) một câu trả lời thẳng câu hỏi; (2) giải thích bằng các khái niệm và quan hệ trong <quan_he> — nêu tên khái niệm, khái niệm nào dẫn tới / khác / thuộc khái niệm nào; (3) khi các đoạn bổ sung hoặc khác nhau thì đối chiếu chúng; (4) nếu bằng chứng chưa đủ cho một phần thì nói rõ phần đó còn thiếu. Mỗi ý đều kèm mã đoạn.",
  );
  const passages = ev.source_map
    .map((p) => `${p.token} ${p.source_title}${p.heading_path.length ? ` › ${p.heading_path.join(" › ")}` : ""}\n${p.content}`)
    .join("\n---\n");
  const triples = ev.triples.map((t) => `- ${t.head} —${t.predicate}→ ${t.tail}`).join("\n");
  return `${rules.join("\n")}\n<bang_chung>\n${passages}\n</bang_chung>${triples ? `\n<quan_he>\n${triples}\n</quan_he>` : ""}`;
}

export type GateResult = { text: string; used: GraphPassage[]; stripped: string[] };

/**
 * The code gate after the model wrote (PC-4): any `[nb:N/pM]` that is NOT in the evidence is removed (a model cannot cite what the
 * graph did not return); the tokens that stay are the ones the answer used, in order of first appearance. Pure.
 */
export function gateCitations(text: string, ev: GraphEvidence): GateResult {
  const known = new Map(ev.source_map.map((p) => [p.token, p] as const));
  const used: GraphPassage[] = [];
  const stripped: string[] = [];
  const seen = new Set<string>();
  const cleaned = text.replace(TOKEN_RE, (m) => {
    const p = known.get(m);
    if (!p) {
      stripped.push(m);
      return "";
    }
    if (!seen.has(m)) {
      seen.add(m);
      used.push(p);
    }
    return m;
  });
  // a removed token leaves "… ." / double spaces behind
  return { text: stripped.length ? cleaned.replace(/[ \t]+([.,;:!?])/g, "$1").replace(/[ \t]{2,}/g, " ") : text, used, stripped };
}

/** `final_done.cited_passages` — the shape the TwinChat FE turns into source chips. Pure. */
export function citedPassagesOf(used: readonly GraphPassage[]): Record<string, unknown>[] {
  return used.map((p, i) => ({
    index: i + 1,
    notebook_id: p.notebook_id,
    passage_id: p.passage_id,
    source_id: p.source_id,
    source_title: p.source_title,
    source_type: "kg",
    content_snippet: p.content.slice(0, 280),
    page_no: null,
    heading_path: p.heading_path,
    related_entities: [],
  }));
}

/** The nodes the answer stands on: the entities of the tokens it used (or, when it used none, nothing — never a decorative glow). Pure. */
export function highlightOf(used: readonly GraphPassage[], ev: GraphEvidence): { entity_ids: number[]; entity_labels: string[] } {
  const ids: number[] = [];
  for (const p of used) for (const id of p.entity_ids) if (!ids.includes(id)) ids.push(id);
  const names = new Map(ev.entities.map((e) => [e.id, e.name] as const));
  return { entity_ids: ids.slice(0, 40), entity_labels: ids.map((id) => names.get(id)).filter((n): n is string => !!n).slice(0, 40) };
}

/** 2–4 follow-up questions: the site's seeds that are not the question itself (templates, no LLM). Pure. */
export function followUpsOf(ev: GraphEvidence, question: string): string[] {
  const asked = question.trim().toLowerCase();
  return ev.question_seeds.filter((q) => q.trim().toLowerCase() !== asked).slice(0, MAX_CHIPS);
}

/**
 * [2026-10-27 11:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.143 (live T143-1) — the mandatory step can time out on a cold site while the model then calls
 * notebook_graph_ask itself and gets the data. That result is captured here (once, the first evidence wins), so the gate, the source chips, the lit nodes
 * and the follow-up chips still work. Only on a focused notebook turn; any other tool is ignored.
 */
export function captureGraphEvidence(axis: TurnAxis | undefined, toolName: string, data: unknown): void {
  if (!axis || toolName !== GRAPH_ASK_TOOL || axis.graphEvidence || !axis.focusNotebookId) return;
  const ev = parseGraphEvidence(data);
  if (ev && ev.source_map.every((p) => p.notebook_id === axis.focusNotebookId)) {
    axis.graphEvidence = ev;
    log.info({ notebook: axis.focusNotebookId, passages: ev.source_map.length, mode: ev.mode }, "graph_ask: lấy bằng chứng từ lượt gọi tool của model");
  }
}

/** the tools whose only job is to fetch what the graph evidence already holds */
export const REDUNDANT_WITH_EVIDENCE = ["notebook_search", "notebook_graph_ask", "knowledge_search", "knowledge_get_passage"] as const;

/**
 * [2026-10-28 12:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.143 (live: 4 steps, 182k input tokens, slow) — once the turn carries passages from the graph, the model is not offered the
 * search tools again: each extra call was another full model round (and its answer then ignored the evidence block). No passages ⇒ the tools stay (the model may still try). Pure.
 */
export function dropRedundantTools<T extends Record<string, unknown>>(tools: T, axis: Pick<TurnAxis, "graphEvidence"> | undefined): T {
  if (!axis?.graphEvidence?.source_map.length) return tools;
  const out: Record<string, unknown> = { ...tools };
  for (const k of REDUNDANT_WITH_EVIDENCE) delete out[k];
  return out as T;
}
