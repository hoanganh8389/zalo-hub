/**
 * Bizcity Central Brain - test dòng neo workflow của site trên đồng hồ cell (PHASE-0.95 S95-W1…W3, D95-21, doc 80).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-09 09:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-W2/W3 — DB thật (SQLite tạm): nhận thư 1.3.0 · gỡ dấu · lượt job_due · lỗi ⇒ tin + error
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { cidDir } from "../../contracts/checksum.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { ChannelJobDueInbound, ChannelJobUpsertInbound } from "../agent/channel-turn.js";

type Json = Record<string, any>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(cidDir(), `${name}.json`), "utf8")) as Json;

const KEY = 7;
const OWNER = "aa11".repeat(16);
const NUM = "acc_0948651355";
const OWNER_UID = "uid-owner-b";
const NOW = new Date("2026-10-09T13:00:00Z");

let dataDir: string;
let intake: typeof import("./site-job-intake.js");
let store: typeof import("./scheduled-job-store.js");
let wf: typeof import("./site-workflow-job.js");
let runLog: typeof import("./job-run-log-store.js");
let channelTurn: typeof import("../agent/channel-turn.js");
let accounts: typeof import("../config/account-store.js");
let database: typeof import("../conversation/database.js");

const deps = { now: NOW, isRunning: () => false, minIntervalMinutes: 30 };

function letter(job: Json = {}, over: Json = {}): ChannelJobUpsertInbound {
  const base = structuredClone(fx("channel-inbound.job-upsert.workflow").request) as Json;
  return channelTurn.channelJobUpsertInboundSchema.parse({ ...base, ...over, job: { ...base.job, ...job } });
}

before(async () => {
  dataDir = setupTestEnv();
  intake = await import("./site-job-intake.js");
  store = await import("./scheduled-job-store.js");
  wf = await import("./site-workflow-job.js");
  runLog = await import("./job-run-log-store.js");
  channelTurn = await import("../agent/channel-turn.js");
  accounts = await import("../config/account-store.js");
  database = await import("../conversation/database.js");
  await accounts.createAccount({ id: NUM, label: NUM, tenantId: KEY });
  await accounts.updateAccount(NUM, {
    ownerUserId: OWNER_UID,
    ownerAgent: {
      enabled: true,
      principal: { userHash: OWNER, modes: ["notebook", "automation"], uidVerifiedAt: null },
      capture: { files: false, remember: false },
      ownerKnowledgeRef: "",
      staff: [],
    } as never,
  });
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("channel-inbound@1.3.0 job_upsert (workflow anchor)", () => {
  it("fixture parses; publish_scenario without workflow_id and a workflow with kind message are invalid", () => {
    const f = fx("channel-inbound.job-upsert.workflow");
    assert.equal(f.request.contract, "channel-inbound@1.3.0");
    assert.ok(letter().job.workflow_id === 88);
    for (const bad of Object.values(f.invalid_examples) as Json[]) {
      const r = channelTurn.channelJobUpsertInboundSchema.safeParse({ ...f.request, job: bad });
      assert.equal(r.success, false, JSON.stringify(bad));
    }
  });

  it("intake keeps workflow_id + publish_scenario on the job (kind agent, cron 08:00 VN = 01:00 UTC)", async () => {
    const ack = await intake.bizcityIntakeSiteJob(letter(), KEY, deps);
    assert.equal(ack.status, "accepted");
    assert.equal(ack.next_run_at, "2026-10-10T01:00:00.000Z");
    const job = (await store.getJobUnscoped(ack.job_id!))!;
    assert.deepEqual([job.origin, job.kind, job.cronExpr, job.workflowId, job.publishScenario, job.threadId], ["site", "agent", "0 8 * * *", 88, "web_post", OWNER_UID]);
    assert.equal(wf.bizcityIsWorkflowAnchorJob(job), true);
  });

  it("rev 2 without workflow_id clears the mark (the row stopped being a workflow anchor)", async () => {
    const id = (await store.bizcityGetJobBySiteEvent(KEY, 5120))!.id;
    const base = fx("channel-inbound.job-upsert.workflow").request.job as Json;
    const plain = { ...base, rev: 2 } as Json;
    delete plain.workflow_id;
    delete plain.publish_scenario;
    const raw = { ...fx("channel-inbound.job-upsert.workflow").request, idem: "schj_1_5120_2", job: plain };
    await intake.bizcityIntakeSiteJob(channelTurn.channelJobUpsertInboundSchema.parse(raw), KEY, deps);
    const job = (await store.getJobUnscoped(id))!;
    assert.deepEqual([job.workflowId, job.publishScenario], [null, null]);
    assert.equal(wf.bizcityIsWorkflowAnchorJob(job), false);
    // put it back for the next tests
    await intake.bizcityIntakeSiteJob(letter({ rev: 3 }, { idem: "schj_1_5120_3" }), KEY, deps);
    assert.equal((await store.getJobUnscoped(id))!.workflowId, 88);
  });
});

describe("bizcityRunWorkflowJob", () => {
  it("builds the job_due letter the owner turn reads: instruction = job text, publish_scenario, workflow_id, cell run id", async () => {
    const job = (await store.bizcityGetJobBySiteEvent(KEY, 5120))!;
    const l = wf.bizcityWorkflowJobDueLetter(job, KEY, 41);
    assert.deepEqual(
      [l.kind, l.job.event_type, l.job.event_id, l.job.publish_scenario, l.job.workflow_id, l.job.run_id, l.job.instruction],
      ["job_due", "automation_workflow", 5120, "web_post", 88, `cj.${job.id}.41`, job.payload],
    );
    // the letter is a valid job_due body (same schema as the route)
    assert.equal(channelTurn.channelJobDueSchema.safeParse(l.job).success, true);
  });

  it("turn fails ⇒ one failure message to the owner chat + run error (mirror shows failed); the turn saw the owner as recipient", async () => {
    const job = (await store.bizcityGetJobBySiteEvent(KEY, 5120))!;
    const account = (await accounts.getAccount(NUM))!;
    const runId = await runLog.openRun(job.id);
    const seen: { letter?: ChannelJobDueInbound; who?: string } = {};
    const sent: string[] = [];
    await wf.bizcityRunWorkflowJob(job, account, {} as never, { threadId: OWNER_UID } as never, runId, "Asia/Ho_Chi_Minh", { late: false, scheduledFor: job.nextRunAt!, now: NOW }, {
      runTurn: async (i) => {
        seen.letter = i.letter;
        seen.who = i.who.uid;
        return { ok: false, reason: "website không trả lời" };
      },
      sendFailure: async (_t, text) => {
        sent.push(text);
      },
    });
    assert.equal(seen.who, OWNER_UID);
    assert.equal(seen.letter?.job.publish_scenario, "web_post");
    assert.equal(sent.length, 1);
    assert.match(sent[0], /Việc theo lịch chưa làm được: website không trả lời/);
    const after = (await store.getJobUnscoped(job.id))!;
    assert.equal(after.lastStatus, "error");
    assert.equal(after.runCount, job.runCount + 1);
  });

  it("[SILENT] ⇒ run silent, nothing sent", async () => {
    const job = (await store.bizcityGetJobBySiteEvent(KEY, 5120))!;
    const account = (await accounts.getAccount(NUM))!;
    const runId = await runLog.openRun(job.id);
    let sends = 0;
    await wf.bizcityRunWorkflowJob(job, account, {} as never, { threadId: OWNER_UID } as never, runId, "Asia/Ho_Chi_Minh", { late: false, scheduledFor: job.nextRunAt!, now: NOW }, {
      runTurn: async () => ({ ok: true, text: "[SILENT]" }),
      sendFailure: async () => {
        sends++;
      },
    });
    assert.equal(sends, 0);
    assert.equal((await store.getJobUnscoped(job.id))!.lastStatus, "silent");
  });

  it("a thread that is no longer the owner's ⇒ no turn, run error", async () => {
    const job = { ...(await store.bizcityGetJobBySiteEvent(KEY, 5120))!, threadId: "uid-stranger" };
    const account = (await accounts.getAccount(NUM))!;
    const runId = await runLog.openRun(job.id);
    let turns = 0;
    await wf.bizcityRunWorkflowJob(job, account, {} as never, {} as never, runId, "Asia/Ho_Chi_Minh", { late: false, scheduledFor: job.nextRunAt ?? "", now: NOW }, {
      runTurn: async () => {
        turns++;
        return { ok: true, text: "x" };
      },
    });
    assert.equal(turns, 0);
    assert.equal((await store.getJobUnscoped(job.id))!.lastStatus, "error");
  });
});
