/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// @mcp bizcity-mcp-standard@1 harness-proxy
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B1/B9 — proxy MCP `/harness/mcp` cho harness (doc 60 §5, doc 70 §1–§3, §5):
// một cửa, cell thấy hết. JSON-RPC 2.0 không phiên (initialize/ping/tools/list/tools/call). Ai gọi: Bearer HARNESS_MCP_TOKEN (khác CELL_SECRET —
// harness không bao giờ cầm bí mật của cell). Lát cắt = việc đang chạy (giai đoạn 1 đồng thời = 1). Thử khô ⇒ trả fixture của ca, không chạm site.
// Chạy thật ⇒ relay Hub với principal của lượt gốc, `X-BizCity-Turn-Id = job_id` (site không thấy harness, R-AFW-1). Giai đoạn 1 từ chối mọi tool ghi.
// Mỗi lần gọi: ghi `harness_events` TRƯỚC relay (L1), đếm trần `max_tool_calls` (cap_hit ⇒ cắt việc), lỗi lặp (E3: lần 2 lỗi không-thử-lại ⇒ budget_exhausted).
import { timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import type { Context } from "hono";
import { env } from "../../config/env.js";
import { getHarnessJob, type HarnessJob } from "../../harness/harness-job-store.js";
import { activeHarnessJobIds, getHarnessJobInput, type HarnessJobInput } from "../../harness/harness-runner.js";
import { callHarnessTool, harnessErr, harnessToolSlice, type HarnessErr } from "../../harness/harness-tool-slice.js";
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B13 — giữ đường import cũ cho test/người gọi
export { harnessErr, harnessToolSlice, mapHubError, scrubMessage, type HarnessErr } from "../../harness/harness-tool-slice.js";

type Rpc = { jsonrpc?: string; id?: number | string | null; method?: string; params?: Record<string, unknown> };
function rpcError(c: Context, id: Rpc["id"], e: HarnessErr, status = 200) {
  return c.json({ jsonrpc: "2.0", id: id ?? null, error: { code: -32000, message: e.message, data: e } }, status as 200);
}
function rpcOk(c: Context, id: Rpc["id"], result: unknown) {
  return c.json({ jsonrpc: "2.0", id: id ?? null, result });
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Việc đang chạy có đầu vào (giai đoạn 1: tối đa một). */
/**
 * [2026-10-11 07:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101 reflect — việc ĐANG CHẠY duy nhất (proxy không biết lời gọi MCP thuộc việc nào: OpenClaw
 * chỉ gửi token chung). Trước đây nhận cả `queued`: với hàng chờ công bằng (S101-B17) việc CHỜ của tenant A có thể đứng trước việc CHẠY của tenant B
 * trong sổ RAM ⇒ lời gọi tool của B bị gán principal của A = rò dữ liệu chéo tenant. Giờ: chỉ `running`; có > 1 việc chạy ⇒ `ambiguous` (đóng an toàn).
 */
async function activeJob(): Promise<{ job: HarnessJob; input: HarnessJobInput } | "ambiguous" | null> {
  const runningJobs: { job: HarnessJob; input: HarnessJobInput }[] = [];
  for (const id of activeHarnessJobIds()) {
    const e = getHarnessJobInput(id);
    if (!e) continue;
    const fresh = await getHarnessJob(id);
    if (fresh && fresh.status === "running" && !fresh.stopRequested) runningJobs.push({ job: fresh, input: e.input });
  }
  if (runningJobs.length > 1) return "ambiguous";
  return runningJobs[0] ?? null;
}

export function makeHarnessMcpRoutes(deps: { fetch?: typeof fetch; token?: () => string } = {}) {
  const tokenOf = deps.token ?? (() => env.HARNESS_MCP_TOKEN);
  return new Hono().post("/mcp", async (c) => {
    const token = tokenOf().trim();
    const header = c.req.header("authorization") ?? "";
    const given = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!token || !given || !safeEqual(given, token)) return c.json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "unauthorized", data: harnessErr("permission_denied", "Thiếu hoặc sai token proxy.", "Cấu hình HARNESS_MCP_TOKEN ở cell và openclaw.json.") } }, 401);
    const rpc = (await c.req.json().catch(() => null)) as Rpc | null;
    if (!rpc || rpc.jsonrpc !== "2.0" || typeof rpc.method !== "string") return c.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "invalid request" } }, 400);
    const id = rpc.id ?? null;

    if (rpc.method === "initialize") return rpcOk(c, id, { protocolVersion: "2025-06-18", capabilities: { tools: { listChanged: false } }, serverInfo: { name: "twin-harness-proxy", version: "1.0.0" } });
    if (rpc.method === "ping") return rpcOk(c, id, {});
    if (rpc.method === "notifications/initialized") return c.body(null, 202);

    const active = await activeJob();
    if (active === "ambiguous") return rpcError(c, id, harnessErr("job_not_active", "Có nhiều việc nghiên cứu sâu chạy cùng lúc - proxy không xác định được việc của phiên này.", "Đặt HARNESS_CONCURRENCY = 1 khi dùng người thi hành openclaw."));
    if (!active) return rpcError(c, id, harnessErr("job_not_active", "Không có việc nghiên cứu sâu nào đang chạy.", "Kết thúc phiên; chờ cell giao việc mới."));
    const { job, input } = active;

    if (rpc.method === "tools/list") {
      const tools = await harnessToolSlice(job, input, deps);
      return rpcOk(c, id, { tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: true } })) });
    }

    if (rpc.method !== "tools/call") return c.json({ jsonrpc: "2.0", id, error: { code: -32601, message: "method not found" } }, 404);
    const name = String(rpc.params?.name ?? "");
    const args = (rpc.params?.arguments && typeof rpc.params.arguments === "object" ? rpc.params.arguments : {}) as Record<string, unknown>;
    if (!name) return rpcError(c, id, harnessErr("invalid_param", "Thiếu tên tool.", "Gửi params.name."));

    // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B13 — một mã với runner native (harness-tool-slice.ts); proxy chỉ đổi sang JSON-RPC
    const r = await callHarnessTool(job, input, name, args, deps);
    return r.ok ? rpcOk(c, id, r.result) : rpcError(c, id, r.err);
  });
}

export const harnessMcpRoutes = makeHarnessMcpRoutes();
