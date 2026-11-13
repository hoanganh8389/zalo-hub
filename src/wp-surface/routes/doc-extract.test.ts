// @axis twin-agent-axis@1 seam SEAM-9
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { bootWpTest, hdr, json, type WpTestContext } from "../wp-test-harness.js";
import type { WpEnv } from "../middleware.js";

/**
 * PHASE-0.99 S99-P36…P38 — `POST /wp/doc/extract` lets the site ask the cell to read a PDF/Office file it cannot
 * parse itself in PHP (G1, doc 80 §4). Tenant-only, stateless: no account/thread involved.
 */

const KEY = 936;
const post = (body: unknown, keyId: number = KEY) =>
  app.request("/wp/doc/extract", { method: "POST", headers: hdr(keyId), body: JSON.stringify(body) });

let ctx: WpTestContext;
let app: Hono<WpEnv>;

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
});

after(async () => {
  await ctx.close();
});

describe("POST /wp/doc/extract (S99-P36)", () => {
  it("đuôi không hỗ trợ ⇒ 422; thân sai contract ⇒ 400; tải thất bại (URL không public/không nối được) ⇒ 502 download_failed", async () => {
    assert.equal((await post({ contract: "doc-extract@1", url: "https://site.test/f.epub", ext: "epub" })).status, 422);
    assert.equal((await post({ url: "https://site.test/f.pdf", ext: "pdf" })).status, 400);
    const res = await post({ contract: "doc-extract@1", url: "https://127.0.0.1:1/f.pdf", ext: "pdf" });
    assert.equal(res.status, 502);
    assert.equal((await json(res)).code, "download_failed");
  });

  it("DOC_EXTRACT_ENABLED=off ⇒ 404 doc_extract_off", async () => {
    process.env.DOC_EXTRACT_ENABLED = "off";
    try {
      const res = await post({ contract: "doc-extract@1", url: "https://site.test/f.pdf", ext: "pdf" });
      assert.equal(res.status, 404);
      assert.equal((await json(res)).code, "doc_extract_off");
    } finally {
      delete process.env.DOC_EXTRACT_ENABLED;
    }
  });
});
