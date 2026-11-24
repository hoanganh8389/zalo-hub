/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-08 11:36 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C1…C8 — /api/client-mcp: danh sách, chi tiết, tools theo principal (hệ thống/khách),
// gọi thử từ chối tool ghi, gói + mẫu đã che, kịch bản, dry-run = fixture của /wp/scenario/dry-run, nhật ký gộp; + meta của Trace + /api/memories cây
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { automationDir } from "../../../contracts/checksum.js";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

const PASSWORD = "mat-khau-client-mcp-123";
const KEY = 37;
const ACC = "0562608899";
const OWNER_HASH = "a".repeat(64);
let dataDir: string;
let app: Hono;
let cookie: string;
const hubCalls: { method: string; name?: string }[] = [];

const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.join(automationDir(), f), "utf8")) as T;
const pack13 = read<{ pack: { items: unknown[]; version: string } }>("scenario.pack.v1.3.json");
const fxDry = read<{ request: { body: { text: string; role: string } }; response: Record<string, unknown> }>("scenario.dry-run.json");

const tool = (name: string, readOnly: boolean, props: string[] = [], required: string[] = []) => ({
  name,
  title: name,
  description: name,
  inputSchema: { type: "object", properties: Object.fromEntries(props.map((p) => [p, { type: "string" }])), required },
  annotations: { readOnlyHint: readOnly },
  _meta: { bizcity: { mode: "sales", scopes: [] } },
});
const TOOLS = [
  tool("knowledge.search", true, ["query", "limit"], ["query"]),
  tool("order.status", true, ["order_code"], ["order_code"]),
  tool("order.create", false, ["items"], ["items"]),
  tool("knowledge.stats", true),
  tool("automation.run_scenario", false, ["scenario", "input"], ["scenario"]),
];

const fakeHub: typeof fetch = async (_url, init) => {
  const body = JSON.parse(String(init?.body ?? "{}")) as { id: number; method: string; params?: { name?: string } };
  hubCalls.push({ method: body.method, name: body.params?.name });
  const result = body.method === "tools/list" ? { tools: TOOLS } : { content: [{ type: "text", text: "Đơn DH1234 đang giao" }], structuredContent: { data: { status: "shipping" } } };
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { status: 200, headers: { "content-type": "application/json" } });
};

before(async () => {
  dataDir = setupTestEnv({ DASHBOARD_PASSWORD: PASSWORD });
  const { buildDashboardApp } = await import("../dashboard-server.js");
  app = buildDashboardApp();
  const login = await app.request("/api/auth/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }), headers: { "content-type": "application/json" } });
  cookie = login.headers.get("set-cookie")!.split(";")[0]!;

  const { touchTenant } = await import("../../tenant/tenant-store.js");
  const { createAccount, updateAccount } = await import("../../config/account-store.js");
  await touchTenant(KEY, "ci_37", "www.tranghana.vn");
  await createAccount({ id: ACC, label: "0562 608 899", tenantId: KEY });
  await createAccount({ id: "cell-1", label: "Số cell", tenantId: 0 });
  await updateAccount(ACC, {
    ownerAgent: { enabled: true, principal: { userHash: OWNER_HASH, modes: ["sales", "automation"], uidVerifiedAt: null }, capture: { files: false, remember: false }, ownerKnowledgeRef: "", staff: [] },
  });

  const packs = await import("../../brain-core/packs/store.js");
  const { cleanPackItems } = await import("../../brain-core/packs/pack-items.js");
  await packs.replacePack(KEY, ACC, { kind: "automation", userHash: packs.SITE_PACK_HASH, version: pack13.pack.version, asOf: "2026-10-07T21:59:00+07:00", items: cleanPackItems("automation", pack13.pack.items) });
  await packs.replacePack(KEY, ACC, { kind: "sales", userHash: OWNER_HASH, version: "s-77", asOf: "2026-10-07T22:00:00+07:00", items: [{ day_key: "2026-10-07", revenue: 1250000, top_product: "Kem dưỡng" }] });

  const { setHubMcpFetchForTest } = await import("../../brain-core/mcp/hub-mcp-client.js");
  setHubMcpFetchForTest(fakeHub);
});

after(async () => {
  const { setHubMcpFetchForTest } = await import("../../brain-core/mcp/hub-mcp-client.js");
  setHubMcpFetchForTest(null);
  const { closeDatabase } = await import("../../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

const get = async <T = Record<string, unknown>>(p: string) => {
  const r = await app.request(p, { headers: { cookie } });
  return { status: r.status, body: (await r.json()) as T, headers: r.headers };
};
const post = async <T = Record<string, unknown>>(p: string, b: unknown) => {
  const r = await app.request(p, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(b) });
  return { status: r.status, body: (await r.json()) as T };
};

type ToolRow = { name: string; kind: string; visible: string; params: { name: string; required: boolean }[]; can_test: boolean; calls_24h: number };

describe("GET /api/client-mcp (S94-C1)", () => {
  it("cần đăng nhập", async () => {
    assert.equal((await app.request("/api/client-mcp")).status, 401);
  });

  it("ô tổng + một dòng mỗi client (không có số cell tenant 0), đủ khoá doc 50 §3", async () => {
    const { body } = await get<{ totals: Record<string, number>; clients: Record<string, unknown>[] }>("/api/client-mcp");
    assert.deepEqual(
      Object.keys(body.totals).sort(),
      ["attention", "clients", "failures_5m", "mcp_5m", "not_configured", "numbers", "pack_bytes", "pack_cap", "packs", "scenarios", "timeouts_5m"].sort(),
    );
    assert.equal(body.clients.length, 1);
    const row = body.clients[0] as { tenant_id: number; client: { domain: string; key: string }; numbers: { account_id: string; platform: string }[]; scenarios: { count: number; not_configured: number }; attention: string[] };
    assert.deepEqual(Object.keys(row).sort(), ["attention", "client", "last_sync_at", "mcp", "numbers", "packs", "scenarios", "tenant_id"]);
    assert.equal(row.client.domain, "tranghana.vn");
    assert.equal(row.client.key, "k-37");
    assert.deepEqual(row.numbers.map((n) => n.account_id), [ACC]);
    assert.equal(row.scenarios.count, 4);
    assert.equal(row.scenarios.not_configured, 1);
    assert.ok(row.attention.includes("not_configured"));
    assert.equal(body.totals.packs, 2);
  });

  it("site báo đổi ⇒ chip Cần xem có site_newer", async () => {
    const { bizcityNoteClientSync } = await import("../../brain-core/packs/client-sync-log.js");
    bizcityNoteClientSync(KEY, ACC, { kind: "invalidate", ok: true, detail: { kinds: ["automation"], reason: "workflow_saved" } });
    const { body } = await get<{ clients: { attention: string[]; scenarios: { compare: string } }[] }>("/api/client-mcp");
    assert.ok(body.clients[0]!.attention.includes("site_newer"));
    assert.equal(body.clients[0]!.scenarios.compare, "site_newer");
  });
});

describe("GET /api/client-mcp/:tenantId (S94-C2)", () => {
  it("đầu trang + ô tổng của số; client lạ 404; số không thuộc client 404; id rác 400", async () => {
    const { status, body } = await get<{ account: { account_id: string }; totals: Record<string, unknown>; owner: { has_principal: boolean } }>(`/api/client-mcp/${KEY}`);
    assert.equal(status, 200);
    assert.equal(body.account.account_id, ACC);
    assert.deepEqual(Object.keys(body.totals).sort(), ["matches_24h", "mcp", "packs", "scenarios", "tools"]);
    assert.equal(body.owner.has_principal, true);
    assert.ok(!JSON.stringify(body).includes(OWNER_HASH), "không bao giờ trả user_hash");
    assert.equal((await get("/api/client-mcp/999")).status, 404);
    assert.equal((await get(`/api/client-mcp/${KEY}?account_id=cell-1`)).status, 404);
    assert.equal((await get("/api/client-mcp/abc")).status, 400);
  });

  it("POST pull: bỏ cache tools/list + chạy kéo gói (không có CELL_SECRET ⇒ disabled, không lỗi)", async () => {
    const { status, body } = await post<{ report: { code: string }; tools_invalidated: number }>(`/api/client-mcp/${KEY}/pull`, { account_id: ACC });
    assert.equal(status, 200);
    assert.equal(body.report.code, "disabled");
    assert.equal((await post(`/api/client-mcp/${KEY}/pull`, {})).status, 400);
  });
});

describe("tools theo principal (S94-C3)", () => {
  it("chủ: đủ tool, knowledge.stats là 'system' và không gọi thử được; tham số có dấu bắt buộc", async () => {
    const { body } = await get<{ tools: ToolRow[]; ok: boolean }>(`/api/client-mcp/${KEY}/tools?principal=owner`);
    assert.equal(body.ok, true);
    assert.equal(body.tools.length, 5);
    const stats = body.tools.find((t) => t.name === "knowledge.stats")!;
    assert.equal(stats.visible, "system");
    assert.equal(stats.can_test, false);
    assert.equal(body.tools[body.tools.length - 1]!.visible, "system", "tool hệ thống xếp cuối");
    const order = body.tools.find((t) => t.name === "order.create")!;
    assert.equal(order.kind, "write");
    assert.equal(order.can_test, false);
    assert.deepEqual(body.tools.find((t) => t.name === "knowledge.search")!.params, [
      { name: "query", required: true },
      { name: "limit", required: false },
    ]);
  });

  it("khách vãng lai: chỉ CUSTOMER_TOOLS_ALLOWED, không tool hệ thống; nhân sự chưa có ⇒ no_staff", async () => {
    const g = await get<{ tools: ToolRow[] }>(`/api/client-mcp/${KEY}/tools?principal=guest`);
    assert.deepEqual(g.body.tools.map((t) => t.name).sort(), ["automation.run_scenario", "knowledge.search"]);
    const s = await get<{ available: boolean; reason: string; tools: unknown[] }>(`/api/client-mcp/${KEY}/tools?principal=staff`);
    assert.equal(s.body.available, false);
    assert.equal(s.body.reason, "no_staff");
  });

  it("gọi thử: tool ghi ⇒ 400 và KHÔNG có lời gọi tools/call nào; tool hệ thống ⇒ 400; tool đọc ⇒ ok, kết quả bị che (tenant)", async () => {
    await get(`/api/client-mcp/${KEY}/tools?principal=owner`);
    const before = hubCalls.filter((c) => c.method === "tools/call").length;
    const w = await post<{ code: string }>(`/api/client-mcp/${KEY}/tools/call-test`, { account_id: ACC, name: "order.create", args: {} });
    assert.equal(w.status, 400);
    assert.equal(w.body.code, "write_tool_refused");
    const sys = await post<{ code: string }>(`/api/client-mcp/${KEY}/tools/call-test`, { account_id: ACC, name: "knowledge.stats", args: {} });
    assert.equal(sys.status, 400);
    assert.equal(sys.body.code, "system_tool_refused");
    assert.equal(hubCalls.filter((c) => c.method === "tools/call").length, before, "từ chối tại cell, không gọi site");
    const unk = await post(`/api/client-mcp/${KEY}/tools/call-test`, { account_id: ACC, name: "nope.tool", args: {} });
    assert.equal(unk.status, 404);
    const ok = await post<{ ok: boolean; result: unknown; redacted: boolean }>(`/api/client-mcp/${KEY}/tools/call-test`, { account_id: ACC, name: "order.status", args: { order_code: "DH1234" } });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.ok, true);
    assert.equal(ok.body.redacted, true);
    assert.ok(!JSON.stringify(ok.body).includes("DH1234"));
    assert.equal(hubCalls.filter((c) => c.method === "tools/call").length, before + 1);
  });
});

describe("gói + kịch bản (S94-C4/C5)", () => {
  it("packs: hàng automation và sales đều phạm vi số; stale ⇒ site_newer; loại thiếu liệt kê riêng; không lộ hash", async () => {
    const packs = await import("../../brain-core/packs/store.js");
    await packs.markPacksStale(KEY, ACC, ["automation"]);
    const { body } = await get<{ cap_bytes: number; items: { kind: string; scope: string; status: string; items: number }[]; missing: { kind: string }[] }>(`/api/client-mcp/${KEY}/packs`);
    const auto = body.items.find((p) => p.kind === "automation")!;
    assert.equal(auto.scope, "number");
    assert.equal(auto.status, "site_newer");
    assert.equal(auto.items, 4);
    assert.equal(body.items.find((p) => p.kind === "sales")!.scope, "number", "sales là gói cả số (SITE_PACK_HASH)");
    assert.ok(body.missing.some((m) => m.kind === "orders"));
    assert.ok(body.cap_bytes > 0);
    assert.ok(!JSON.stringify(body).includes(OWNER_HASH));
  });

  it("sample: gói sales bị che (giữ khoá an toàn), gói automation giữ định nghĩa kịch bản; loại lạ 400", async () => {
    const s = await get<{ items: Record<string, unknown>[]; redacted: boolean }>(`/api/client-mcp/${KEY}/packs/sales/sample`);
    assert.equal(s.body.redacted, true);
    assert.equal(s.body.items[0]!.day_key, "2026-10-07");
    assert.notEqual(s.body.items[0]!.top_product, "Kem dưỡng");
    const a = await get<{ items: { slug: string }[]; total: number }>(`/api/client-mcp/${KEY}/packs/automation/sample`);
    assert.equal(a.body.total, 4);
    assert.equal(a.body.items[0]!.slug, "web_post");
    assert.equal((await get(`/api/client-mcp/${KEY}/packs/xyz/sample`)).status, 400);
    assert.equal((await get(`/api/client-mcp/${KEY}/packs/orders/sample`)).status, 404);
  });

  it("scenarios: 4 kịch bản, web_post not_configured kèm missing[]; site_newer bật", async () => {
    const { body } = await get<{ items: { slug: string; status: string; missing: unknown[] }[]; site_newer: boolean; pack: { version: string } }>(`/api/client-mcp/${KEY}/scenarios`);
    assert.equal(body.items.length, 4);
    const web = body.items.find((i) => i.slug === "web_post")!;
    assert.equal(web.status, "not_configured");
    assert.ok(web.missing.length > 0);
    assert.equal(body.site_newer, true);
    assert.equal(body.pack.version, pack13.pack.version);
  });
});

describe("dry-run (S94-C6)", () => {
  it("câu sự cố 21:22 ⇒ đúng thân fixture của /wp/scenario/dry-run (cùng hàm, cùng hình)", async () => {
    const { status, body } = await post<Record<string, unknown>>(`/api/client-mcp/${KEY}/dry-run`, { account_id: ACC, text: fxDry.request.body.text, role: fxDry.request.body.role });
    assert.equal(status, 200);
    assert.deepEqual(Object.keys(body).sort(), Object.keys(fxDry.response).sort());
    for (const k of Object.keys(fxDry.response)) if (k !== "account_id") assert.deepEqual(body[k], fxDry.response[k], `khoá ${k}`);
    assert.equal(body.account_id, ACC);
  });

  it("vai khách (guest ⇒ customer) + đăng web ⇒ không nhắc kịch bản đăng; thân sai 400; số lạ 404", async () => {
    const g = await post<{ would: string; matches: unknown[] }>(`/api/client-mcp/${KEY}/dry-run`, { account_id: ACC, text: "đăng web về gout", role: "guest" });
    assert.equal(g.status, 200);
    assert.equal(g.body.matches.length, 0);
    assert.equal((await post(`/api/client-mcp/${KEY}/dry-run`, { account_id: ACC })).status, 400);
    assert.equal((await post(`/api/client-mcp/${KEY}/dry-run`, { account_id: "cell-1", text: "x" })).status, 404);
  });
});

describe("nhật ký đồng bộ (S94-C7)", () => {
  it("gộp invalidate/tools_list + khớp kịch bản, mới nhất trước, câu nhắn bị che; lọc theo kind; format=json có tên file", async () => {
    const ml = await import("../../brain-core/trace/scenario-match-log.js");
    await ml.bizcityLogScenarioMatch({
      tenantId: KEY,
      accountId: ACC,
      role: "owner",
      text: "đăng web chủ đề dinh dưỡng gout, gọi 0912345678",
      hint: { pack_version: "cell", would: "explain_not_configured", publish_intent: true, channels: ["web"], matches: [{ slug: "web_post", score: 10101, strength: "keyword", status: "not_configured" }] },
      now: new Date(Date.now() + 60_000),
    });
    const all = await get<{ items: { at: string; kind: string; detail: Record<string, unknown> }[] }>(`/api/client-mcp/${KEY}/log`);
    const kinds = new Set(all.body.items.map((i) => i.kind));
    assert.ok(kinds.has("invalidate") && kinds.has("tools_list") && kinds.has("scenario_match"));
    assert.equal(all.body.items[0]!.kind, "scenario_match", "mới nhất trước");
    assert.ok(!JSON.stringify(all.body).includes("0912345678"));
    assert.ok(!JSON.stringify(all.body).includes("text_hash"));
    for (let i = 1; i < all.body.items.length; i++) assert.ok(all.body.items[i - 1]!.at >= all.body.items[i]!.at);
    const only = await get<{ items: { kind: string }[] }>(`/api/client-mcp/${KEY}/log?kind=tools_list`);
    assert.ok(only.body.items.length > 0 && only.body.items.every((i) => i.kind === "tools_list"));
    const dl = await get(`/api/client-mcp/${KEY}/log?format=json`);
    assert.match(dl.headers.get("content-disposition") ?? "", /attachment; filename="client-mcp-log-k37-/);
  });
});

describe("Trace agent meta (S94-C8) + Memory cây (S94-MEM-10)", () => {
  it("/api/traces/turn/:id trả meta.scenario_hint + ladder + bản gói, không nội dung", async () => {
    const { openAgentTurn } = await import("../../conversation/usage-store.js");
    const { saveTurnMeta } = await import("../../brain-core/trace/turn-meta.js");
    const turnId = await openAgentTurn(ACC, "uid-owner-1201");
    await saveTurnMeta(turnId, {
      scenario_hint: { pack_version: "cell", would: "explain_not_configured", publish_intent: true, channels: ["web"], matches: [{ slug: "web_post", score: 10101, strength: "keyword", status: "not_configured" }] },
      ladder: { chars: 820, levels: { L0: false, L1: true, L2: false, L3: true, L4: true }, dropped: [] },
      packs_read: [{ kind: "automation", version: pack13.pack.version, as_of: "x" }],
    });
    const { body } = await get<{ steps: unknown[]; meta: { scenario_hint: { would: string }; ladder: { chars: number }; scenario_pack: { version: string } } }>(`/api/traces/turn/${turnId}`);
    assert.equal(body.meta.scenario_hint.would, "explain_not_configured");
    assert.equal(body.meta.ladder.chars, 820);
    assert.equal(body.meta.scenario_pack.version, pack13.pack.version);
    const none = await get<{ meta: unknown }>("/api/traces/turn/999999");
    assert.equal(none.body.meta, null);
  });

  it("/api/memories/summary · tenants · channels · ladder không lộ khoá thô", async () => {
    const ladder = await import("../../conversation/memory-ladder-store.js");
    await ladder.bizcityPutSummary(ACC, "person", "zalo:1234567890123", { summary: "Tên gọi chị Hương." });
    await ladder.bizcityPutSummary(ACC, "channel", "", { summary: "Số bán hàng spa." });
    const s = await get<{ ladder: { rows: number }; tenants: number; guidePercent: number }>("/api/memories/summary");
    assert.equal(s.body.ladder.rows, 2);
    assert.equal(s.body.tenants, 1);
    assert.equal(s.body.guidePercent, 5);
    const t = await get<{ items: { tenantId: number; ladder: Record<string, { rows: number }> }[] }>("/api/memories/tenants");
    assert.equal(t.body.items[0]!.tenantId, KEY);
    assert.equal(t.body.items[0]!.ladder.person!.rows, 1);
    const ch = await get<{ groups: { group: string; channels: { accountId: string; levels: Record<string, { rows: number }> }[] }[] }>(`/api/memories/channels?tenantId=${KEY}`);
    assert.equal(ch.body.groups[0]!.group, "zalo");
    assert.equal(ch.body.groups[0]!.channels[0]!.levels.channel!.rows, 1);
    assert.equal((await get("/api/memories/channels")).status, 400);
    const l = await get<{ items: { scope: string; scopeLabel: string; summary: string }[] }>(`/api/memories/ladder?accountId=${ACC}`);
    const json = JSON.stringify(l.body);
    assert.ok(!json.includes("1234567890123"), "không lộ UID");
    assert.ok(l.body.items.some((i) => i.scopeLabel === "Người · …0123"));
    assert.ok(l.body.items.every((i) => i.summary === ""), "nội dung tenant bị che");
  });
});

// [2026-10-12 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P26/P27 — lần gọi gần nhất · lượt gần đây · việc MPR
describe("lần gọi gần nhất / lượt gần đây / MPR (S99-P26/P27)", () => {
  it("calls: lần gọi MCP thật có tham số đã che + tóm tắt; số ở chế độ riêng tư ⇒ không mẫu, chuỗi tự do ẩn", async () => {
    await get(`/api/client-mcp/${KEY}/tools?principal=owner`);
    await post(`/api/client-mcp/${KEY}/tools/call-test`, { account_id: ACC, name: "order.status", args: { order_code: "DH1234" } });
    const r = await get<{ items: { tool: string; args: Record<string, unknown>; result: { ok: boolean; bytes: number }; sample?: string; redacted: boolean }[]; samples_enabled: boolean }>(
      `/api/client-mcp/${KEY}/calls?account_id=${ACC}&tool=order.status`,
    );
    assert.equal(r.status, 200);
    assert.ok(r.body.items.length >= 1);
    const last = r.body.items[0]!;
    assert.equal(last.tool, "order.status");
    assert.equal(last.result.ok, true);
    assert.equal(last.redacted, true);
    assert.equal(last.args.order_code, "[ẩn]");
    assert.equal(last.sample, undefined);
    assert.ok(!JSON.stringify(r.body).includes("DH1234"));
  });

  it("turns + deep-jobs: trả 200 với hình dạng ổn định, không lộ user_hash", async () => {
    const store = await import("../../agent/deep-job-store.js");
    await store.recordDeepJobQueued({ jobId: "da_routes0000000000000001", tenantId: KEY, accountId: ACC, userHash: OWNER_HASH, vertical: "nutri", question: "dinh dưỡng của bé", notebookIds: [1, 2], routeRule: "R1", via: "mcp" });
    const d = await get<{ summary: { queued: number }; items: Record<string, unknown>[] }>(`/api/client-mcp/${KEY}/deep-jobs?account_id=${ACC}`);
    assert.equal(d.status, 200);
    assert.equal(d.body.summary.queued, 1);
    assert.ok(!JSON.stringify(d.body).includes(OWNER_HASH));
    assert.deepEqual(d.body.items[0]!.notebookIds, [1, 2]);
    const t = await get<{ items: unknown[] }>(`/api/client-mcp/${KEY}/turns?account_id=${ACC}`);
    assert.equal(t.status, 200);
    assert.ok(Array.isArray(t.body.items));
  });
});
