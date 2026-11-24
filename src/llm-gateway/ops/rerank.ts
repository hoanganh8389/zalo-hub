/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 06:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B50 — `POST /wp/llm/v1/rerank`: rerank bằng LLM rẻ (cùng hành vi + hình dạng với Hub `/llm/router/v1/rerank`)
//
// Cell chưa có rerank nào ⇒ làm qua lớp provider của cell: model của mục đích `rerank` (không có ⇒ model của `chat`), chấm 0..10 từng ứng viên
// bằng JSON mode, nhiệt độ 0, max 800 token. Một hàng sổ `llm` mỗi lần gọi nhà cung cấp. Không có cache ở cell (Hub giữ cache 5 phút của nó).
import { chatAttempts, asObject, chatOpReady, clampInt, invalid, messageText, resolveTarget, runOp, str, usageOf, xOf, type ChatOpSpec, type OpCtx } from "./shared.js";
import type { CallCtx, JsonResult } from "../gateway.js";

export const RERANK_MAX_CANDIDATES = 50;
export const RERANK_MAX_TEXT_CHARS = 1500;
export const RERANK_MAX_TOKENS = 800;
export const RERANK_SPEC: ChatOpSpec = { purposes: ["rerank"], needsOwnModel: false, sidecar: false };

export type RerankInput = { query: string; candidates: { id: string; text: string }[]; topK: number; model: string };

/** Cùng chuẩn hóa với Hub: ứng viên là {id,text} hoặc chuỗi; cắt 1500 ký tự; bỏ rỗng; tối đa 50 */
export function validateRerank(body: unknown): RerankInput {
  const b = asObject(body);
  const query = str(b.query, 4000);
  if (!query) throw invalid("Thiếu query", "missing_query");
  const list = Array.isArray(b.candidates) ? b.candidates.slice(0, RERANK_MAX_CANDIDATES) : [];
  if (b.candidates !== undefined && !Array.isArray(b.candidates)) throw invalid("candidates phải là mảng");
  const candidates: { id: string; text: string }[] = [];
  list.forEach((c, i) => {
    const o = c && typeof c === "object" ? (c as Record<string, unknown>) : null;
    const id = o ? String(o.id ?? i) : String(i);
    const text = (o ? (typeof o.text === "string" ? o.text : "") : typeof c === "string" ? c : "").slice(0, RERANK_MAX_TEXT_CHARS);
    if (text) candidates.push({ id, text });
  });
  return { query, candidates, topK: clampInt(b.top_k, 5, 1, RERANK_MAX_CANDIDATES), model: str(b.model, 191) };
}

export function rerankMessages(query: string, candidates: { id: string; text: string }[]): { role: string; content: string }[] {
  const listing = candidates.map((c) => `#${c.id}: ${c.text.replace(/\n/g, " ")}`).join("\n");
  return [
    {
      role: "system",
      content:
        'You are a relevance scorer. For each candidate document, output an integer score 0..10 measuring how well it answers the query. Respond ONLY with valid JSON of shape: {"scores":[{"id":"<id>","score":<int>}, ...]}. Do not include any other text.',
    },
    { role: "user", content: `QUERY:\n${query}\n\nCANDIDATES:\n${listing}\n\nReturn JSON now.` },
  ];
}

/** Điểm từ JSON của model; thiếu id ⇒ điểm giả giảm dần theo thứ tự gốc (như Hub) để vẫn có thứ hạng dùng được */
export function parseScores(content: string, candidates: { id: string }[]): { id: string; score: number }[] {
  const byId = new Map<string, number>();
  const fenced = /```(?:json)?\s*([\s\S]+?)\s*```/i.exec(content);
  try {
    const decoded = JSON.parse(fenced ? fenced[1]! : content) as { scores?: unknown };
    if (Array.isArray(decoded.scores)) {
      for (const s of decoded.scores) {
        if (!s || typeof s !== "object") continue;
        const id = String((s as { id?: unknown }).id ?? "");
        const score = Number((s as { score?: unknown }).score ?? 0);
        if (id) byId.set(id, Math.max(0, Math.min(10, Number.isFinite(score) ? score : 0)));
      }
    }
  } catch {
    /* không phải JSON ⇒ điểm giả */
  }
  const n = candidates.length;
  return candidates.map((c, i) => ({ id: c.id, score: byId.get(c.id) ?? Math.max(0, 10 - (i / Math.max(1, n)) * 10) }));
}

export const rerankReady = (): boolean => chatOpReady(RERANK_SPEC);

export async function runRerank(input: RerankInput, ctx: CallCtx): Promise<JsonResult> {
  return runOp("rerank", ctx, async (oc: OpCtx) => {
    if (input.candidates.length === 0) return { success: true, results: [], model: input.model, cached: false }; // không gọi nhà cung cấp, không sổ
    const target = resolveTarget(RERANK_SPEC, ctx.keyId, input.model, ctx.strict, "rerank");
    const out = await chatAttempts(
      oc,
      target,
      () => ({ messages: rerankMessages(input.query, input.candidates), temperature: 0, response_format: { type: "json_object" } }),
      RERANK_MAX_TOKENS,
    );
    const ranked = parseScores(messageText(out.json), input.candidates).sort((a, b) => b.score - a.score).slice(0, input.topK).map((r, i) => ({ ...r, rank: i + 1 }));
    return {
      success: true,
      results: ranked,
      model: out.served,
      usage: usageOf(out.json),
      latency_ms: out.latencyMs,
      cached: false,
      x_bizcity: xOf(oc, out.ledgered, out.served),
    };
  });
}
