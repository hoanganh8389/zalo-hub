import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runApifyActor } from "./apify-client.js";

describe("runApifyActor", () => {
  it("gọi đúng endpoint đồng bộ, trả về mảng dataset item", async () => {
    const calls: string[] = [];
    const fetchFn = (async (url: Parameters<typeof fetch>[0]) => {
      calls.push(String(url));
      return new Response(JSON.stringify([{ id: 1 }, { id: 2 }]), {
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;

    const items = await runApifyActor("apify/facebook-pages-scraper", { startUrls: [{ url: "https://x" }] }, "tok-123", fetchFn);
    assert.deepEqual(items, [{ id: 1 }, { id: 2 }]);
    assert.match(calls[0]!, /run-sync-get-dataset-items/);
    assert.match(calls[0]!, /token=tok-123/);
  });

  it("HTTP lỗi thì ném lỗi có chứa mã trạng thái và mảnh body", async () => {
    const fetchFn = (async () => new Response("actor not found", { status: 404 })) as unknown as typeof fetch;
    await assert.rejects(runApifyActor("actor/khong-ton-tai", {}, "tok", fetchFn), /404/);
  });

  it("dataset rỗng trả mảng rỗng, không throw", async () => {
    const fetchFn = (async () => new Response("[]", { headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
    assert.deepEqual(await runApifyActor("a", {}, "t", fetchFn), []);
  });
});
