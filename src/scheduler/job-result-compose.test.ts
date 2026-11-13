/**
 * Bizcity Central Brain - test lượt soạn ngắn kết quả việc nền (compose:true, B-1.3b).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-05 05:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-B-1.3b — soạn qua runAgentTurn (một não), link không được rơi, mọi lỗi ⇒ null (giao nguyên văn)
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { API } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { ChannelJobInbound } from "../agent/channel-turn.js";
import type { AccountConfig } from "../config/account-store.js";

let dataDir: string;
let mod: typeof import("./job-result-compose.js");
let database: typeof import("../conversation/database.js");

const ACC = { id: "0901", tenantId: 0, ownerUserId: "uid-owner" } as unknown as AccountConfig;
const API_STUB = {} as API;

function job(over: Partial<ChannelJobInbound["job"]> = {}): ChannelJobInbound["job"] {
  return {
    event_type: "automation_run",
    event_id: 9123,
    status: "done",
    run_id: "run_x",
    scenario: "sales_report",
    workflow_id: 41,
    compose: true,
    data: { text: "Doanh thu tuần: 12.500.000đ, 37 đơn.", artifacts: [{ kind: "report", title: "Báo cáo", url: "https://site.test/r/1" }] },
    progress: { ok: 4, total: 4, failed_step: null, failed_block: null },
    ...over,
  } as ChannelJobInbound["job"];
}

type RunFn = NonNullable<import("./job-result-compose.js").BizCityJobResultComposeDeps["run"]>;
function runReturning(text: string, seen: string[] = []): RunFn {
  return (async (p: Parameters<RunFn>[0]) => {
    seen.push(p.batch[0]!.text);
    assert.equal(p.isolated, true, "a compose turn is isolated (no chat history)");
    return { text, usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, steps: 1 }, replyKind: "text" } as unknown as Awaited<ReturnType<RunFn>>;
  }) as RunFn;
}

before(async () => {
  dataDir = setupTestEnv();
  mod = await import("./job-result-compose.js");
  database = await import("../conversation/database.js");
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("bizcityJobResultComposePrompt (pure)", () => {
  it("carries the plan, k/n steps, the data and every link; tells the model not to call tools", () => {
    const p = mod.bizcityJobResultComposePrompt(job());
    assert.match(p, /KHÔNG gọi công cụ/);
    assert.match(p, /sales_report \(#41\)/);
    assert.match(p, /xong 4\/4 bước/);
    assert.match(p, /12\.500\.000đ/);
    assert.match(p, /https:\/\/site\.test\/r\/1/);
  });
});

describe("bizcityComposeJobResult", () => {
  it("compose:true + done ⇒ the composed text, through ONE isolated runAgentTurn with the job data", async () => {
    const seen: string[] = [];
    const out = await mod.bizcityComposeJobResult(job(), ACC, "uid-owner", API_STUB, { run: runReturning("Tuần này shop bán 37 đơn, doanh thu 12,5 triệu. Xem: https://site.test/r/1", seen) });
    assert.equal(out, "Tuần này shop bán 37 đơn, doanh thu 12,5 triệu. Xem: https://site.test/r/1");
    assert.equal(seen.length, 1);
    assert.match(seen[0]!, /Doanh thu tuần/);
  });

  it("the model dropped the link ⇒ the link is appended (D91-21: a report-back always carries its link)", async () => {
    const out = await mod.bizcityComposeJobResult(job(), ACC, "uid-owner", API_STUB, { run: runReturning("Tuần này shop bán 37 đơn.") });
    assert.match(out ?? "", /Tuần này shop bán 37 đơn\.\n- Báo cáo: https:\/\/site\.test\/r\/1/);
  });

  it("compose:false or status failed ⇒ null without calling the model", async () => {
    const seen: string[] = [];
    assert.equal(await mod.bizcityComposeJobResult(job({ compose: false }), ACC, "u", API_STUB, { run: runReturning("x", seen) }), null);
    assert.equal(await mod.bizcityComposeJobResult(job({ status: "failed" }), ACC, "u", API_STUB, { run: runReturning("x", seen) }), null);
    assert.equal(seen.length, 0);
  });

  it("empty / [SILENT] / a throwing model ⇒ null (caller sends the verbatim text, nothing lost)", async () => {
    assert.equal(await mod.bizcityComposeJobResult(job(), ACC, "u", API_STUB, { run: runReturning("") }), null);
    assert.equal(await mod.bizcityComposeJobResult(job(), ACC, "u", API_STUB, { run: runReturning("[SILENT]") }), null);
    const boom = (async () => {
      throw new Error("provider down");
    }) as unknown as RunFn;
    assert.equal(await mod.bizcityComposeJobResult(job(), ACC, "u", API_STUB, { run: boom }), null);
  });
});
