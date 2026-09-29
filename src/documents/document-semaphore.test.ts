import assert from "node:assert/strict";
import { after, before, describe, it, mock } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/** 1a-8 · semaphore + timeout dựng tài liệu (chạy trong tiến trình). */
let dataDir: string;
let ds: typeof import("./document-semaphore.js");

before(async () => {
  dataDir = setupTestEnv({ DOCUMENT_RENDER_CONCURRENCY: "2", DOCUMENT_RENDER_TIMEOUT_MS: "5000" });
  ds = await import("./document-semaphore.js");
});

after(async () => {
  const { closeDatabase } = await import("../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

const tick = () => new Promise((r) => setImmediate(r));
type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
const deferred = <T>(): Deferred<T> => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe("withDocumentSemaphore", () => {
  it("tối đa DOCUMENT_RENDER_CONCURRENCY việc chạy đồng thời, việc thứ ba xếp hàng rồi chạy khi có suất", async () => {
    const d1 = deferred<string>();
    const d2 = deferred<string>();
    const d3 = deferred<string>();
    let started3 = false;
    const p1 = ds.withDocumentSemaphore(() => d1.promise);
    const p2 = ds.withDocumentSemaphore(() => d2.promise);
    const p3 = ds.withDocumentSemaphore(() => {
      started3 = true;
      return d3.promise;
    });
    await tick();
    assert.deepEqual(ds.documentSemaphoreSnapshot(), { active: 2, queued: 1 });
    assert.equal(started3, false);
    d1.resolve("a");
    assert.equal(await p1, "a");
    await tick();
    assert.equal(started3, true);
    assert.deepEqual(ds.documentSemaphoreSnapshot(), { active: 2, queued: 0 });
    d2.resolve("b");
    d3.resolve("c");
    assert.deepEqual(await Promise.all([p2, p3]), ["b", "c"]);
    assert.deepEqual(ds.documentSemaphoreSnapshot(), { active: 0, queued: 0 });
  });

  it("việc ném lỗi vẫn nhả suất, lỗi truyền ra ngoài", async () => {
    await assert.rejects(
      ds.withDocumentSemaphore(async () => {
        throw new Error("docx hỏng");
      }),
      /docx hỏng/,
    );
    assert.deepEqual(ds.documentSemaphoreSnapshot(), { active: 0, queued: 0 });
  });

  it("quá DOCUMENT_RENDER_TIMEOUT_MS ⇒ DocumentRenderTimeoutError, suất được nhả cho việc chờ", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const treo = deferred<never>();
      const p = ds.withDocumentSemaphore(() => treo.promise);
      const p2 = ds.withDocumentSemaphore(() => treo.promise);
      let started3 = false;
      const p3 = ds.withDocumentSemaphore(async () => {
        started3 = true;
        return "xong";
      });
      await tick();
      assert.deepEqual(ds.documentSemaphoreSnapshot(), { active: 2, queued: 1 });
      mock.timers.tick(4_999);
      await tick();
      assert.equal(started3, false);
      mock.timers.tick(1);
      await assert.rejects(p, (err: unknown) => err instanceof ds.DocumentRenderTimeoutError && err.name === "DocumentRenderTimeoutError" && /5000 ms/.test(err.message));
      await assert.rejects(p2, ds.DocumentRenderTimeoutError);
      await tick();
      assert.equal(started3, true);
      assert.equal(await p3, "xong");
      assert.deepEqual(ds.documentSemaphoreSnapshot(), { active: 0, queued: 0 });
      treo.resolve(undefined as never);
    } finally {
      mock.timers.reset();
    }
  });
});
