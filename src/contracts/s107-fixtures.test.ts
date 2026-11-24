/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 02:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B7 — fixtures s107 (chung cell / Hub / site): checksum + payload do CHÍNH mã cell
// dựng (cùng hàm đường thật dùng) phải bằng đúng fixture: llm_usage 1.2, tool_usage 1.2, ledger_close, usage-ledger@1, ledger-replay.
import { identityOfTurn } from "../brain-core/ledger/usage-identity.js";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { computeChecksums, diffChecksums, listFixtureFiles, readChecksumManifest, s107Dir } from "../../contracts/checksum.js";
import { buildLlmUsageEvent } from "../brain-core/usage/usage-event.js";
import { buildToolUsageEvent } from "../brain-core/usage/tool-usage.js";
import { closeEventOf, type LedgerCloseRow } from "../brain-core/ledger/ledger-close.js";
import { buildUsageLedgerBatch, projectForClient } from "../brain-core/ledger/client-ledger-sender.js";
import { canonicalOf, rowHash, type LedgerDbRow } from "../brain-core/ledger/ledger-math.js";
import { replayEventOf } from "../wp-surface/routes/tenant-ledger.js";
// [2026-10-13 08:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B40..B42 — payload cổng LLM do CHÍNH mã cell dựng
import { CELL_LLM_CONTRACT, GatewayError, capabilitiesBody, requestIdOf, surfaceOf, xBizcity } from "../llm-gateway/gateway.js";

type Json = Record<string, unknown>;
const load = (name: string): Json => JSON.parse(fs.readFileSync(path.join(s107Dir(), `${name}.json`), "utf8")) as Json;
const strip = (e: object): Json => {
  const { event: _e, ...rest } = e as Json;
  return rest;
};

type FxRow = { row: Record<string, never>; prev_hash: string; row_hash: string };
/** hàng fixture → cột DB (số nguyên) như bảng token_ledger giữ */
function dbRowOf(r: FxRow): LedgerDbRow {
  const x = r.row;
  return {
    ...x,
    units_e4: Math.round(Number(x.units) * 1e4),
    markup_bp: Math.round(Number(x.markup_pct) * 100),
    usd_vnd_rate_c: x.usd_vnd_rate === null ? null : Math.round(Number(x.usd_vnd_rate) * 100),
    cost_e8: x.cost_usd === null ? null : Math.round(Number(x.cost_usd) * 1e8),
    revenue_e8: x.revenue_usd === null ? null : Math.round(Number(x.revenue_usd) * 1e8),
    prev_hash: r.prev_hash,
    row_hash: r.row_hash,
  } as unknown as LedgerDbRow;
}

const ledgerRows = (load("token-ledger.rows") as { rows: FxRow[] }).rows;
const batchEvents = (load("usage-batch.v12") as { request: { body: { events: Json[] } } }).request.body.events;

describe("s107 fixtures (PHASE-0.107)", () => {
  it("đủ 12 file, mỗi file có contract/name/notes; checksum khớp CHECKSUMS.json", () => {
    const files = listFixtureFiles(s107Dir()).map((f) => f.replace(/\.json$/, ""));
    // [2026-10-13 08:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B40..B42 — thêm 4 fixture cell-llm@1 (vòng 6)
    // [2026-10-13 08:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B50..B53 — wave R2 thêm 6 fixture (rerank, vision, ocr, transcribe, images, capabilities.r2); các wave sau cũng thêm file ⇒ kiểm TẬP CON bắt buộc thay vì danh sách đóng
    // [2026-10-13 07:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B54..B56 — wave R3 thêm 4 fixture (capabilities.r3, search, video, piapi)
    // [2026-10-13 09:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B60 — wave R4a thêm 2 fixture (capabilities.r4, astrology); payload của cell được so với chúng trong ops/astro/astro.test.ts
    const required = ["cell-llm.capabilities", "cell-llm.capabilities.r2", "cell-llm.chat", "cell-llm.chat.stream", "cell-llm.embeddings", "cell-llm.images", "cell-llm.ocr", "cell-llm.rerank", "cell-llm.transcribe", "cell-llm.vision", "cell-llm.capabilities.r3", "cell-llm.search", "cell-llm.video", "cell-llm.piapi", "cell-llm.capabilities.r4", "cell-llm.astrology", "ledger-replay", "token-ledger.rows", "token-order.v1", "token-packs", "unit-prices.read", "usage-batch.v12", "usage-ledger.v1", "wallet-view.v1"];
    assert.deepEqual(required.filter((r) => !files.includes(r)), [], "thiếu fixture bắt buộc");
    for (const f of files) {
      const j = load(f);
      assert.equal(j.name, f);
      assert.match(String(j.contract), /^(bizcity-provider-plane\/1\.2|ledger-close@1|cell-llm@1|token-order@1|token-policy@1|usage-ledger@1|token-ledger@1|wallet-view@1)$/);
      assert.ok(String(j.notes ?? "").length > 40);
    }
    assert.deepEqual(diffChecksums(computeChecksums(s107Dir()), readChecksumManifest(s107Dir())), [], "s107 lệch CHECKSUMS.json - chạy corepack pnpm contracts:checksum");
  });

  it("token-ledger@1: hai băm fixture tính lại đúng (chuỗi từ genesis)", () => {
    let prev = "0".repeat(64);
    for (const r of ledgerRows) {
      assert.equal(r.prev_hash, prev);
      assert.equal(rowHash(prev, r.row), r.row_hash);
      prev = r.row_hash;
    }
  });

  it("llm_usage 1.2 do buildLlmUsageEvent dựng = fixture (cost_usd giá vốn thật, billed_* + ledger từ hàng sổ)", () => {
    const want = batchEvents[0]!;
    const r = ledgerRows[0]!.row as Json;
    const got = buildLlmUsageEvent({
      keyId: 123,
      accountId: "100123",
      turnId: 5521,
      step: 0,
      purpose: "bot_zalo",
      provider: "openrouter",
      model: "openai/gpt-4o-mini",
      usage: { cost_usd: 0.0014, prompt_tokens: 5230, completion_tokens: 180, cached_tokens: 0, reasoning_tokens: 0 },
      latencyMs: 2100,
      at: new Date("2026-10-13T05:31:05.000Z"),
      dims: { platform: "zalo_personal", channel_ref: "zp:100123" },
      ledger: { billedPromptTokens: Number(r.billed_prompt_tokens), billedCompletionTokens: Number(r.billed_completion_tokens), billedTokens: Number(r.billed_tokens), revenueUsd: Number(r.revenue_usd), policyId: 2, markupBp: 3000, seq: 1, rowHash: ledgerRows[0]!.row_hash },
    });
    assert.deepEqual(strip(got), want);
  });

  it("tool_usage 1.2 do buildToolUsageEvent dựng = fixture (tool_kind, ledger_seq, provider_cost_usd giữ nguyên)", () => {
    const got = buildToolUsageEvent(
      { tenantId: 123, accountId: "100123", turnId: 5521, callId: "2", tool: "create_image", provider: "openrouter", model: "google/gemini-2.5-flash-image", unit: "image", units: 1, providerCostUsd: 0.039, latencyMs: 61200, ok: true },
      "zh-123-100123-5521-2-create_image",
      new Date("2026-10-13T05:31:40.000Z"),
      2,
      "builtin",
      identityOfTurn({ platform: "zalo_personal", channelRef: "zp:100123", threadId: null, role: "owner", userHash: "", surface: "zalo" }),
    );
    assert.deepEqual(strip(got), batchEvents[1]);
  });

  it("ledger_close do closeEventOf dựng = fixture", () => {
    const c: LedgerCloseRow = { tenant_id: 123, day: "2026-10-12", timezone: "Asia/Ho_Chi_Minh", first_seq: 1, last_seq: 2, rows_count: 2, tool_calls: 1, sum_real_tokens: 5410, sum_billed_tokens: 7033, sum_cost_e8: 4_040_000, sum_revenue_e8: 182_000, last_hash: ledgerRows[1]!.row_hash, closed_at: "", hub_ack_at: null, hub_status: null, hub_detail: null, purged_at: null };
    assert.deepEqual(strip(closeEventOf(c, new Date("2026-10-13T00:10:00.000Z"))), batchEvents[2]);
  });

  it("usage-ledger@1 do buildUsageLedgerBatch dựng từ hai hàng sổ fixture = fixture request.body (không giá vốn / token thật / pct)", () => {
    const want = (load("usage-ledger.v1") as { request: { body: Json } }).request.body;
    const got = buildUsageLedgerBatch(123, "100123", "100123", ledgerRows.map(dbRowOf));
    assert.deepEqual(JSON.parse(JSON.stringify(got)), want);
    const web = (load("usage-ledger.v1") as { variants: { web_account: Json } }).variants.web_account;
    const g2 = buildUsageLedgerBatch(123, String(web.account_id), String(web.auth_account_id), ledgerRows.map(dbRowOf));
    assert.equal(g2.account_id, web.account_id);
    assert.equal(g2.auth_account_id, web.auth_account_id);
  });

  // [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B23/B24 — subject_ref: băm chỉ gồm khi khác null; lô chỉ mang khi khác null
  it("subject_ref: hàng không có tệp băm y như cũ; hàng có tệp ⇒ băm mới + lô mang subject_ref = variant fixture", () => {
    const base = dbRowOf(ledgerRows[0]!);
    assert.equal(rowHash(base.prev_hash, canonicalOf({ ...base, subject_ref: null })), ledgerRows[0]!.row_hash);
    assert.ok(!("subject_ref" in projectForClient({ ...base, subject_ref: null })));
    const withSubject: LedgerDbRow = { ...base, subject_ref: "TL-4521" };
    withSubject.row_hash = rowHash(base.prev_hash, canonicalOf(withSubject));
    assert.notEqual(withSubject.row_hash, ledgerRows[0]!.row_hash);
    const want = (load("usage-ledger.v1") as { variants: { subject_ref: { row: Json } } }).variants.subject_ref.row;
    assert.deepEqual(JSON.parse(JSON.stringify(projectForClient(withSubject))), want);
  });

  it("ledger-replay: event lưu ở hub_event → đúng event fixture (tool kèm ledger_row_hash)", () => {
    const stored = buildToolUsageEvent(
      { tenantId: 123, accountId: "100123", turnId: 5521, callId: "2", tool: "create_image", provider: "openrouter", model: "google/gemini-2.5-flash-image", unit: "image", units: 1, providerCostUsd: 0.039, latencyMs: 61200, ok: true },
      "zh-123-100123-5521-2-create_image",
      new Date("2026-10-13T05:31:40.000Z"),
      2,
      "builtin",
      identityOfTurn({ platform: "zalo_personal", channelRef: "zp:100123", threadId: null, role: "owner", userHash: "", surface: "zalo" }),
    );
    const want = ((load("ledger-replay") as { response: { body: { events: Json[] } } }).response.body.events)[0]!;
    assert.deepEqual(replayEventOf(JSON.stringify(stored), ledgerRows[1]!.row_hash), want);
  });

  // [2026-10-13 04:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 vòng 5 — cell chỉ đo token + chỉnh %: lô usage-ledger@1 KHÔNG còn month / tokens_used_month; wallet-view / token-packs (Hub↔site) vẫn nằm trong checksum
  it("usage-ledger@1 không có month / tokens_used_month; wallet-view + token-packs có trong checksum", () => {
    const b = (load("usage-ledger.v1") as { request: { body: Json } }).request.body;
    assert.ok(!("month" in b) && !("tokens_used_month" in b));
    const m = readChecksumManifest(s107Dir()) as unknown as { files: Record<string, string> };
    for (const n of ["wallet-view.v1.json", "token-packs.json"]) assert.ok(m.files[n], n);
  });

  // [2026-10-13 08:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B40..B42 — cell-llm@1: hình dạng payload của cell == fixture dùng chung với Hub
  describe("cell-llm@1", () => {
    const keys = (o: object): string[] => Object.keys(o).sort();

    it("capabilities: cùng khoá với fixture (areas / ready / limits / config), config_source luôn cell", () => {
      const want = (load("cell-llm.capabilities") as { response: { body: Json } }).response.body;
      const got = capabilitiesBody("zh-test-1") as unknown as Json;
      assert.deepEqual(keys(got), keys(want));
      for (const k of ["areas", "ready", "limits", "config"]) assert.deepEqual(keys(got[k] as object), keys(want[k] as object), k);
      assert.equal(got.contract, want.contract);
      assert.equal((got.config as Json).config_source, "cell");
      assert.deepEqual(got.areas, want.areas);
      assert.ok(!JSON.stringify(got).match(/sk-|https?:/), "không lộ khoá / base URL");
    });

    it("x_bizcity: cùng khoá với fixture chat + stream + embeddings; request_id gw-<key>-<băm>; lane cell", () => {
      const l = { seq: 18403, billed: { prompt_tokens: 1300, completion_tokens: 130, total_tokens: 1430 } };
      const got = xBizcity(requestIdOf(123, "gw:123:7f3c1a9e"), l, "openai/gpt-6-luna") as unknown as Json;
      const chatX = ((load("cell-llm.chat") as { response: { body: { x_bizcity: Json } } }).response.body).x_bizcity;
      const embX = ((load("cell-llm.embeddings") as { response: { body: { x_bizcity: Json } } }).response.body).x_bizcity;
      const frame = (load("cell-llm.chat.stream") as { response: { frames: string[] } }).response.frames.find((x) => x.startsWith("data: {\"x_bizcity"))!;
      const streamX = (JSON.parse(frame.slice(6)) as { x_bizcity: Json }).x_bizcity;
      for (const want of [chatX, embX, streamX]) {
        assert.deepEqual(keys(got), keys(want));
        assert.deepEqual(keys(got.billed_usage as object), keys(want.billed_usage as object));
        assert.match(String(want.request_id), /^gw-[0-9]+-[0-9a-f]{8,}$/);
      }
      assert.match(String(got.request_id), /^gw-123-[0-9a-f]{8,}$/);
      assert.equal(got.contract, CELL_LLM_CONTRACT);
      assert.equal(got.lane, "cell");
      assert.equal(requestIdOf(123, "k"), requestIdOf(123, "k"), "cùng Idempotency-Key ⇒ cùng request_id");
    });

    it("lỗi: {error:{code,message,...}} với đúng mã + status của fixture", () => {
      const errs = (load("cell-llm.chat") as { errors: Record<string, { status: number; body: { error: Json } }> }).errors;
      const mk: Record<string, GatewayError> = {
        budget_exhausted: new GatewayError(402, "budget_exhausted", "Ví của khoá đã hết số dư", { hint: "Nạp thêm token" }),
        model_not_allowed: new GatewayError(403, "model_not_allowed", "Model không nằm trong danh sách cho phép của gói"),
        cell_busy: new GatewayError(429, "cell_busy", "Cell đang bận", { retry_after_s: 2 }),
        llm_not_ready: new GatewayError(503, "llm_not_ready", "Cell chưa cấu hình khoá LLM"),
        provider_error: new GatewayError(502, "provider_error", "openrouter 502: upstream timeout"),
      };
      for (const [name, want] of Object.entries(errs)) {
        const got = mk[name]!;
        assert.equal(got.status, want.status, name);
        assert.deepEqual(got.body(), want.body, name);
      }
      assert.deepEqual(mk.cell_busy!.headers(), { "retry-after": "2" });
      assert.equal(new GatewayError(422, "invalid_request", "Tối đa 256 đoạn mỗi lần gọi").status, 422);
    });

    it("surface của hàng sổ: gateway:<nguồn gọi> đủ, tối đa 72 ký tự (VARCHAR(96) sau migration 035)", () => {
      assert.equal(surfaceOf("twinchat_stream"), "gateway:twinchat_stream");
      assert.equal(surfaceOf("twinbrain_selector"), "gateway:twinbrain_selector");
      assert.equal(surfaceOf("x".repeat(100)).length, 72);
    });
  });
});

// [2026-10-13 08:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B50..B53 — cell-llm@1 wave R2: request / response / lỗi do CHÍNH mã cell dựng == fixture dùng chung với Hub
import { withR2Capabilities } from "../llm-gateway/ops/capabilities.js";
import { xOf } from "../llm-gateway/ops/shared.js";
import { xTool } from "../llm-gateway/ops/tool-ledger.js";
import { validateRerank, parseScores } from "../llm-gateway/ops/rerank.js";
import { validateVision, validateOcr, parseVisionJson } from "../llm-gateway/ops/vision.js";
import { validateTranscribe } from "../llm-gateway/ops/transcribe.js";
import { validateImages } from "../llm-gateway/ops/images.js";

describe("cell-llm@1 wave R2 (rerank, vision, ocr, transcribe, images)", () => {
  const keys = (o: object): string[] => Object.keys(o).sort();
  const fixture = (n: string) => load(`cell-llm.${n}`) as { request: { body: Json }; response: { body: Json }; errors: Record<string, { status: number; body: Json }>; ledger_row: Json };
  const OPS = ["rerank", "vision", "ocr", "transcribe", "images"] as const;

  it("capabilities r2: areas / ready / limits ADD exactly the fixture keys and keep wave 1 keys", () => {
    const add = (load("cell-llm.capabilities.r2") as { response: { body_additions: Record<string, Json> } }).response.body_additions;
    const got = withR2Capabilities(capabilitiesBody("zh-test-1")) as unknown as Record<string, Json>;
    const w1 = (load("cell-llm.capabilities") as { response: { body: Record<string, Json> } }).response.body;
    for (const k of ["areas", "ready", "limits"]) {
      for (const w of keys(w1[k]!)) assert.ok(w in got[k]!, `${k}.${w} (wave 1) giữ nguyên`);
      for (const a of keys(add[k]!)) assert.ok(a in got[k]!, `${k}.${a} (r2) có trong code`);
    }
    for (const a of keys(add.areas!)) assert.equal((got.areas as Json)[a], true);
    for (const a of keys(add.limits!)) assert.equal((got.limits as Json)[a], add.limits![a], `limits.${a}`);
    assert.ok(!JSON.stringify(got).match(/sk-|https?:/), "không lộ khoá / base URL");
  });

  it("x_bizcity: token ops cùng khoá với fixture (rerank, vision, ocr, transcribe); tool op (images) cùng khoá với fixture images; billed_usage 3 khoá", () => {
    const l = { seq: 18410, billed: { prompt_tokens: 1300, completion_tokens: 130, total_tokens: 1430 } };
    for (const op of ["rerank", "vision", "ocr", "transcribe"] as const) {
      const want = fixture(op).response.body.x_bizcity as Json;
      const got = xOf({ op, ctx: {} as never, account: "web-123", requestId: requestIdOf(123, `${op}:k`), callerOrPurpose: op }, l, "m/x") as unknown as Json;
      assert.deepEqual(keys(got), keys(want), op);
      assert.deepEqual(keys(got.billed_usage as object), keys(want.billed_usage as object), op);
      assert.match(String(want.request_id), /^gw-[0-9]+-[0-9a-f]{12}$/);
      assert.equal(got.lane, "cell");
      assert.equal(got.op, op);
    }
    const wantImg = fixture("images").response.body.x_bizcity as Json;
    const gotImg = xTool({ op: "images", ctx: {} as never, account: "web-123", requestId: requestIdOf(123, "images:k"), callerOrPurpose: "images" }, 7, "cx/gpt-image", "create_image", "image", 1) as unknown as Json;
    assert.deepEqual(keys(gotImg), keys(wantImg));
    assert.deepEqual(gotImg.units, wantImg.units);
    assert.deepEqual(gotImg.billed_usage, { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 });
    const chatX = (load("cell-llm.chat") as { response: { body: { x_bizcity: Json } } }).response.body.x_bizcity;
    for (const k of keys(chatX)) assert.ok(k in (fixture("rerank").response.body.x_bizcity as Json), `x_bizcity.${k} của chat còn trong op`);
  });

  it("request của fixture đi qua validator của route mà không lỗi", () => {
    validateRerank(fixture("rerank").request.body);
    validateVision(fixture("vision").request.body);
    validateOcr(fixture("ocr").request.body);
    validateTranscribe(fixture("transcribe").request.body);
    validateImages(fixture("images").request.body);
  });

  it("response: rerank results {id,score,rank}; vision cùng khoá phân tích với fixture; ledger_row có danh tính cổng", () => {
    const rr = fixture("rerank").response.body as { results: Json[] };
    const ranked = parseScores(JSON.stringify({ scores: [{ id: "b", score: 9 }] }), [{ id: "b" }]);
    assert.deepEqual(keys(ranked[0]!), ["id", "score"]);
    assert.deepEqual(keys(rr.results[0]!), ["id", "rank", "score"]);
    const v = fixture("vision").response.body;
    const parsed = parseVisionJson(String(v.raw_text)) as unknown as Json;
    for (const k of keys(parsed)) assert.ok(k in v, `vision.${k}`);
    assert.equal(parsed.summary, v.summary);
    for (const op of OPS) {
      const lr = fixture(op).ledger_row;
      assert.equal(lr.platform, "gateway", op);
      assert.equal(lr.channel_ref, "gateway", op);
      assert.equal(lr.actor_role, "system", op);
      assert.equal(lr.account_id, "web-123", op);
      assert.match(String(lr.surface), /^gateway:[a-z0-9_.:-]{1,64}$/, op);
      assert.equal(lr.entry_kind, op === "images" ? "tool" : "llm", op);
    }
  });

  it("lỗi: 422 hint của fixture == GatewayError mã dựng; 402/429/503/502 cùng khoá với cell-llm.chat.json", () => {
    const chatErrs = (load("cell-llm.chat") as { errors: Record<string, { status: number; body: { error: Json } }> }).errors;
    for (const op of OPS) {
      for (const [name, e] of Object.entries(fixture(op).errors)) {
        const err = (e.body as { error: Json }).error;
        assert.deepEqual(keys(err).filter((k) => !["code", "message", "hint", "retry_after_s"].includes(k)), [], `${op}.${name}`);
        if (e.status === 422) assert.equal(err.code, "invalid_request", `${op}.${name}`);
        if (chatErrs[name]) {
          assert.equal(e.status, chatErrs[name]!.status, `${op}.${name}`);
          assert.equal(err.code, (chatErrs[name]!.body.error as Json).code, `${op}.${name}`);
        }
      }
    }
    const e = new GatewayError(422, "invalid_request", "Thiếu query", { hint: "missing_query" });
    assert.deepEqual(e.body(), fixture("rerank").errors.invalid_request!.body);
    assert.throws(() => validateRerank({ candidates: [] }), (x: unknown) => x instanceof GatewayError && x.status === 422 && x.body().error.hint === "missing_query");
    assert.throws(() => validateImages({}), (x: unknown) => x instanceof GatewayError && x.body().error.hint === "missing_prompt");
    assert.throws(() => validateTranscribe({ media_url: "https://x.example/a", kind: "x" }), (x: unknown) => x instanceof GatewayError && x.body().error.hint === "invalid_kind");
  });
});
