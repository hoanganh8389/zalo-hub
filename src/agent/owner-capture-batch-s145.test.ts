/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-27 09:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B6 — owner capture by batch (fixture contracts/fixtures/s145/owner-capture.batch.json): ONE outbox event per batch
// with items[N] (photos too), batch_ref CB-xxxxxx stable on replay, per-item keys unchanged, overflow = messages the batcher cap dropped; replay ⇒ 0 new rows; flag off ⇒ old path.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";

let dataDir: string;
let oc: typeof import("./owner-capture.js");
let db: typeof import("../db/index.js");

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "test-secret" });
  oc = await import("./owner-capture.js");
  db = await import("../db/index.js");
});
after(async () => {
  await (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

const fixture = JSON.parse(readFileSync(fileURLToPath(new URL("../../contracts/fixtures/s145/owner-capture.batch.json", import.meta.url)), "utf8")) as {
  event: { kind: string; origin: string; batch_ref: string; batch_total: number; overflow: number; items: { i: number; key: string; message_id: string; kind: string; url: string; name: string }[] };
};

const TENANT = 123;
const ACC = "1711111111111";
/** the fixture's three messages as the batcher hands them over */
const batchOf = (): ParsedMessage[] =>
  fixture.event.items.map(
    (it) =>
      ({
        msgId: it.message_id,
        threadId: "uid-owner",
        isSelf: false,
        text: "",
        images: it.kind === "image" ? [{ url: it.url }] : [],
        ...(it.kind === "file" ? { documentUrl: it.url, documentFileName: it.name } : {}),
      }) as unknown as ParsedMessage,
  );
const target = { tenantId: TENANT, accountId: ACC, userHash: "h-owner", traceId: "t-1" };
const rows = async (): Promise<Record<string, unknown>[]> =>
  (await db.getDb().all<{ payload: string }>("SELECT payload FROM outbox WHERE tenant_id = ? AND account_id = ? AND event = 'owner_capture' ORDER BY id", [TENANT, ACC])).map((r) => JSON.parse(r.payload) as Record<string, unknown>);

describe("PHASE-0.145 S145-B6 owner capture by batch", () => {
  it("batchCaptureEvent matches the fixture: items[N] in order with i / key / message_id / kind / url / name, old fields kept, batch_ref CB-6hex", () => {
    const ev = oc.batchCaptureEvent(target, batchOf(), new Date("2026-10-27T14:00:00Z"), 0)!;
    assert.ok(ev);
    assert.equal(ev.kind, fixture.event.kind);
    assert.equal(ev.origin, fixture.event.origin);
    assert.match(ev.batch_ref ?? "", /^CB-[0-9a-f]{6}$/);
    assert.equal(ev.batch_total, fixture.event.batch_total);
    assert.equal(ev.overflow, 0);
    assert.equal(ev.items.length, fixture.event.items.length);
    for (const [n, want] of fixture.event.items.entries()) {
      const got = ev.items[n] as Record<string, unknown>;
      for (const k of ["i", "key", "message_id", "kind", "url"] as const) assert.equal(got[k], want[k], `items[${n}].${k}`);
      // a Zalo photo carries no file name (the parser keeps only its URL) ⇒ "" and the site names it, as before; a file keeps its own name
      assert.equal(got.name, want.kind === "image" ? "" : want.name, `items[${n}].name`);
      assert.equal(got.msg_id, want.message_id, "old field msg_id kept for a site without batch support");
      assert.equal(got.file_name, got.name);
    }
    assert.equal(ev.idempotency_key, fixture.event.items[0]!.key, "event key = first item key ⇒ a replay is the same row");
    assert.equal(oc.captureBatchRef(ACC, batchOf()), ev.batch_ref, "stable for the same batch");
    assert.notEqual(oc.captureBatchRef(ACC, batchOf().slice(1)), ev.batch_ref, "another first message ⇒ another batch");
    assert.equal(oc.batchCaptureEvent(target, [{ msgId: "x", isSelf: false, images: [], text: "hi" } as unknown as ParsedMessage], new Date()), null, "no attachment ⇒ no event");
  });

  it("one outbox row for the batch; replay enqueues 0 new rows; overflow is carried", async () => {
    const first = await oc.captureOwnerFilesDetailed(target, batchOf(), new Date("2026-10-27T14:00:00Z"), { batch: true, overflow: 2 });
    assert.deepEqual(first, { queued: 3, duplicate: 0, failed: 0 });
    const replay = await oc.captureOwnerFilesDetailed(target, batchOf(), new Date("2026-10-27T14:05:00Z"), { batch: true, overflow: 2 });
    assert.deepEqual(replay, { queued: 0, duplicate: 3, failed: 0 });
    const r = await rows();
    assert.equal(r.length, 1, "ONE row for the whole batch, none added by the replay");
    assert.equal(r[0]!.overflow, 2);
    assert.equal((r[0]!.items as unknown[]).length, 3);
  });

  it("flag off ⇒ the old path: one row per attachment, items[1] each", async () => {
    const t2 = { ...target, accountId: "acc-old" };
    const res = await oc.captureOwnerFilesDetailed(t2, batchOf(), new Date("2026-10-27T14:00:00Z"), { batch: false });
    assert.deepEqual(res, { queued: 3, duplicate: 0, failed: 0 });
    const old = (await db.getDb().all<{ payload: string }>("SELECT payload FROM outbox WHERE account_id = 'acc-old'")).map((x) => JSON.parse(x.payload) as { items: unknown[]; batch_ref?: string });
    assert.equal(old.length, 3);
    assert.ok(old.every((o) => o.items.length === 1 && o.batch_ref === undefined));
  });

  it("the batcher tells how many messages its cap dropped from THIS batch (batchOverflowOf); a normal batch ⇒ 0", async () => {
    const mb = await import("../middleware/message-batcher.js");
    const seen: number[] = [];
    const done = new Promise<void>((res) => {
      const handler = async (b: ParsedMessage[]): Promise<void> => {
        seen.push(b.length, mb.batchOverflowOf(b));
        res();
      };
      for (let n = 0; n < mb.TRAN_TIN_DON + 3; n++) mb.enqueueMessage("acc-ov:t1", { msgId: `m${n}`, threadId: "t1", accountId: "acc-ov", isSelf: false, images: [], text: `x${n}` } as unknown as ParsedMessage, handler, 5, 0);
    });
    await done;
    assert.deepEqual(seen, [mb.TRAN_TIN_DON, 3]);
    assert.equal(mb.batchOverflowOf(batchOf()), 0);
  });

  it("captureAckReply: one sentence for the batch, photos included; overflow said honestly; no extras ⇒ unchanged text", () => {
    const r = oc.captureAckReply(["hop-dong-chau-au.docx"], "Ghi chú ngày 27/10/2026", { images: 2, overflow: 1 });
    assert.match(r.split("\n")[0]!, /^📥 \*\*Đã nhận\*\* «hop-dong-chau-au\.docx» và 2 ảnh \(còn 1 tin em chưa nhận kịp, Boss gửi lại giúp em\)$/);
    assert.match(oc.captureAckReply([], "", { images: 3 }), /^📥 \*\*Đã nhận\*\* 3 ảnh\n/);
    assert.equal(oc.captureAckReply(["a.docx"], "S"), oc.captureAckReply(["a.docx"], "S", {}));
  });
});
