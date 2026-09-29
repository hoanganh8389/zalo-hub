import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Hono } from "hono";
import { CELL_VERSION, fail } from "./errors.js";

// errors.ts thuần (chỉ type của hono) - import tĩnh được.
describe("fail()", () => {
  const app = new Hono()
    .get("/400", (c) => fail(c, 400, "invalid_param", "sai tham số", "gợi ý"))
    .get("/404", (c) => fail(c, 404, "account_not_found", "không thấy"))
    .get("/502", (c) => fail(c, 502, "provider_rejected", "zalo từ chối"));

  it("bao lỗi 4 trường + ok/success/error cho client cũ", async () => {
    const res = await app.request("/400");
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), {
      ok: false,
      success: false,
      code: "invalid_param",
      error: "invalid_param",
      message: "sai tham số",
      hint: "gợi ý",
      help_code: "invalid_param_generic",
    });
  });

  it("help_code: zalo_hub_<code> cho 4xx khác, gateway_degraded cho 5xx", async () => {
    const r404 = (await (await app.request("/404")).json()) as { help_code: string; hint: string };
    assert.equal(r404.help_code, "zalo_hub_account_not_found");
    assert.equal(r404.hint, "");
    const r502 = (await (await app.request("/502")).json()) as { help_code: string };
    assert.equal(r502.help_code, "gateway_degraded");
  });

  it("CELL_VERSION có tiền tố zalo-hub/", () => {
    assert.match(CELL_VERSION, /^zalo-hub\/\d+\.\d+\.\d+$/);
  });
});
