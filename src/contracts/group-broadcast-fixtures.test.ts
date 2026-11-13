/* eslint-disable @typescript-eslint/no-explicit-any */
// [2026-10-28 07:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B1/L5 — fixture cross-boundary `group-broadcast@1` (contracts/fixtures/group-broadcast/):
// thư job_upsert kind broadcast · gói dạng dây · route /wp/brain/broadcast/*. Site (CrmAnnounceS146Test) đọc CÙNG file. Fixture lệch mã ⇒ đỏ.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import type { API } from "zca-js";
import { computeChecksums, diffChecksums, groupBroadcastDir, listFixtureFiles, readChecksumManifest } from "../../contracts/checksum.js";
import { bootWpTest, createTenantAccount, hdr, json, type WpTestContext } from "../wp-surface/wp-test-harness.js";
import type { WpEnv } from "../wp-surface/middleware.js";

const DIR = groupBroadcastDir();
const fx = (name: string): any => JSON.parse(fs.readFileSync(path.join(DIR, name), "utf8"));

const FORBIDDEN = ["role", "tenant_id", "person_id", "user_hash", "wp_user_id", "principal"];
function keysDeep(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) v.forEach((x) => keysDeep(x, out));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) (out.push(k), keysDeep(x, out));
  return out;
}
type Shape = "string" | "number" | "boolean" | "null" | "array" | "object" | "undefined";
function shapeOf(v: unknown): Shape {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  const t = typeof v;
  return t === "string" || t === "number" || t === "boolean" || t === "undefined" ? t : "object";
}
/** cùng tập khoá + kiểu (null trong fixture = nullable: chỉ đòi khoá) - đệ quy vào phần tử đầu của mảng */
function assertSameShape(actual: unknown, expected: unknown, p = "$"): void {
  if (expected === null || actual === null) return;
  assert.equal(shapeOf(actual), shapeOf(expected), `${p}: kiểu lệch`);
  if (shapeOf(expected) === "object") {
    const a = actual as Record<string, unknown>;
    const e = expected as Record<string, unknown>;
    assert.deepEqual(Object.keys(a).sort(), Object.keys(e).sort(), `${p}: tập khoá lệch`);
    for (const k of Object.keys(e)) assertSameShape(a[k], e[k], `${p}.${k}`);
  } else if (shapeOf(expected) === "array" && (expected as unknown[]).length > 0 && (actual as unknown[]).length > 0) {
    assertSameShape((actual as unknown[])[0], (expected as unknown[])[0], `${p}[0]`);
  }
}

describe("group-broadcast@1 - fixture ⇄ schema cell (thuần)", () => {
  let channelTurn: typeof import("../agent/channel-turn.js");
  let packMod: typeof import("../broadcast/broadcast-pack.js");
  let schedMod: typeof import("../broadcast/broadcast-schedule.js");
  let ctx: WpTestContext;

  before(async () => {
    ctx = await bootWpTest({ GROUP_BROADCAST: "true" }); // dựng env hợp lệ trước khi import mã cell
    channelTurn = await import("../agent/channel-turn.js");
    packMod = await import("../broadcast/broadcast-pack.js");
    schedMod = await import("../broadcast/broadcast-schedule.js");
  });
  after(async () => {
    await ctx.close();
  });

  it("CHECKSUMS khớp file", () => {
    const manifest = readChecksumManifest(DIR);
    assert.ok(manifest, "thiếu CHECKSUMS.json");
    assert.deepEqual(diffChecksums(manifest!, computeChecksums(DIR, listFixtureFiles(DIR))), []);
  });

  for (const name of ["job-upsert.daily.json", "job-upsert.now.json", "job-upsert.cancel.json", "job-upsert.pause.json", "job-upsert.run-now.json"]) {
    it(`${name}: thư qua channelJobUpsertInboundSchema, không khoá cấm ở bất kỳ độ sâu`, () => {
      const f = fx(name);
      const r = channelTurn.channelJobUpsertInboundSchema.safeParse(f.request);
      assert.ok(r.success, r.success ? "" : JSON.stringify(r.error.issues));
      assert.deepEqual(keysDeep(f.request).filter((k) => FORBIDDEN.includes(k)), []);
      assert.deepEqual(f.forbidden_in_request, FORBIDDEN);
      assert.equal(f.request.job.kind, "broadcast");
      assert.equal(f.request.thread_key, `bc:${f.request.job.broadcast.broadcast_ref}`);
    });
  }

  it("pause / run_now mang nonce trong idem; upsert / cancel xác định theo rev", () => {
    assert.match(fx("job-upsert.pause.json").request.idem, /_pause_[a-z0-9]+$/);
    assert.match(fx("job-upsert.run-now.json").request.idem, /_run_now_[a-z0-9]+$/);
    assert.equal(fx("job-upsert.daily.json").request.idem, "bcj_3_7_3_upsert");
    assert.equal(fx("job-upsert.cancel.json").request.idem, "bcj_3_7_3_cancel");
  });

  it("pack.json và gói trong thư: broadcastPackFromWire ⇒ camelCase, khớp nhau", () => {
    const pack = fx("pack.json").response.pack;
    const r = packMod.broadcastPackFromWire(pack);
    assert.ok(r.ok, r.ok ? "" : r.error);
    if (!r.ok) return;
    assert.equal(r.pack.broadcastRef, "BC-2f81a0");
    assert.equal(r.pack.accountId, "100001");
    assert.equal(r.pack.recipients.length, 2);
    assert.equal(r.pack.recipients[0]!.convRef, "11");
    assert.equal(r.pack.attachments.length, 2);
    assert.deepEqual(fx("job-upsert.daily.json").request.job.broadcast.pack, pack);
    const now = packMod.broadcastPackFromWire(fx("job-upsert.now.json").request.job.broadcast.pack);
    assert.ok(now.ok);
  });

  it("schedule trong thư: broadcastScheduleSchema + ánh xạ ra dòng lịch (daily, now)", () => {
    const daily = packMod.broadcastScheduleSchema.parse(fx("job-upsert.daily.json").request.job.broadcast.schedule);
    assert.equal(daily.mode, "daily");
    const rows = schedMod.bizcityBroadcastRowsOf(daily, { now: new Date("2026-10-28T00:00:00Z"), timeZone: "Asia/Ho_Chi_Minh", minIntervalMinutes: 5 });
    assert.ok(rows.ok, rows.ok ? "" : rows.error);
    assert.equal(packMod.broadcastScheduleSchema.parse(fx("job-upsert.now.json").request.job.broadcast.schedule).mode, "now");
  });

  it("run_ref: BR- + 10 hex, cùng giờ hẹn ⇒ cùng run", () => {
    const a = packMod.scheduledRunRef("BC-2f81a0", "2026-10-29T01:30:00.000Z");
    assert.match(a, /^BR-[0-9a-f]{10}$/);
    assert.equal(a, packMod.scheduledRunRef("BC-2f81a0", "2026-10-29T01:30:00.000Z"));
  });
});

describe("group-broadcast@1 - fixture ⇄ route /wp/brain/broadcast/* của cell", () => {
  const KEY = 1460;
  const UID0 = "880000000000000011";
  const UID1 = "880000000000000012";
  let ctx: WpTestContext;
  let app: Hono<WpEnv>;
  let id: string;
  let runRef: string;

  before(async () => {
    ctx = await bootWpTest({ GROUP_BROADCAST: "true" });
    app = ctx.app;
    id = await createTenantAccount(app, KEY, "Số fixture", "acc-gb-fx");
    const runner = await import("../broadcast/broadcast-runner.js");
    const pack = {
      contract: "group-broadcast@1" as const,
      broadcastRef: "BC-2f81a0",
      rev: 3,
      accountId: id,
      title: "Bảng giá tuần",
      variants: ["Chào {ten_nhom}"],
      attachments: [],
      recipients: [
        { threadId: UID0, kind: "group" as const, display: "Nhóm A", convRef: "11" },
        { threadId: UID1, kind: "user" as const, display: "Chị Lan", convRef: "12" },
      ],
    };
    let n = 0;
    const r = await runner.runBroadcastNow(
      { tenantId: KEY, ownerUserRef: "a".repeat(64), pack, runRef: "BR-0b0b0b0b0b" },
      {
        getApi: () => ({}) as unknown as API,
        delay: async () => undefined,
        membership: async () => async () => null,
        notify: async () => undefined,
        deliver: async () => (++n === 1 ? { ok: true, deliveredText: "ok", sentParts: 1 } : { ok: false, block: "unknown_thread", reason: "" }),
      },
    );
    runRef = r.runRef;
  });
  after(async () => {
    await ctx.close();
  });

  it("runs: cùng tập khoá + kiểu với brain.runs.json, không thread_id", async () => {
    const b: any = await json(await app.request(`/wp/brain/broadcast/runs?accountId=${id}&broadcast_ref=BC-2f81a0`, { headers: hdr(KEY) }));
    assertSameShape(b, fx("brain.runs.json").response);
    assert.doesNotMatch(JSON.stringify(b), /thread_id/);
  });

  it("run-detail: cùng tập khoá + kiểu với brain.run-detail.json, không uid thật", async () => {
    const b: any = await json(await app.request(`/wp/brain/broadcast/runs/${runRef}?accountId=${id}`, { headers: hdr(KEY) }));
    assertSameShape(b, fx("brain.run-detail.json").response);
    assert.doesNotMatch(JSON.stringify(b), new RegExp(`${UID0}|${UID1}|thread_id`));
    assert.deepEqual(b.items.map((x: any) => x.status), ["ok", "skipped"]);
  });

  it("control: lần chạy đã xong ⇒ lỗi 409 broadcast_invalid_state đúng bốn trường; run trong response = run của runs", async () => {
    const res = await app.request(`/wp/brain/broadcast/runs/${runRef}/control?accountId=${id}`, { method: "POST", headers: hdr(KEY), body: JSON.stringify({ op: "pause" }) });
    const f = fx("brain.control.json");
    assert.equal(res.status, f.errors.invalid_state.status);
    const b: any = await json(res);
    assert.equal(b.code, f.errors.invalid_state.code);
    for (const k of ["code", "message", "hint", "help_code"]) assert.ok(typeof b[k] === "string" && b[k], `thiếu ${k}`);
    assertSameShape(f.response.run, fx("brain.runs.json").response.items[0]);
    assertSameShape(f.response_retry_failed.run, fx("brain.runs.json").response.items[0]);
    const bad = await app.request(`/wp/brain/broadcast/runs/${runRef}/control?accountId=${id}`, { method: "POST", headers: hdr(KEY), body: JSON.stringify({ op: "nuke" }) });
    assert.equal(bad.status, f.errors.invalid_param.status);
    assert.equal(((await json(bad)) as any).code, f.errors.invalid_param.code);
    const none = await app.request(`/wp/brain/broadcast/runs/BR-ffffffffff/control?accountId=${id}`, { method: "POST", headers: hdr(KEY), body: JSON.stringify({ op: "pause" }) });
    assert.equal(none.status, f.errors.not_found.status);
    assert.equal(((await json(none)) as any).code, f.errors.not_found.code);
  });

  it("schedules: khoá của một mục khớp brain.schedules.json (kiểu trả của listBroadcastSchedules)", () => {
    const item = fx("brain.schedules.json").response.items[0];
    assert.deepEqual(Object.keys(item).sort(), ["broadcast_ref", "enabled", "last_run_ref", "next_run_at", "paused", "rev", "run_count"]);
  });
});
