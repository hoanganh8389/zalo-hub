// @axis twin-agent-axis@1 surface zalo_personal
/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-22 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W2 S128-B9 (R-AGENTIC-CELL AC-17, D128-4, doc 30 §2, doc 20 §7) — new file.
//
// worker-registry@1 — the FIXED roles a background step may play (≤ 8, code, not a table). A worker = one role + one task contract (agent-task@1) +
// one tool slice + one output schema; no memory of its own, never calls another worker. It exists only with ≥ 1 REAL benefit (expertise · context ·
// parallel · verify). ONE tool registry: a worker only references a slice of it (`tools_from`), it never lists tools of its own. `executor` is the
// direct road (one tool call, no background job — D128-2), kept here so a plan can name it, but it has no benefit and is not a worker.

import type { StepRole } from "./quest-chain.js";
import { GATE_LAYERS, type GateLayer } from "./gate/gate-codes.js";
import { OUTPUT_SCHEMAS } from "./gate/output-schemas.js";

export const WORKER_REGISTRY_CONTRACT = "worker-registry@1.1.0"; // 1.1: + model_tier (doc 65 G-5)
export const WORKER_BENEFITS = ["expertise", "context", "parallel", "verify"] as const;
export type WorkerBenefit = (typeof WORKER_BENEFITS)[number];
export const WORKER_IDS = ["executor", "extractor", "ledger-writer", "researcher", "writer", "publisher", "notifier", "evaluator"] as const;
export type WorkerId = (typeof WORKER_IDS)[number];

export type WorkerDef = {
  id: WorkerId;
  benefit: readonly WorkerBenefit[];
  goal: string;
  /** the step-input tags this worker reads (the Bridge maps fields into them) */
  input_tags: readonly string[];
  output_schemas: readonly string[];
  /** "executor" = the step's executor + R0 tools of its group (stepTools); a list = only those registry tools */
  tools_from: "executor" | readonly string[];
  bounds: readonly string[];
  gates: readonly GateLayer[];
  /** [2026-10-22 04:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 doc 65 G-5 (AC-18): the model purpose of the role — fast (cheap, for write / extract / notify) · step (the normal step turn) · plan */
  model_tier: ModelTier;
};
export const MODEL_TIERS = ["fast", "step", "plan"] as const;
export type ModelTier = (typeof MODEL_TIERS)[number];

export const WORKERS: readonly WorkerDef[] = [
  { id: "executor", benefit: [], goal: "gọi đúng một tool (đường trực tiếp, không việc nền)", input_tags: ["yeu_cau_chu"], output_schemas: [], tools_from: "executor", bounds: ["một lời gọi tool"], gates: ["G2", "G5"], model_tier: "fast" },
  { id: "extractor", benefit: ["verify", "context"], goal: "chữ / thư / ảnh ⇒ bản ghi có cấu trúc", input_tags: ["yeu_cau_chu", "ket_qua_buoc", "tai_lieu"], output_schemas: ["order.extract.v1", "cashbook.row.v1"], tools_from: "executor", bounds: ["không ghi gì", "không suy đoán giá trị thiếu ⇒ missing[]"], gates: ["G1", "G3"], model_tier: "fast" },
  { id: "ledger-writer", benefit: ["verify"], goal: "ghi đúng một dòng sổ của tenant", input_tags: ["yeu_cau_chu", "ket_qua_buoc", "gia_dinh"], output_schemas: ["ledger.write.v1"], tools_from: "executor", bounds: ["một dòng / khoá job:step", "không sửa dòng cũ", "không tạo tệp thay dòng sổ"], gates: ["G2", "G3", "G4"], model_tier: "fast" },
  { id: "researcher", benefit: ["expertise", "parallel"], goal: "nguồn thật có DOI / URL", input_tags: ["nhiem_vu", "yeu_cau_chu", "luat_skill"], output_schemas: ["research.sources.v1"], tools_from: "executor", bounds: ["chỉ nguồn tìm được bằng công cụ", "đủ số nguồn theo skill"], gates: ["G1", "G3"], model_tier: "step" },
  { id: "writer", benefit: ["expertise", "verify"], goal: "tệp / văn bản có phiên bản viết từ dữ liệu trong thẻ", input_tags: ["ket_qua_buoc", "gia_dinh", "ghi_chu_chu", "tieu_chi_dat"], output_schemas: ["document.file.v1", "compose.text.v1"], tools_from: "executor", bounds: ["chỉ dữ liệu trong thẻ", "sửa thì giữ cùng họ tệp"], gates: ["G1", "G3"], model_tier: "step" },
  { id: "publisher", benefit: ["verify"], goal: "bài đăng / ảnh — nháp chờ chủ duyệt", input_tags: ["ket_qua_buoc", "ghi_chu_chu"], output_schemas: ["post.v1", "media.file.v1"], tools_from: "executor", bounds: ["chỉ tạo nháp", "chủ duyệt mới đăng"], gates: ["G2", "G5"], model_tier: "step" },
  { id: "notifier", benefit: ["verify"], goal: "gửi tin ra ngoài sau khi bước ghi đã đạt", input_tags: ["ket_qua_buoc"], output_schemas: ["delivery.receipt.v1"], tools_from: "executor", bounds: ["người nhận do chủ chỉ định", "chỉ sau bước ghi ACCEPTED"], gates: ["G2", "G5"], model_tier: "fast" },
  { id: "evaluator", benefit: ["verify"], goal: "soát theo rubric cố định", input_tags: ["tieu_chi_dat"], output_schemas: [], tools_from: [], bounds: ["chỉ chấm id rubric", "không hỏi điều thuộc G3 / G4"], gates: [], model_tier: "fast" },
];

const BY_ID = new Map(WORKERS.map((w) => [w.id, w] as const));
export const workerById = (id: string): WorkerDef | undefined => BY_ID.get(id as WorkerId);

/** W2: the worker of a plan@1 step, from its role (plan@2 names it) — QUEST_ROLE map of doc 30 §2 */
export function workerOfRole(role: StepRole): WorkerId {
  return ({ research: "researcher", document: "writer", ledger: "ledger-writer", media: "publisher", post: "publisher", compose: "writer", other: "executor" } as Record<StepRole, WorkerId>)[role];
}

/** the registry breaks its own law — [] = good: ≤ 8 roles, unique ids, a worker (not executor) has ≥ 1 benefit, its schemas exist, its gates are layers */
export function workerRegistryProblems(list: readonly WorkerDef[] = WORKERS): string[] {
  const out: string[] = [];
  if (list.length > 8) out.push("too_many_roles");
  if (new Set(list.map((w) => w.id)).size !== list.length) out.push("duplicate_id");
  for (const w of list) {
    if (w.id !== "executor" && w.benefit.length === 0) out.push(`${w.id}:no_benefit`);
    for (const s of w.output_schemas) if (!OUTPUT_SCHEMAS[s]) out.push(`${w.id}:unknown_schema:${s}`);
    for (const g of w.gates) if (!GATE_LAYERS.includes(g)) out.push(`${w.id}:unknown_gate:${g}`);
  }
  return out;
}

/** G-5 (AC-18): the model purpose a step turn asks for — the owner's per-number override wins, then the registry tier. "step" = the normal step purpose (unchanged behaviour) */
export function purposeOfWorker(id: string, byWorker: Readonly<Record<string, string>> = {}): ModelTier {
  const o = byWorker[id];
  if (o && (MODEL_TIERS as readonly string[]).includes(o)) return o as ModelTier;
  return workerById(id)?.model_tier ?? "step";
}

/** the table the planner reads (one line per worker, no tools — the code gives the slice) */
export function workerTableLines(): string[] {
  return WORKERS.filter((w) => w.id !== "evaluator").map((w) => `- ${w.id}: ${w.goal}${w.output_schemas.length ? ` ⇒ ${w.output_schemas.join(" | ")}` : ""}`);
}
