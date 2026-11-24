/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-11-23 09:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K10 — the cell tells the site which "always" skills it holds, and pulls them again right after an invalidate.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let g: typeof import("./guru-context-client.js");

const profile = (standing: unknown[]) => ({
  contract: "bizcity-guru-context/1.2",
  guru: { ref: "guru:17", etag: "e" + standing.length },
  instruction: { source: "guru", text: "Bạn là trợ lý của Shop A." },
  standing,
});
let body: unknown = profile([]);
const fakeFetch = (async () => new Response(JSON.stringify(body), { status: 200 })) as typeof fetch;

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "s", CELL_ID: "zh-test-1", HUB_BASE_URL: "http://hub.test/wp-json/bizcity/v1" });
  g = await import("./guru-context-client.js");
});
after(() => cleanupTestEnv(dataDir));
beforeEach(() => g.resetGuruContextCache());

describe("standingHeld + cachedGuruKeys (S153-K10)", () => {
  it("nothing cached ⇒ held:false (the next message pulls a fresh profile)", () => {
    assert.deepEqual(g.standingHeld(7, "100001"), { held: false, items: [], at: "" });
  });

  it("a cached profile ⇒ its standing names + versions, never the text", async () => {
    body = profile([{ name: "bao-gia", text: "Báo giá theo bảng giá.", version: 3 }, { name: "xung-ho-giong-dieu", text: "Xưng em.", version: 1 }, { name: "BAD NAME", text: "x" }]);
    await g.getGuruProfile(7, "100001", "guru:17", { fetch: fakeFetch });
    const h = g.standingHeld(7, "100001");
    assert.equal(h.held, true);
    assert.deepEqual(h.items, [{ name: "bao-gia", version: 3 }, { name: "xung-ho-giong-dieu", version: 1 }]);
    assert.doesNotMatch(JSON.stringify(h), /Báo giá theo/);
    assert.deepEqual(g.standingHeld(8, "100001").held, false, "another key never sees it");
    assert.deepEqual(g.standingHeld(7, "100002").held, false, "another number never sees it");
  });

  it("cachedGuruKeys lists the numbers holding those refs (all refs when empty)", async () => {
    await g.getGuruProfile(7, "100001", "guru:17", { fetch: fakeFetch });
    await g.getGuruProfile(7, "100002", "guru:9", { fetch: fakeFetch });
    await g.getGuruProfile(8, "100003", "guru:17", { fetch: fakeFetch });
    assert.deepEqual(g.cachedGuruKeys(7, ["guru:17"]), [{ accountId: "100001", ref: "guru:17" }]);
    assert.equal(g.cachedGuruKeys(7, []).length, 2);
  });
});
