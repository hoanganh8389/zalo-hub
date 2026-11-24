// @mcp bizcity-mcp-standard@1 cell-client
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { computeChecksums, diffChecksums, listFixtureFiles, mcpDir, MCP_MANIFEST_CONTRACT, readChecksumManifest } from "../../contracts/checksum.js";
import { postHubMcp, type JsonRpcRequest } from "../brain-core/mcp/hub-mcp-client.js";
import { parseToolsList } from "../brain-core/mcp/site-tools.js";
import { interpretMcpResult, lateWriteText, needsConfirmationText, pendingWriteText, WRITE_IN_PROGRESS_CODE } from "../agent/tools/mcp-result.js";
import { CANONICAL_MCP_TOOLS } from "../agent/tools/owner-tools/mcp-first.js";

/**
 * PHASE-0.88 BC (§mcp) - fixtures of the one MCP standard shared with the Hub/site tests: manifest matches, and the
 * shapes the CELL depends on keep their fields (descriptor `_meta.bizcity`, `structuredContent.data.as_of`, the confirm
 * flow, the refusal codes, the cell → Hub request). Pure apart from a fake fetch.
 */

type Json = Record<string, unknown>;
const load = (name: string): Json => JSON.parse(fs.readFileSync(path.join(mcpDir(), `${name}.json`), "utf8")) as Json;
const at = (obj: unknown, dotted: string): unknown =>
  dotted.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Json)[k] : undefined), obj);

const EXPECTED = [
  "bridge.denied", "bridge.tools_call.sales_summary", "bridge.tools_list.owner", "capabilities.manifest", "confirm.flow", "inventory.reserve", "resources", "write.idempotency",
];

/** fetch that answers once with `status` + `body` and remembers the request */
function fakeFetch(status: number, body: unknown) {
  const seen: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { f, seen };
}

const opts = { keyId: 7, accountId: "100001", principalHash: "aa11".repeat(16), turnId: "zh-7-100001-t9f3a2", timeoutMs: 5000 };

describe("mcp fixtures (PHASE-0.88 §mcp)", () => {
  it("đủ 8 file, mỗi file có contract/name/notes, checksum khớp CHECKSUMS.json", () => {
    const files = listFixtureFiles(mcpDir()).map((f) => f.replace(/\.json$/, ""));
    assert.deepEqual([...files].sort(), [...EXPECTED].sort());
    for (const f of files) {
      const j = load(f);
      assert.equal(j.name, f, `${f}: name`);
      assert.match(String(j.contract), /^(bizcity-mcp-bridge@1\.0\.0|bizcity-mcp-tool@1\.0\.0|bizcity-resource-uri@1\.0\.0|bizcity-mcp-capabilities@1\.0\.0)$/, `${f}: contract`);
      assert.ok(String(j.notes ?? "").length > 40, `${f}: notes`);
    }
    const manifest = readChecksumManifest(mcpDir());
    assert.equal(manifest?.contract, MCP_MANIFEST_CONTRACT);
    assert.deepEqual(diffChecksums(computeChecksums(mcpDir()), manifest), [], "mcp lệch CHECKSUMS.json - chạy corepack pnpm contracts:checksum");
  });

  it("tools_list.owner: mọi descriptor đủ trường expect, cell đọc ra mode/scopes/confirm/llm_alias; alias sales.summary = biz_sales", () => {
    const f = load("bridge.tools_list.owner");
    const raw = at(f, "response.body.result.tools") as Json[];
    const every = at(f, "expect.every_tool_has") as string[];
    for (const t of raw) for (const k of every) assert.ok(at(t, k) !== undefined, `${String(t.name)}: thiếu ${k}`);
    const tools = parseToolsList(at(f, "response.body.result") as Json);
    assert.deepEqual(tools.map((t) => t.name), ["sales.summary", "crm.customer.update", "order.create"]);
    const principalModes = at(f, "principal.modes") as string[];
    for (const t of tools) assert.ok(principalModes.includes(t.bizcity.mode), `${t.name}: mode ngoài mode của principal`);
    assert.equal(tools[0]!.bizcity.llmAlias, "biz_sales");
    assert.equal(CANONICAL_MCP_TOOLS.biz_sales, tools[0]!.name);
    assert.equal(tools[0]!.readOnly, true);
    assert.equal(tools[2]!.bizcity.confirm, "always");
    assert.equal(tools[2]!.readOnly, false);
  });

  it("cell_request: client gửi đúng path ?key_id&account_id, Bearer + 3 header uỷ quyền, thân JSON-RPC nguyên vẹn", async () => {
    const f = load("bridge.tools_list.owner");
    const { f: fetch, seen } = fakeFetch(200, at(f, "response.body"));
    const body = at(f, "cell_request.body") as JsonRpcRequest;
    const r = await postHubMcp(body, opts, { fetch });
    assert.equal(r.ok, true);
    const want = String(at(f, "cell_request.path")).replace("/wp-json/bizcity/v1", "");
    assert.ok(seen[0]!.url.endsWith(want), seen[0]!.url);
    const h = seen[0]!.init.headers as Record<string, string>;
    for (const k of Object.keys(at(f, "cell_request.headers") as Json)) assert.ok(k.toLowerCase() in h, `thiếu header ${k}`);
    assert.equal(h["x-bizcity-principal"], at(f, "cell_request.headers.X-BizCity-Principal"));
    assert.equal(h["x-bizcity-turn-id"], at(f, "cell_request.headers.X-BizCity-Turn-Id"));
    assert.equal(h["x-bizcity-timeout-ms"], "5000");
    assert.deepEqual(JSON.parse(String(seen[0]!.init.body)), body);
  });

  it("tools_call.sales_summary: structuredContent.data.as_of có mặt, cell đọc ra ok; mcp_calls của trace đúng 4 khoá", () => {
    const f = load("bridge.tools_call.sales_summary");
    const result = at(f, "response.body.result") as Json;
    assert.ok(typeof at(result, "structuredContent.data.as_of") === "string");
    const o = interpretMcpResult({ ok: true, result });
    assert.equal(o.kind, "ok");
    assert.equal(o.kind === "ok" && o.data.as_of, "2026-10-01T10:15:00Z");
    for (const p of ["trace_ok.mcp_calls", "fallback.trace.mcp_calls"]) {
      const rows = at(f, p) as Json[];
      assert.deepEqual(Object.keys(rows[0]!).sort(), ["degraded", "ms", "ok", "tool"], p);
      assert.equal(rows[0]!.tool, "sales.summary");
    }
    assert.equal(at(f, "fallback.cell_reads_pack"), "sales");
    assert.equal(at(f, "fallback.tool_result_flags.degraded"), true);
  });

  it("confirm.flow: xem trước có status/preview.summary/confirm_token/expires_at, câu cho model chứa đủ + dặn hỏi trước; commit = done", () => {
    const f = load("confirm.flow");
    const data = at(f, "preview_call.result.structuredContent.data") as Json;
    for (const k of ["as_of", "status", "preview.summary", "confirm_token", "expires_at"]) assert.ok(at(data, k) !== undefined, `preview thiếu ${k}`);
    assert.equal(data.status, "needs_confirmation");
    const text = needsConfirmationText("order_create", data);
    assert.ok(text.includes(String(at(data, "preview.summary"))));
    assert.ok(text.includes("mcp_confirm_EXAMPLE") && text.includes("2026-10-01T10:35:00Z"));
    assert.match(text, /CHỈ khi người dùng đồng ý/);
    assert.equal(at(f, "commit_call.result.structuredContent.data.status"), "done");
    assert.equal(at(f, "commit_call.params.arguments.confirm_token"), "mcp_confirm_EXAMPLE");
    const codes = (f.refusals as Json[]).map((r) => r.code);
    assert.deepEqual([...new Set(codes)].sort(), ["MCP_CONFIRM_ARGS_CHANGED", "MCP_CONFIRM_INVALID"]);
  });

  it("bridge.denied: mã từ chối ổn định; Hub 4xx/5xx ⇒ kind hub/timeout, site 401 ⇒ kind site + mcp_code, lỗi tool ⇒ tool_error", async () => {
    const f = load("bridge.denied");
    const cases = f.cases as Json[];
    assert.deepEqual(
      cases.map((c) => String(at(c, "body.code") ?? at(c, "jsonrpc_error.data.mcp_code") ?? at(c, "result.structuredContent.code"))).sort(),
      [
        "MCP_AUTH_INVALID", "MCP_DELEGATION_PRINCIPAL_UNBOUND", "MCP_MODE_NOT_ALLOWED", "MCP_SCOPE_DENIED", "MCP_SCOPE_DENIED",
        "body_too_large", "callback_unreachable", "invalid_principal", "rate_limited", "site_mcp_unsupported", "site_timeout",
      ].sort(),
    );
    const body = { jsonrpc: "2.0" as const, id: 1, method: "tools/list" };
    for (const c of cases) {
      if (c.layer === "hub") {
        const r = await postHubMcp(body, opts, { fetch: fakeFetch(Number(c.status), c.body).f });
        assert.equal(r.ok, false);
        if (!r.ok) {
          assert.equal(r.kind, c.status === 504 ? "timeout" : "hub", String(c.id));
          assert.equal(r.code, at(c, "body.code"));
        }
      } else if (c.layer === "site") {
        const r = await postHubMcp(body, opts, { fetch: fakeFetch(Number(c.status), { jsonrpc: "2.0", id: 1, error: { ...(c.jsonrpc_error as Json), message: "denied" } }).f });
        assert.ok(!r.ok && r.kind === "site" && r.code === at(c, "jsonrpc_error.data.mcp_code"), String(c.id));
      } else {
        const o = interpretMcpResult({ ok: true, result: c.result as Json });
        assert.ok(o.kind === "tool_error" && o.code === at(c, "result.structuredContent.code"), String(c.id));
      }
    }
  });

  it("inventory.reserve + resources: hình dạng đợt 3/5 giữ nguyên (cell chỉ chuyển tiếp)", () => {
    const inv = load("inventory.reserve");
    for (const k of ["reserve.data.as_of", "release.data.as_of", "check.data.as_of", "check.data.items"]) assert.ok(at(inv, k) !== undefined, k);
    const res = load("resources");
    assert.ok((res.valid as string[]).every((u) => u.startsWith("bizcity://")));
    assert.ok((res.invalid as string[]).length > 0);
  });
  it("write.idempotency: cell_rules khớp hằng số cell; câu chờ / câu báo trễ / câu bỏ cuộc chứa đúng chữ của fixture", async () => {
    const f = load("write.idempotency");
    const late = await import("../agent/tools/mcp-late-write.js");
    assert.deepEqual([...late.LATE_WRITE_RETRY_MS], at(f, "cell_rules.retry_after_ms"));
    const key = String(at(f, "first_call.params._meta.idempotency_key"));
    assert.match(key, /^[^:]+:order\.create:1$/, "turn:tool:n");
    const pending = pendingWriteText("order_create");
    for (const w of at(f, "first_call.cell_tool_text_contains") as string[]) assert.ok(pending.includes(w), w);
    const inProgress = interpretMcpResult({ ok: true, result: at(f, "retry_in_progress.result") as Json });
    assert.ok(inProgress.kind === "tool_error" && inProgress.code === WRITE_IN_PROGRESS_CODE);
    const done = interpretMcpResult({ ok: true, result: at(f, "retry_done.result") as Json });
    const text = lateWriteText("order.create", "Tạo đơn", done);
    for (const w of at(f, "retry_done.proactive_message_contains") as string[]) assert.ok(text.includes(w), w);
    const giveUp = lateWriteText("order.create", "Tạo đơn", null);
    for (const w of at(f, "cell_rules.give_up_text_contains") as string[]) assert.ok(giveUp.includes(w), w);
    assert.ok(!text.includes("mcp_confirm_EXAMPLE") && !giveUp.includes("mcp_confirm_EXAMPLE"), "không lộ confirm_token");
  });

  it("capabilities.manifest: nhãn mode của cell = mode_labels_vi; khối health = đúng 5 khoá; principal_ref 8 hex", async () => {
    const f = load("capabilities.manifest");
    const man = await import("../agent/tools/mcp-capabilities-manifest.js");
    const health = await import("../brain-core/mcp/mcp-health.js");
    assert.deepEqual(man.MODE_LABELS_VI, f.mode_labels_vi);
    assert.equal(man.MCP_CAPABILITIES_CONTRACT, at(f, "overview_field.mcp.contract"));
    assert.deepEqual(Object.keys(health.mcpHealthBlock()).sort(), Object.keys(at(f, "health_block.mcp") as Json).sort());
    for (const p of at(f, "overview_field.mcp.principals") as Json[]) {
      assert.match(String(p.principal_ref), /^[0-9a-f]{8}$/);
      assert.deepEqual(p.labels_vi, (p.modes as string[]).filter((m) => !(p.plan_denied_modes as string[]).includes(m)).map((m) => (f.mode_labels_vi as Json)[m]));
    }
  });
});
