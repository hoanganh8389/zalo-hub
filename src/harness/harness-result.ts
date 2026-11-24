/**
 * Bizcity Central Brain - kết quả `harness-job@1` §3.2/§3.3: tách JSON khỏi câu trả lời cuối của harness, kiểm zod theo `kind`.
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B2 — new file. Sai schema ⇒ `partial` + lý do, không gọi lại (doc 20 §3.2).

import { z } from "zod";

export const HARNESS_RESULT_CONTRACT = "harness-job@1.0.0";
export const HARNESS_KINDS = ["analysis@1", "equivalence@1", "draft@1", "table@1"] as const; // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B6 — + table@1 (bảng ⇒ CELL dựng Excel khi bàn giao, harness không tạo file — D102-4)
export type HarnessKind = (typeof HARNESS_KINDS)[number];

const evidence = z.object({ uri: z.string().max(400), quote: z.string().max(300).optional().default(""), tool: z.string().max(80).optional().default(""), at: z.string().max(40).optional().default("") });
const proposal = z.object({ kind: z.enum(["scenario", "tool_call", "message_draft"]), ref: z.string().max(120).optional().default(""), args: z.record(z.string(), z.unknown()).optional(), why: z.string().max(300).optional().default("") });
// [2026-10-11 11:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-H2 — job hj_mv41… (bản ghi thật): model làm xong 6 lời gọi tool + phân tích, nhưng `evidence.0` là chuỗi chứ không phải
// object ⇒ cả envelope "sai" ⇒ kết quả bị bỏ, chủ chỉ nhận "chưa hoàn thành". Cùng tinh thần S101-B14: một mục bằng chứng sai khuôn không được làm mất kết quả.
// Chuỗi ⇒ {uri}; url/source/ref ⇒ uri; quá dài ⇒ cắt; mục không dùng được ⇒ giữ CHỖ (uri "") để evidence_idx không lệch, bàn giao bỏ mục uri rỗng.
export const EVIDENCE_UNUSABLE = { uri: "", quote: "", tool: "", at: "" };
const lenientEvidence = z
  .preprocess((v) => {
    if (typeof v === "string") return { uri: v.slice(0, 400) };
    if (!v || typeof v !== "object" || Array.isArray(v)) return v;
    const o = { ...(v as Record<string, unknown>) };
    if (typeof o.uri !== "string") for (const k of ["url", "source", "ref", "link", "resource"]) if (typeof o[k] === "string") { o.uri = o[k]; break; }
    if (typeof o.uri === "string") o.uri = o.uri.slice(0, 400);
    for (const [k, n] of [["quote", 300], ["tool", 80], ["at", 40]] as const) {
      if (typeof o[k] === "string") o[k] = (o[k] as string).slice(0, n);
      else delete o[k];
    }
    return o;
  }, evidence)
  .catch(EVIDENCE_UNUSABLE);
/** Đề xuất sai khuôn bị BỎ (chúng chỉ là gợi ý chờ chủ duyệt), phần còn lại giữ */
const lenientProposals = z.preprocess(
  (v) => (Array.isArray(v) ? v.slice(0, 10).map((x) => proposal.safeParse(x)).filter((r) => r.success).map((r) => r.data) : v),
  z.array(proposal).max(10).catch([]),
);

const candidateSkill = z.object({ name: z.string().regex(/^[a-z0-9][a-z0-9-]{1,60}$/), description: z.string().min(10).max(200), body_md: z.string().min(20).max(8192), references: z.array(z.string().max(200)).max(10).optional() });

export const analysisResult = z.object({
  summary: z.string().min(1).max(600),
  causes: z.array(z.object({ cause: z.string().min(1).max(300), confidence: z.number().min(0).max(1), evidence_idx: z.array(z.number().int().min(0)).default([]) })).max(10),
  recommendations: z.array(z.object({ action: z.string().min(1).max(300), proposal_idx: z.number().int().min(0).optional() })).max(10).default([]),
});
export const equivalenceResult = z.object({
  query_item: z.string().min(1).max(200),
  candidates: z
    .array(z.object({ sku: z.string().max(80), name: z.string().max(200), supplier: z.string().max(120).optional(), spec_match: z.array(z.object({ spec: z.string().max(80), ours: z.string().max(120), theirs: z.string().max(120), ok: z.boolean() })).max(20).default([]), confidence: z.number().min(0).max(1), evidence_idx: z.array(z.number().int().min(0)).default([]) }))
    .max(10),
  handling: z.string().max(600).default(""),
});
/** [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B6 — bảng nghiên cứu: cột + dòng (≤ 200, trần Excel chung) + bằng chứng theo dòng */
export const tableResult = z.object({
  title: z.string().min(1).max(200),
  summary: z.string().max(600).default(""),
  columns: z.array(z.string().min(1).max(60)).min(1).max(20),
  rows: z.array(z.array(z.union([z.string().max(2000), z.number(), z.null()])).max(20)).max(200),
  row_evidence_idx: z.array(z.number().int().min(0)).default([]),
});
export const draftResult = z.object({ title: z.string().min(1).max(200), body_md: z.string().min(1).max(16000), audience: z.string().max(80).default(""), needs_confirm: z.literal(true).default(true) });

// [2026-10-11 Johnny Chu - Chu Hoàng Anh] đo thật trên VPS 2026-10-11: model (openai/gpt-5.6-luna) trả `status` bằng từ đồng nghĩa
// ("success"/"ok"/"completed"…) dù đã gọi đúng tool và có kết quả hợp lệ ⇒ Zod enum chặn, việc luôn `schema_invalid` oan. Gốc đã sửa
// (prompt nói rõ 4 chữ đúng, harness-client.ts), đây là lớp phòng vệ thêm cho model/đời OpenClaw khác lỡ không theo sát câu lệnh.
// CHỈ ánh xạ từ đồng nghĩa RÕ RÀNG - chuỗi lạ không khớp nhóm nào vẫn rớt xuống Zod enum và báo lỗi thật (không nuốt giá trị bất thường).
const STATUS_SYNONYMS: Record<string, "done" | "partial" | "failed" | "refused"> = {
  success: "done", successful: "done", ok: "done", okay: "done", complete: "done", completed: "done", finished: "done", done: "done",
  partial_success: "partial", partially_done: "partial", incomplete: "partial", in_progress: "partial", partial: "partial",
  error: "failed", errored: "failed", fail: "failed", failure: "failed", failed: "failed",
  denied: "refused", declined: "refused", rejected: "refused", out_of_scope: "refused", refused: "refused",
};

/** Thường hoá `status` model trả về (khoảng trắng, hoa/thường, gạch nối/gạch dưới) rồi tra từ đồng nghĩa; không khớp ⇒ trả nguyên để Zod tự bắt lỗi thật. */
export function normalizeHarnessStatus(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return STATUS_SYNONYMS[key] ?? raw;
}

export const harnessEnvelope = z.object({
  status: z.preprocess(normalizeHarnessStatus, z.enum(["done", "partial", "failed", "refused"]).default("done")),
  kind: z.enum(HARNESS_KINDS).optional(),
  result: z.unknown().optional(),
  evidence: z.preprocess((v) => (Array.isArray(v) ? v.slice(0, 50) : v), z.array(lenientEvidence).catch([])),
  proposal: lenientProposals,
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B14 — trường phụ sai (vd candidate_skill: {} hay usage số lẻ) ⇒ bỏ trường đó, không biến cả kết quả thành partial.
  candidate_skill: candidateSkill.nullable().optional().catch(null),
  usage: z.object({ steps: z.number().int().min(0).optional(), tool_calls: z.number().int().min(0).optional(), web_fetch: z.number().int().min(0).optional() }).partial().optional().catch(undefined),
  reason: z.string().max(300).optional(),
});
export type HarnessEnvelope = z.infer<typeof harnessEnvelope>;

/** Lấy khối JSON cuối cùng trong câu trả lời (model hay bọc ```json … ``` hoặc thêm lời dẫn). */
export function extractJson(text: string): unknown | null {
  const t = text.trim();
  const fenced = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [fenced?.[1] ?? "", t];
  for (const c of candidates) {
    const s = c.trim();
    if (!s) continue;
    try {
      return JSON.parse(s);
    } catch {
      const start = s.indexOf("{");
      const end = s.lastIndexOf("}");
      if (start >= 0 && end > start) {
        try {
          return JSON.parse(s.slice(start, end + 1));
        } catch {
          /* thử ứng viên kế */
        }
      }
    }
  }
  return null;
}

export type ParsedHarnessResult =
  | { ok: true; envelope: HarnessEnvelope; kind: HarnessKind }
  | { ok: false; status: "partial" | "failed" | "refused"; reason: string; envelope: HarnessEnvelope | null };

/** Kiểm envelope + `result` theo `kind` của việc (envelope.kind nếu có phải khớp). */
export function parseHarnessResult(text: string, expectedKind: string): ParsedHarnessResult {
  const raw = extractJson(text);
  if (!raw || typeof raw !== "object") return { ok: false, status: "failed", reason: "câu trả lời cuối không phải JSON", envelope: null };
  const env = harnessEnvelope.safeParse(raw);
  if (!env.success) return { ok: false, status: "partial", reason: `envelope sai: ${env.error.issues[0]?.path.join(".") ?? ""} ${env.error.issues[0]?.message ?? ""}`.trim(), envelope: null };
  const e = env.data;
  if (e.status === "refused" || e.status === "failed") return { ok: false, status: e.status, reason: e.reason ?? e.status, envelope: e };
  const kind = (e.kind ?? expectedKind) as HarnessKind;
  if (!HARNESS_KINDS.includes(kind)) return { ok: false, status: "partial", reason: `kind không hỗ trợ: ${kind}`, envelope: e };
  if (expectedKind && e.kind && e.kind !== expectedKind) return { ok: false, status: "partial", reason: `mong ${expectedKind}, nhận ${e.kind}`, envelope: e };
  const schema = kind === "analysis@1" ? analysisResult : kind === "equivalence@1" ? equivalenceResult : kind === "table@1" ? tableResult : draftResult;
  const r = schema.safeParse(e.result);
  if (!r.success) return { ok: false, status: "partial", reason: `result sai ${kind}: ${r.error.issues[0]?.path.join(".") ?? ""} ${r.error.issues[0]?.message ?? ""}`.trim(), envelope: e };
  // bằng chứng: index phải trỏ vào evidence có thật
  const n = e.evidence.length;
  const idx = kind === "analysis@1" ? (r.data as z.infer<typeof analysisResult>).causes.flatMap((c) => c.evidence_idx) : kind === "equivalence@1" ? (r.data as z.infer<typeof equivalenceResult>).candidates.flatMap((c) => c.evidence_idx) : kind === "table@1" ? (r.data as z.infer<typeof tableResult>).row_evidence_idx : [];
  if (idx.some((i) => i >= n)) return { ok: false, status: "partial", reason: "evidence_idx trỏ ra ngoài evidence[]", envelope: e };
  // S99-H2 — có mục bằng chứng không dùng được ⇒ việc vẫn giao kết quả nhưng ghi `partial` (bàn giao nói "chưa kiểm chứng đầy đủ")
  const unusable = e.evidence.filter((x) => !x.uri).length;
  const status = unusable > 0 && e.status === "done" ? ("partial" as const) : e.status;
  return { ok: true, envelope: { ...e, status, ...(unusable > 0 ? { reason: `${unusable} mục bằng chứng không dùng được` } : {}), kind, result: r.data }, kind };
}
