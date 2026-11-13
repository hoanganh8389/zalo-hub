// @axis twin-agent-axis@1 seam SEAM-6
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import type { Hono } from "hono";
import { taaDir } from "../../../contracts/checksum.js";
import type { TurnAxis } from "../../agent/turn-axis.js";
import { bootWpTest, createTenantAccount, hdr, json, outboxRows, type WpTestContext } from "../wp-test-harness.js";
import type { WpEnv } from "../middleware.js";

/**
 * PHASE-0.87 BC-10 - `request_deep_analysis` queues ONE `deep-analysis-job@1.1.0` per call (retry ⇒ same job_id, nothing
 * new), only for an owner with mode `deep_analysis`; `POST /wp/deep-analysis/result` delivers the site's answer to the
 * 1-1 chat of the owner UID only, once per job_id, apology on failure, 409 when the owner changed.
 */

type Json = Record<string, any>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(taaDir(), `${name}.json`), "utf8")) as Json;

let ctx: WpTestContext;
let app: Hono<WpEnv>;
let tool: typeof import("../../agent/tools/owner-tools/request-deep-analysis-tool.js");
let failure: typeof import("../../agent/tools/tool-failure-result.js");

const KEY = 7;
const ACC = "100001";
const OWNER_UID = "1234567890123456789";
const HASH = fx("bundle.owner_agent").account.owner_agent.principal.user_hash as string;
const sends: { msg: unknown; threadId: string }[] = [];

const axis = (over: Partial<TurnAxis> = {}): TurnAxis => ({
  surface: "zalo_personal", role: "owner", modes: ["deep_analysis"], blocks: ["base", "owner_agent"], userHash: HASH, traceId: "trace-da-1",
  tenantId: KEY, accountId: ACC, capture: { files: true, remember: true }, anchorMsgId: "m", packsRead: [], captured: 0, rememberCalls: 0,
  ...over,
});
const call = (t: { execute?: unknown }, input: unknown) =>
  (t.execute as (i: unknown, o: unknown) => Promise<unknown>)(input, { toolCallId: "1", messages: [] });
const postResult = (body: unknown) => app.request("/wp/deep-analysis/result", { method: "POST", headers: hdr(KEY), body: JSON.stringify(body) });

before(async () => {
  ctx = await bootWpTest({ HUB_BASE_URL: "http://hub.test/wp-json/bizcity/v1", SCHEDULER_SEND_GAP_MS: "0" });
  app = ctx.app;
  await createTenantAccount(app, KEY, "Shop Hoa", ACC);
  const res = await app.request("/wp/config", {
    method: "PUT",
    headers: hdr(KEY),
    body: JSON.stringify({ contract: "zalo-hub-bridge/1.1", version: 1, key_id: KEY, accounts: [fx("bundle.owner_agent").account] }),
  });
  assert.equal(res.status, 200);
  (await import("../../brain-core/packs/sync.js")).stopPackSync();
  ctx.fake.setApi(ACC, {
    sendMessage: async (msg: unknown, threadId: string) => {
      sends.push({ msg, threadId });
      return { message: { msgId: `sent-${sends.length}` } };
    },
  });
  tool = await import("../../agent/tools/owner-tools/request-deep-analysis-tool.js");
  failure = await import("../../agent/tools/tool-failure-result.js");
});

after(async () => {
  await ctx.close();
});

beforeEach(() => {
  sends.length = 0;
});

describe("request_deep_analysis (BC-10)", () => {
  it("chủ có mode ⇒ một outbox deep_analysis_job đúng hợp đồng; lượt chạy lại cùng trace ⇒ cùng job_id, không thêm dòng", async () => {
    const r1 = String(await call(tool.createRequestDeepAnalysisTool({ axis: axis() }), { vertical: "astro", question: "Phân tích lá số tử vi của tôi tháng này" }));
    assert.match(r1, /da_[a-f0-9]{24}/);
    const rows = (await outboxRows()).filter((r) => r.event === "deep_analysis_job");
    assert.equal(rows.length, 1);
    const p = rows[0]!.payload;
    for (const k of Object.keys(fx("deep-analysis-job").request.body)) assert.ok(k in p, `thiếu ${k}`);
    assert.equal(p.started_on, "zalo_personal");
    assert.equal(p.job_id, tool.deepJobId(KEY, ACC, "trace-da-1", 0));
    // retry của cả lượt: tool mới, cùng trace ⇒ cùng job_id ⇒ outbox không đổi
    const r2 = String(await call(tool.createRequestDeepAnalysisTool({ axis: axis() }), { vertical: "astro", question: "Phân tích lá số tử vi của tôi tháng này" }));
    assert.match(r2, new RegExp(String(p.job_id)));
    assert.equal((await outboxRows()).filter((r) => r.event === "deep_analysis_job").length, 1);
  });

  // [2026-10-12 12:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P28 — câu số liệu kinh doanh (ca cũ của test trên) giờ được luật bác sĩ chuyển sang
  // request_harness (phân vai S101-B30), không xếp MPR, không ghi outbox.
  // [2026-10-21 12:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 ACI (doc 96 F-7) — request_harness is hidden while HARNESS_ENABLED is off (the default): the tool points at the business read tools it really has
  it("số liệu kinh doanh ⇒ chỉ sang tool đọc số liệu có thật (harness tắt), không xếp MPR", async () => {
    const before0 = (await outboxRows()).filter((r) => r.event === "deep_analysis_job").length;
    const r = String(await call(tool.createRequestDeepAnalysisTool({ axis: axis() }), { vertical: "woo_bizops", question: "Vì sao doanh số tháng 9 giảm?" }));
    assert.match(r, /biz_sales/);
    assert.doesNotMatch(r, /request_harness|\(harness\)/, "never names a tool the model does not have");
    assert.equal((await outboxRows()).filter((x) => x.event === "deep_analysis_job").length, before0);
  });

  it("khách / thiếu mode ⇒ ketQuaLoi, không ghi outbox", async () => {
    const before1 = (await outboxRows()).length;
    const cases: [Partial<TurnAxis>, RegExp][] = [
      [{ role: "customer", userHash: "" }, /not_owner_turn/],
      [{ modes: ["notebook"] }, /mode_not_allowed/],
    ];
    for (const [over, code] of cases) {
      const r = await call(tool.createRequestDeepAnalysisTool({ axis: axis(over) }), { vertical: "astro", question: "Phân tích lá số của tôi" });
      assert.ok(failure.laKetQuaLoi(r));
      assert.match((r as { loi: string }).loi, code);
    }
    assert.equal((await outboxRows()).length, before1);
  });

  it("wire body không có trường event; route Hub /zalo-hub/deep-analysis", async () => {
    const hub = await import("../../hub-sink/hub-client.js");
    const ev = { event: "deep_analysis_job", ...fx("deep-analysis-job").request.body } as never;
    assert.equal("event" in (hub.wireBody(ev) as object), false);
    assert.equal(hub.eventUrl("deep_analysis_job", "http://hub.test/wp-json/bizcity/v1"), "http://hub.test/wp-json/bizcity/v1/zalo-hub/deep-analysis");
  });
});

describe("POST /wp/deep-analysis/result (BC-10)", () => {
  it("gửi answer_md vào chat 1-1 của UID chủ, đúng một lần theo job_id (Hub gửi lại ⇒ phát lại phản hồi, không gửi Zalo lần 2)", async () => {
    const body = fx("deep-analysis-job").result_request.body;
    const res = await postResult(body);
    assert.equal(res.status, 200);
    assert.deepEqual(await json(res), fx("deep-analysis-job").result_response.body);
    assert.equal(sends.length, 1);
    assert.equal(sends[0]!.threadId, OWNER_UID);
    assert.match(JSON.stringify(sends[0]!.msg), /giảm 12%/);
    const again = await json(await postResult(body));
    assert.equal(again.duplicate, true);
    assert.equal(sends.length, 1, "không gửi lại");
  });

  // [2026-10-12 12:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P27 / Q99-10 — chủ nói "dừng phân tích" ⇒ kết quả về sau không gửi Zalo
  it("việc đã huỷ ⇒ 200 delivered:false via cancelled, không gửi Zalo; sổ việc vẫn đóng", async () => {
    const store = await import("../../agent/deep-job-store.js");
    const jobId = "da_cccccccccccccccccccccc01";
    await store.recordDeepJobQueued({ jobId, tenantId: KEY, accountId: ACC, userHash: HASH, vertical: "nutri", question: "q", via: "mcp" });
    assert.ok(await store.cancelLatestDeepJob(KEY, ACC, HASH));
    const res = await postResult({ ...fx("deep-analysis-job").result_request.body, job_id: jobId });
    assert.equal(res.status, 200);
    assert.deepEqual(await json(res), { ok: true, job_id: jobId, delivered: false, via: "cancelled" });
    assert.equal(sends.length, 0);
    const j = (await store.getDeepJob(jobId))!;
    assert.equal(j.status, "cancelled");
    assert.ok(j.answerChars > 0, "số đếm vẫn được ghi");
  });

  it("ok:false ⇒ một câu xin lỗi (không im lặng)", async () => {
    const res = await postResult(fx("deep-analysis-job").result_failed_request.body);
    assert.equal(res.status, 200);
    assert.equal(sends.length, 1);
    assert.match(JSON.stringify(sends[0]!.msg), /chưa hoàn thành/);
  });

  it("user_hash khác chủ hiện tại ⇒ 409 owner_changed, không gửi; thân sai ⇒ 400", async () => {
    const body = { ...fx("deep-analysis-job").result_request.body, job_id: "da_111111111111111111111111", user_hash: "ab".repeat(32) };
    const res = await postResult(body);
    assert.equal(res.status, 409);
    assert.equal((await json(res)).code, "owner_changed");
    assert.equal((await postResult({ account_id: ACC, job_id: "x", ok: true })).status, 400);
    assert.equal(sends.length, 0);
  });
});

// [2026-10-12 11:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B7 — a background job started from Cell Chat is delivered to Cell Chat, never to Zalo
describe("S105-B7 - việc nền giao từ Cell Chat trả về Cell Chat", () => {
  it("request_deep_analysis từ lượt Cell Chat ghi sổ via '<cửa>:cc'; kết quả vào thread 1-1 (origin cell_chat), KHÔNG gửi Zalo, một lần theo job_id", async () => {
    const store = await import("../../agent/deep-job-store.js");
    const history = await import("../../conversation/history-store.js");
    const out = String(await call(tool.createRequestDeepAnalysisTool({ axis: axis({ traceId: "trace-cc-1", via: "cell_chat" }) }), { vertical: "astro", question: "Phân tích lá số tử vi của tôi tháng này" }));
    const jobId = out.match(/da_[a-f0-9]{24}/)![0];
    const queued = (await store.getDeepJob(jobId))!;
    assert.match(queued.via, /:cc$/);
    const before = (await history.getRecentMessages(ACC, OWNER_UID, 50)).length;
    const body = { ...fx("deep-analysis-job").result_request.body, job_id: jobId };
    const res = await postResult(body);
    assert.equal(res.status, 200);
    assert.deepEqual(await json(res), { ok: true, job_id: jobId, delivered: false, via: "cell_chat" });
    assert.equal(sends.length, 0, "không gửi Zalo");
    const rows = await history.getRecentMessages(ACC, OWNER_UID, 50);
    assert.equal(rows.length, before + 1);
    assert.equal(rows.at(-1)!.origin, "cell_chat");
    assert.match(rows.at(-1)!.content, /giảm 12%/);
    const again = await json(await postResult(body));
    assert.equal(again.duplicate, true);
    assert.equal((await history.getRecentMessages(ACC, OWNER_UID, 50)).length, before + 1, "không ghi lại");
  });

  it("request_harness từ lượt Cell Chat ⇒ việc deliver 'web'; kết quả vào thread, không gửi Zalo; việc từ Zalo giữ 'zalo'", async () => {
    const jobs = await import("../../harness/harness-job-store.js");
    const deliver = await import("../../harness/harness-deliver.js");
    const history = await import("../../conversation/history-store.js");
    const web = await jobs.createHarnessJob({ tenantId: KEY, accountId: ACC, userHash: HASH, role: "owner", kind: "table@1", mode: "live", ladder: "3", deliver: "web", origin: "chat", originRef: "t-cc" });
    assert.equal((await jobs.getHarnessJob(web.jobId))!.deliver, "web");
    await jobs.finishHarnessJob(web.jobId, { status: "done", result: { summary: "Doanh số tuần này giảm 8%", result: { title: "T", columns: ["a"], rows: [["1"]] } } });
    const before = (await history.getRecentMessages(ACC, OWNER_UID, 50)).length;
    await deliver.deliverHarnessResult(web.jobId);
    await deliver.deliverHarnessResult(web.jobId); // a re-run never writes twice
    assert.equal(sends.length, 0, "không gửi Zalo");
    const rows = await history.getRecentMessages(ACC, OWNER_UID, 50);
    assert.equal(rows.length, before + 1);
    assert.equal(rows.at(-1)!.origin, "cell_chat");
    const zalo = await jobs.createHarnessJob({ tenantId: KEY, accountId: ACC, userHash: HASH, role: "owner", kind: "table@1", mode: "live", ladder: "3", deliver: "zalo", origin: "chat", originRef: "t-z" });
    assert.equal((await jobs.getHarnessJob(zalo.jobId))!.deliver, "zalo");
  });
});
