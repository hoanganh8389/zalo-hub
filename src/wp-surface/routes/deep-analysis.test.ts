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
    const r1 = String(await call(tool.createRequestDeepAnalysisTool({ axis: axis() }), { vertical: "woo_bizops", question: "Vì sao doanh số tháng 9 giảm?" }));
    assert.match(r1, /da_[a-f0-9]{24}/);
    const rows = (await outboxRows()).filter((r) => r.event === "deep_analysis_job");
    assert.equal(rows.length, 1);
    const p = rows[0]!.payload;
    for (const k of Object.keys(fx("deep-analysis-job").request.body)) assert.ok(k in p, `thiếu ${k}`);
    assert.equal(p.started_on, "zalo_personal");
    assert.equal(p.job_id, tool.deepJobId(KEY, ACC, "trace-da-1", 0));
    // retry của cả lượt: tool mới, cùng trace ⇒ cùng job_id ⇒ outbox không đổi
    const r2 = String(await call(tool.createRequestDeepAnalysisTool({ axis: axis() }), { vertical: "woo_bizops", question: "Vì sao doanh số tháng 9 giảm?" }));
    assert.match(r2, new RegExp(String(p.job_id)));
    assert.equal((await outboxRows()).filter((r) => r.event === "deep_analysis_job").length, 1);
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
