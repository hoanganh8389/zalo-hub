/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-24 01:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W5 (owner 01:4x: "tạo ra kịch bản DAG thế nào và có nút mở giả lập Quest Map chạy thử để trace chính xác từng step;
// danh sách subagent, single tool là gì, chấm điểm, có ổn không") — new file.
//
// A DRY RUN of a recipe (built-in skill, a tenant skill, or the steps the code intent found): no tool is called, no model, no token. For each step, the same code the
// background job uses tells what WOULD happen: the road (⚡ one tool call · a worker · draft → owner approval), the worker robot, the tool slice the step may use,
// the gate layers that check it, the evidence it must leave, whether the reviewer reads it, and a rough count of model calls. Then a score card: how many steps are
// tools vs workers, approvals, steps this number cannot run now (and why), model calls now vs "everything to a worker" (before PHASE-0.130), and a verdict.
import type { Executor } from "../executors/executor-registry.js";
import { acceptanceOf, questCatalog, stepTools } from "../jobs/quest-catalog.js";
import { roleOf } from "../jobs/quest-chain.js";
import { COMPOSE_EXECUTOR, stepNeedsReview, type PlanStep } from "../jobs/quest-contracts.js";
import { workerById, workerOfRole } from "../jobs/worker-registry.js";
import { modeHintOf } from "./ops-registry.js";
import type { RowStateOf } from "./registry-state.js";

export type SimStepIn = { executor: string; tool: string; label: string };
export type SimStep = {
  n: number;
  label: string;
  executor: string;
  tool: string;
  road: "direct" | "agent" | "approval" | "compose";
  worker: string;
  tools: string[];
  gates: string[];
  acceptance: string[];
  review: boolean;
  model_calls: number;
  depends_on: number[];
  state: RowStateOf["state"];
  reason: string | null;
  fix: string | null;
  trace: string[];
};
export type SimScore = { steps: number; direct: number; agent: number; compose: number; approvals: number; blocked: number; model_calls: number; model_calls_all_agent: number; verdict: "ok" | "needs_connect" | "blocked" | "empty"; notes: string[] };
export type Simulation = { contract: "try-simulate@1.0.0"; source: string; steps: SimStep[]; score: SimScore };

/** a worker step: ~3 model calls of its ReAct loop (bounded by max_steps 6) + 1 reviewer read when the product is reviewed */
const AGENT_CALLS = 3;

export function simulateRecipe(source: string, input: readonly SimStepIn[], executors: readonly Executor[], stateOf?: (executorId: string) => RowStateOf | undefined): Simulation {
  const catalog = questCatalog(executors, new Set(executors.flatMap((e) => e.cell_tools)));
  const steps: SimStep[] = input.slice(0, 8).map((x, i) => {
    const n = i + 1;
    const depends_on = n > 1 ? [n - 1] : [];
    if (x.executor === COMPOSE_EXECUTOR) {
      return { n, label: x.label, executor: x.executor, tool: "", road: "compose", worker: "writer", tools: [], gates: ["G1", "G3"], acceptance: ["review_pass"], review: true, model_calls: 2, depends_on, state: "available", reason: null, fix: null, trace: [`Bước ${n}: model viết nội dung từ kết quả bước trước (không công cụ)`, "Cổng G1 (đúng khuôn) · G3 (có dữ liệu thật trong thẻ)", "Người soát đọc theo rubric cố định"] };
    }
    const e = executors.find((y) => y.id === x.executor);
    const st = e && stateOf ? (stateOf(e.id) ?? { state: "available" as const, reason: null, fix: null }) : { state: "available" as const, reason: null, fix: null };
    const c = catalog.find((y) => y.id === x.executor);
    const group = e?.group ?? "other";
    const product = c?.product;
    const risk = e?.risk ?? "R1";
    const road: SimStep["road"] = risk === "R2" || risk === "R3" ? "approval" : e && modeHintOf(e) === "direct" ? "direct" : "agent";
    const agentStep = road === "agent";
    const ps = { agent: { group, executor: x.executor, purpose: "step" as const, max_steps: agentStep ? 6 : 1, timeout_s: 240 }, ...(product ? { product } : {}) } as Pick<PlanStep, "agent" | "product">;
    const worker = agentStep ? workerOfRole(roleOf(ps)) : road === "approval" ? workerOfRole(roleOf(ps)) : "executor";
    const review = stepNeedsReview({ product, risk, mode: agentStep ? "agent" : "direct" });
    const gates = agentStep ? [...(workerById(worker)?.gates ?? ["G1", "G3"])] : road === "approval" ? ["G1", "G2", "G5"] : ["G1", "G2"];
    const acceptance = acceptanceOf({ risk, group, product, review });
    const tools = agentStep ? stepTools({ agent: ps.agent }, catalog) : [x.tool].filter(Boolean);
    const calls = agentStep ? AGENT_CALLS + (review ? 1 : 0) : road === "approval" ? 1 : 0;
    const trace = [
      `Bước ${n}: ${x.label}`,
      road === "direct"
        ? `⚡ Mã gọi thẳng ${x.tool} một lần (tham số lấy từ yêu cầu / bước trước) — không model, không người soát`
        : road === "approval"
          ? `Tạo NHÁP bằng ${x.tool}, chờ chủ duyệt rồi mới gửi / đăng (cổng G5)`
          : `Giao vai ${worker}: ReAct ≤ 6 vòng, chỉ dùng ${tools.length} công cụ được cấp`,
      `Cổng kiểm: ${gates.join(" · ")}`,
      `Bằng chứng nghiệm thu: ${acceptance.join(", ")}${review ? " · người soát đọc theo rubric" : ""}`,
      ...(st.state !== "available" ? [`⛔ Số này chưa chạy được bước này: ${st.reason ?? st.state}`] : []),
    ];
    return { n, label: x.label, executor: x.executor, tool: x.tool, road, worker, tools: tools.slice(0, 12), gates, acceptance, review, model_calls: calls, depends_on, state: st.state, reason: st.reason, fix: st.fix, trace };
  });
  const blocked = steps.filter((s) => s.state !== "available");
  const allAgentCalls = steps.length * (AGENT_CALLS + 1) + 1; // before PHASE-0.130: every step a worker turn + its review, + the planner call
  const nowCalls = steps.reduce((a, s) => a + s.model_calls, 0) + 1;
  const notes: string[] = [];
  if (steps.some((s) => s.road === "direct")) notes.push(`${steps.filter((s) => s.road === "direct").length} bước gọi thẳng công cụ — không tốn lượt model`);
  if (steps.some((s) => s.road === "approval")) notes.push("có bước gửi / đăng ra ngoài — chủ duyệt nháp trước");
  for (const b of blocked) notes.push(`bước ${b.n} chưa chạy được: ${b.reason ?? b.state}`);
  const verdict: SimScore["verdict"] = steps.length === 0 ? "empty" : blocked.some((b) => b.state === "not_connected") ? "needs_connect" : blocked.length ? "blocked" : "ok";
  return {
    contract: "try-simulate@1.0.0",
    source,
    steps,
    score: { steps: steps.length, direct: steps.filter((s) => s.road === "direct").length, agent: steps.filter((s) => s.road === "agent").length, compose: steps.filter((s) => s.road === "compose").length, approvals: steps.filter((s) => s.road === "approval").length, blocked: blocked.length, model_calls: nowCalls, model_calls_all_agent: allAgentCalls, verdict, notes },
  };
}
