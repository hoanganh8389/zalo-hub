/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-14 Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-H35 — tỷ giá cell → Hub (token-policy@1): thân gửi, khi nào KHÔNG gửi, kết quả các trạng thái HTTP
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { buildTokenPolicyBody, pushGlobalPolicy, tokenPolicyUrl, TOKEN_POLICY_CONTRACT } from "./policy-push.js";
import type { TokenPolicy } from "./token-policy.js";

const fixture = JSON.parse(readFileSync(new URL("../../../contracts/fixtures/s107/token-policy.v1.json", import.meta.url), "utf8")) as { body: { contract: string; global: Record<string, unknown> } };

const P = (id: number, scope: "global" | "tenant", from: string, o: Partial<TokenPolicy> = {}): TokenPolicy => ({
  id, scope, tenantId: scope === "global" ? 0 : 7, tenantLabel: "", followGlobal: false, markupBp: 10000, usdVndRateC: 2650000,
  effectiveFrom: from, createdAt: from, createdBy: "dashboard", note: "", ...o,
});
const NOW = "2026-10-14T01:00:00.000Z";

describe("buildTokenPolicyBody", () => {
  it("mốc chung đang chạy ⇒ đúng thân của fixture (số, không phải chuỗi)", () => {
    const b = buildTokenPolicyBody([P(3, "global", "2026-10-13T09:21:00.000Z")], NOW, "zh-hn-1");
    assert.deepEqual(b, fixture.body);
    assert.equal(b?.contract, TOKEN_POLICY_CONTRACT);
    assert.equal(typeof b?.global.usd_vnd_rate, "number");
  });
  it("mốc mới nhất đã tới hạn thắng mốc cũ", () => {
    const b = buildTokenPolicyBody([P(1, "global", "2026-10-01T00:00:00.000Z", { usdVndRateC: 2500000 }), P(2, "global", "2026-10-13T09:21:00.000Z")], NOW);
    assert.equal(b?.global.usd_vnd_rate, 26500);
    assert.equal(b?.global.policy_id, 2);
  });
  it("mốc đặt cho tương lai CHƯA gửi (chưa có hiệu lực); tới giờ mới đi", () => {
    const list = [P(1, "global", "2026-10-01T00:00:00.000Z", { usdVndRateC: 2500000 }), P(2, "global", "2026-10-20T00:00:00.000Z", { usdVndRateC: 2800000 })];
    assert.equal(buildTokenPolicyBody(list, NOW)?.global.usd_vnd_rate, 25000);
    assert.equal(buildTokenPolicyBody(list, "2026-10-20T00:00:01.000Z")?.global.usd_vnd_rate, 28000);
  });
  it("mốc riêng của một tenant không bao giờ đi", () => {
    const b = buildTokenPolicyBody([P(1, "global", "2026-10-01T00:00:00.000Z"), P(2, "tenant", "2026-10-10T00:00:00.000Z", { usdVndRateC: 9900000 })], NOW);
    assert.equal(b?.global.usd_vnd_rate, 26500);
    assert.equal(JSON.stringify(b).includes("tenant"), false);
  });
  it("không có mốc chung / chưa có tỷ giá ⇒ null (không gửi số 0 hay số bịa)", () => {
    assert.equal(buildTokenPolicyBody([], NOW), null);
    assert.equal(buildTokenPolicyBody([P(1, "global", "2026-10-01T00:00:00.000Z", { usdVndRateC: null })], NOW), null);
    assert.equal(buildTokenPolicyBody([P(1, "global", "2026-10-01T00:00:00.000Z", { usdVndRateC: 0 })], NOW), null);
    assert.equal(buildTokenPolicyBody([P(2, "tenant", "2026-10-10T00:00:00.000Z")], NOW), null);
  });
  it("% tăng lẻ giữ 2 số lẻ", () => {
    assert.equal(buildTokenPolicyBody([P(1, "global", "2026-10-01T00:00:00.000Z", { markupBp: 1250 })], NOW)?.global.markup_pct, 12.5);
  });
});

describe("pushGlobalPolicy", () => {
  const list = [P(3, "global", "2026-10-13T09:21:00.000Z")];
  const mk = (status: number, calls: Array<{ url: string; init: RequestInit }>): typeof fetch =>
    (async (url: string | URL | Request, init?: RequestInit) => { calls.push({ url: String(url), init: init ?? {} }); return new Response("{}", { status }); }) as typeof fetch;
  const base = { baseUrl: "https://hub.test/wp-json/bizcity/v1", cellSecret: "s3cret", now: () => new Date(NOW), list };

  it("POST đúng URL, Bearer cell secret, thân fixture", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    assert.equal(await pushGlobalPolicy({ ...base, fetch: mk(200, calls) }), "sent");
    assert.equal(calls[0].url, "https://hub.test/wp-json/bizcity/v1/zalo-hub/token-policy");
    assert.equal(tokenPolicyUrl("https://hub.test/wp-json/bizcity/v1/"), calls[0].url);
    assert.equal((calls[0].init.headers as Record<string, string>).authorization, "Bearer s3cret");
    assert.equal(JSON.parse(String(calls[0].init.body)).global.usd_vnd_rate, 26500);
  });
  it("không có CELL_SECRET (cell dev, không Hub) ⇒ no_hub, không gọi mạng", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    assert.equal(await pushGlobalPolicy({ ...base, cellSecret: "", fetch: mk(200, calls) }), "no_hub");
    assert.equal(calls.length, 0);
  });
  it("chưa có tỷ giá ⇒ no_rate, không gọi mạng", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    assert.equal(await pushGlobalPolicy({ ...base, list: [], fetch: mk(200, calls) }), "no_rate");
    assert.equal(calls.length, 0);
  });
  it("404 (cell lên trước Hub) / 5xx ⇒ failed (nhịp sau thử lại); 400/401 ⇒ rejected; lỗi mạng ⇒ failed, không ném", async () => {
    assert.equal(await pushGlobalPolicy({ ...base, fetch: mk(404, []) }), "failed");
    assert.equal(await pushGlobalPolicy({ ...base, fetch: mk(502, []) }), "failed");
    assert.equal(await pushGlobalPolicy({ ...base, fetch: mk(400, []) }), "rejected");
    assert.equal(await pushGlobalPolicy({ ...base, fetch: mk(401, []) }), "rejected");
    assert.equal(await pushGlobalPolicy({ ...base, fetch: (async () => { throw new Error("ECONNRESET"); }) as typeof fetch }), "failed");
  });
});
