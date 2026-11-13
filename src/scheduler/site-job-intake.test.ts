/**
 * Bizcity Central Brain - test nhận lịch Lịch site (job_upsert) thành job của cell (PHASE-0.92 S92-SC-10, doc 71 §4.3).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-06 11:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-10 — DB thật (SQLite tạm): tạo · idem · rev · cancel · người nhận · trần · cron dày
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { cidDir } from "../../contracts/checksum.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { ChannelJobUpsertInbound } from "../agent/channel-turn.js";
import type { SiteJobIntakeDeps } from "./site-job-intake.js";
import type { JobChange } from "./scheduled-job-events.js";

type Json = Record<string, any>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(cidDir(), `${name}.json`), "utf8")) as Json;

const KEY = 7;
const OWNER = "aa11".repeat(16);
const STAFF = "bb22".repeat(16);
const NOBODY = "cc33".repeat(16);
const NUM_A = "acc_0901000001";
const NUM_B = "acc_0948651355";
const NOW = new Date("2026-10-06T08:00:00Z");

let dataDir: string;
let intake: typeof import("./site-job-intake.js");
let store: typeof import("./scheduled-job-store.js");
let channelTurn: typeof import("../agent/channel-turn.js");
let database: typeof import("../conversation/database.js");
const changes: JobChange[] = [];

const deps = (over: SiteJobIntakeDeps = {}): SiteJobIntakeDeps => ({ now: NOW, isRunning: () => false, minIntervalMinutes: 30, ...over });

/** thư theo fixture, đổi job/idem; qua đúng schema của route */
function letter(job: Json = {}, over: Json = {}): ChannelJobUpsertInbound {
  const base = structuredClone(fx("channel-inbound.job-upsert").request) as Json;
  return channelTurn.channelJobUpsertInboundSchema.parse({ ...base, ...over, job: { ...base.job, ...job } });
}
const cancel = (job: Json = {}, over: Json = {}): ChannelJobUpsertInbound => {
  const base = structuredClone(fx("channel-inbound.job-upsert.cancel").request) as Json;
  return channelTurn.channelJobUpsertInboundSchema.parse({ ...base, ...over, job: { ...base.job, ...job } });
};

async function refusal(p: Promise<unknown>): Promise<{ status: number; code: string }> {
  try {
    await p;
  } catch (err) {
    assert.ok(err instanceof intake.BizCitySiteJobRefusal, String(err));
    return { status: err.status, code: err.code };
  }
  assert.fail("mong một từ chối có mã");
}

before(async () => {
  dataDir = setupTestEnv();
  intake = await import("./site-job-intake.js");
  store = await import("./scheduled-job-store.js");
  channelTurn = await import("../agent/channel-turn.js");
  database = await import("../conversation/database.js");
  const accounts = await import("../config/account-store.js");
  const events = await import("./scheduled-job-events.js");
  events.onJobChange((c) => changes.push(c));
  for (const [id, ownerUid] of [[NUM_A, "uid-owner-a"], [NUM_B, "uid-owner-b"]] as const) {
    await accounts.createAccount({ id, label: id, tenantId: KEY });
    await accounts.updateAccount(id, {
      ownerUserId: ownerUid,
      ownerAgent: {
        enabled: true,
        principal: { userHash: OWNER, modes: ["notebook"], uidVerifiedAt: null },
        capture: { files: false, remember: false },
        ownerKnowledgeRef: "",
        staff: [{ uid: `uid-staff-${id}`, userHash: STAFF, modes: [], capture: { files: false, remember: false }, uidVerifiedAt: null }],
      } as never,
    });
  }
  // tenant khác cùng hash: không bao giờ được chọn
  await accounts.createAccount({ id: "acc_other_tenant", label: "x", tenantId: 8 });
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("bizcityIntakeSiteJob - upsert", () => {
  it("fixture ⇒ accepted (shape of expect.ack), job origin=site in the owner's 1-1 chat on number_ref, emitted upsert", async () => {
    const f = fx("channel-inbound.job-upsert");
    const n = changes.length;
    const ack = await intake.bizcityIntakeSiteJob(letter(), KEY, deps());
    assert.deepEqual(Object.keys(ack).sort(), Object.keys(f.expect.ack).sort());
    assert.equal(ack.status, "accepted");
    assert.equal(ack.next_run_at, "2026-10-07T01:45:00.000Z");
    const job = (await store.getJobUnscoped(ack.job_id!))!;
    assert.equal(job.origin, "site");
    assert.equal(job.siteEventId, 4464);
    assert.equal(job.siteRev, 1);
    assert.equal(job.accountId, NUM_B, "number_ref wins");
    assert.equal(job.threadId, "uid-owner-b");
    assert.equal(job.createdBy, "uid-owner-b");
    assert.equal(job.threadType, 0);
    assert.equal(job.kind, "message");
    assert.equal(job.payload, f.request.job.text);
    assert.equal(job.scheduleKind, "once");
    assert.equal(job.maxRuns, 1);
    assert.equal(job.enabled, true);
    assert.deepEqual(changes.slice(n), [{ kind: "upsert", id: job.id }]);
    assert.equal((await store.bizcityGetJobBySiteEvent(KEY, 4464))?.id, job.id);
    assert.equal(await store.bizcityGetJobBySiteEvent(8, 4464), undefined, "lookup is per tenant");
  });

  it("same idem again (new trace_id) ⇒ replay_ack (duplicate, same job_id); same idem + another body ⇒ duplicate too (cell keeps the first)", async () => {
    const f = fx("channel-inbound.job-upsert");
    const first = (await store.bizcityGetJobBySiteEvent(KEY, 4464))!;
    const again = await intake.bizcityIntakeSiteJob(letter({}, { trace_id: "schj.1.4464.1b" }), KEY, deps());
    assert.deepEqual(Object.keys(again).sort(), Object.keys(f.expect.replay_ack).sort());
    assert.deepEqual(again, { ok: true, kind: "job_upsert", status: "duplicate", job_id: first.id });
    const other = await intake.bizcityIntakeSiteJob(letter({ name: "Tên khác" }), KEY, deps());
    assert.equal(other.status, "duplicate");
    assert.equal(other.job_id, first.id);
    const sameRevNewIdem = await intake.bizcityIntakeSiteJob(letter({ name: "Tên khác" }, { idem: "schj_1_4464_1_x" }), KEY, deps());
    assert.equal(sameRevNewIdem.status, "duplicate");
    assert.equal((await store.getJobUnscoped(first.id))!.name, "Họp team marketing");
  });

  it("rev 2 ⇒ the same job is updated (name, text, time); rev 3 cron + kind agent carries the site timezone", async () => {
    const id = (await store.bizcityGetJobBySiteEvent(KEY, 4464))!.id;
    const a2 = await intake.bizcityIntakeSiteJob(letter({ rev: 2, name: "Họp dời", text: "Nhắc: họp dời 10:00", schedule: { kind: "once", run_at_utc: "2026-10-07T02:45:00Z" } }, { idem: "schj_1_4464_2u" }), KEY, deps());
    assert.deepEqual([a2.status, a2.job_id, a2.next_run_at], ["accepted", id, "2026-10-07T02:45:00.000Z"]);
    const j2 = (await store.getJobUnscoped(id))!;
    assert.deepEqual([j2.name, j2.payload, j2.siteRev], ["Họp dời", "Nhắc: họp dời 10:00", 2]);
    const cron = fx("channel-inbound.job-upsert").request_cron_example;
    const a3 = await intake.bizcityIntakeSiteJob(letter({ ...cron, site_event_id: 4464, rev: 3 }, { idem: "schj_1_4464_3" }), KEY, deps());
    assert.equal(a3.job_id, id);
    const j3 = (await store.getJobUnscoped(id))!;
    assert.deepEqual([j3.kind, j3.scheduleKind, j3.cronExpr, j3.timezone, j3.maxRuns, j3.enabled], ["agent", "cron", "0 20 * * *", "Asia/Ho_Chi_Minh", null, true]);
    // 20:00 giờ VN = 13:00 UTC
    assert.equal(a3.next_run_at, "2026-10-06T13:00:00.000Z");
  });

  // [2026-10-12 10:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 D100-25 owner-only — `target` (guest) từ site cũ: nhận thư, bỏ khoá, lịch vẫn gửi cho chủ
  it("legacy target.kind='guest' in the letter ⇒ accepted, target ignored (job has no target labels)", async () => {
    const r = await intake.bizcityIntakeSiteJob(letter({ site_event_id: 9001, target: { thread_ref: "guest-uid-1", kind: "guest" } }, { idem: "schj_9001_1" }), KEY, deps());
    assert.equal(r.status, "accepted");
    const j = (await store.getJobUnscoped(r.job_id!))!;
    assert.deepEqual([j.targetPlatform, j.targetChannelRef], [null, null]);
  });


  it("a lower rev ⇒ 409 stale_rev (expect.refusal_stale_rev) and the job is untouched", async () => {
    const f = fx("channel-inbound.job-upsert");
    const r = await refusal(intake.bizcityIntakeSiteJob(letter({ rev: 2, name: "cũ" }, { idem: "schj_1_4464_2_late" }), KEY, deps()));
    assert.deepEqual(r, f.expect.refusal_stale_rev);
    assert.equal((await store.bizcityGetJobBySiteEvent(KEY, 4464))!.siteRev, 3);
  });

  it("cancel ⇒ accepted with the job id, job disabled (row kept), mirror sees deleted; an older upsert arriving late is stale", async () => {
    const id = (await store.bizcityGetJobBySiteEvent(KEY, 4464))!.id;
    const n = changes.length;
    const ack = await intake.bizcityIntakeSiteJob(cancel({ rev: 4 }), KEY, deps());
    assert.deepEqual(Object.keys(ack).sort(), Object.keys(fx("channel-inbound.job-upsert.cancel").expect.ack).sort());
    assert.deepEqual(ack, { ok: true, kind: "job_upsert", status: "accepted", job_id: id });
    const j = (await store.getJobUnscoped(id))!;
    assert.deepEqual([j.enabled, j.nextRunAt, j.siteRev], [false, null, 4]);
    assert.equal(changes.slice(n).at(-1)?.kind, "deleted");
    const late = await refusal(intake.bizcityIntakeSiteJob(letter({ rev: 3 }, { idem: "schj_1_4464_3_late" }), KEY, deps()));
    assert.equal(late.code, "stale_rev");
    // rev 5 sau khi huỷ ⇒ bật lại đúng job đó
    const back = await intake.bizcityIntakeSiteJob(letter({ rev: 5 }, { idem: "schj_1_4464_5" }), KEY, deps());
    assert.equal(back.job_id, id);
    assert.equal((await store.getJobUnscoped(id))!.enabled, true);
  });

  it("cancel of an unknown site_event_id ⇒ accepted, job_id null", async () => {
    const ack = await intake.bizcityIntakeSiteJob(cancel({ site_event_id: 99999, rev: 1 }, { idem: "schj_1_99999_1" }), KEY, deps());
    assert.deepEqual(ack, { ok: true, kind: "job_upsert", status: "accepted", job_id: null });
  });
});

describe("bizcityIntakeSiteJob - recipient, cap, schedule", () => {
  it("hash of nobody ⇒ 409 owner_agent_not_found, claim released (a resend is processed again, not a duplicate)", async () => {
    const f = fx("channel-inbound.job-upsert");
    const l = letter({ site_event_id: 5001 }, { idem: "schj_1_5001_1", contact: { ...f.request.contact, platform_uid: NOBODY } });
    assert.deepEqual(await refusal(intake.bizcityIntakeSiteJob(l, KEY, deps())), f.expect.refusal_owner_agent_not_found);
    assert.equal((await refusal(intake.bizcityIntakeSiteJob(l, KEY, deps()))).code, "owner_agent_not_found");
    assert.equal(await store.bizcityGetJobBySiteEvent(KEY, 5001), undefined);
  });

  it("staff hash ⇒ the staff UID of the preferred number; number_ref gone ⇒ any number of the tenant", async () => {
    const f = fx("channel-inbound.job-upsert");
    const staff = await intake.bizcityIntakeSiteJob(letter({ site_event_id: 5002 }, { idem: "schj_1_5002_1", contact: { ...f.request.contact, platform_uid: STAFF } }), KEY, deps());
    const js = (await store.getJobUnscoped(staff.job_id!))!;
    assert.deepEqual([js.accountId, js.threadId, js.createdBy], [NUM_B, `uid-staff-${NUM_B}`, `uid-staff-${NUM_B}`]);
    const gone = await intake.bizcityIntakeSiteJob(letter({ site_event_id: 5003, number_ref: "acc_removed" }, { idem: "schj_1_5003_1" }), KEY, deps());
    assert.equal((await store.getJobUnscoped(gone.job_id!))!.threadId.startsWith("uid-owner-"), true);
  });

  it("thread cap reached ⇒ 409 job_cap_reached and nothing is stored", async () => {
    const r = await refusal(intake.bizcityIntakeSiteJob(letter({ site_event_id: 5004 }, { idem: "schj_1_5004_1" }), KEY, deps({ checkCap: async () => ({ ok: false, reason: "đủ 10 lịch" }) })));
    assert.deepEqual(r, { status: 409, code: "job_cap_reached" });
    assert.equal(await store.bizcityGetJobBySiteEvent(KEY, 5004), undefined);
  });

  it("cron denser than the minimum interval ⇒ 400 invalid_param", async () => {
    const r = await refusal(
      intake.bizcityIntakeSiteJob(letter({ site_event_id: 5005, schedule: { kind: "cron", expr: "*/5 * * * *", timezone: "Asia/Ho_Chi_Minh" } }, { idem: "schj_1_5005_1" }), KEY, deps()),
    );
    assert.deepEqual(r, { status: 400, code: "invalid_param" });
  });

  it("schema: upsert needs name/kind/text/schedule; cancel needs only op/site_event_id/rev; limits name 180 / text 2000", () => {
    const base = structuredClone(fx("channel-inbound.job-upsert").request) as Json;
    for (const k of fx("channel-inbound.job-upsert").required_in_job_when_upsert as string[]) {
      const b = structuredClone(base);
      delete b.job[k];
      assert.equal(channelTurn.channelJobUpsertInboundSchema.safeParse(b).success, false, k);
    }
    assert.equal(channelTurn.channelJobUpsertInboundSchema.safeParse(fx("channel-inbound.job-upsert.cancel").request).success, true);
    assert.equal(channelTurn.channelJobUpsertInboundSchema.safeParse({ ...base, job: { ...base.job, name: "x".repeat(181) } }).success, false);
    assert.equal(channelTurn.channelJobUpsertInboundSchema.safeParse({ ...base, job: { ...base.job, text: "x".repeat(2001) } }).success, false);
    assert.equal(channelTurn.channelJobUpsertInboundSchema.safeParse({ ...base, job: { ...base.job, rev: 0 } }).success, false);
  });
});
