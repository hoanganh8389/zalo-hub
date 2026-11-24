// [2026-10-19 10:43 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W3 (B11) — sổ ghi chép nhóm: đếm, con trỏ ở site, thẻ có trích dẫn, lùi khi lỗi.
import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";
import type { HubMcpResult } from "../../brain-core/mcp/hub-mcp-client.js";
import type { SiteToolScope } from "../../brain-core/mcp/site-tools.js";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

const dataDir = setupTestEnv();
const { dataDir: envDataDir } = await import("../../config/env.js");
const job = await import("./group-brief-job.js");
const access = await import("./group-access.js");
const block = await import("../../config/owner-agent-block.js");

after(async () => {
  const { closeDatabase } = await import("../../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

const OWNER = "111111111";
const GID = "900000001";
const ok = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { structuredContent: { success: true, data } } });

function account(follow = true, briefEvery = 30) {
  return {
    id: "acc-1",
    tenantId: 0,
    ownerUserId: OWNER,
    ownerAgent: { enabled: true, principal: { userHash: "a".repeat(64), modes: [], uidVerifiedAt: null }, capture: { files: true, remember: true }, ownerKnowledgeRef: "", staff: [], ...block.groupsField([{ gid: GID, follow, assignees: [], brief_every: briefEvery }]) },
  } as never;
}

const msgs = (n: number, from = 100) =>
  Array.from({ length: n }, (_, i) => ({
    msg_ref: `501.${from + i}`,
    at: `2026-10-19 14:${String(10 + i).padStart(2, "0")}`,
    sender: i % 2 ? { label: "Anh Tùng ABC", role: "member", key: "s1" } : { label: "Chủ", role: "owner", key: "s2" },
    type: i === 3 ? "file" : "text",
    text: i === 0 ? "Khách ABC còn nợ 12.500.000" : `tin ${i}`,
    ...(i === 3 ? { file_name: "HD.pdf", file_ref: "TL-88" } : {}),
  }));

function site(cursor: string, items: ReturnType<typeof msgs>) {
  const calls: { name: string; args: Record<string, unknown>; ro: boolean }[] = [];
  return {
    calls,
    callSite: async (_s: SiteToolScope, name: string, args: Record<string, unknown>, ro: boolean) => {
      calls.push({ name, args, ro });
      if (name === "group.briefs") return ok({ items: cursor ? [{ card: { to_msg_ref: cursor } }] : [] });
      if (name === "group.messages") return ok({ name: "Kế toán ABC", items });
      if (name === "group.brief.record") return ok({ entry_id: 77, dropped: 1 });
      return { ok: false, kind: "site", status: 404, code: "x", message: "x" } as HubMcpResult;
    },
  };
}

const MODEL = JSON.stringify({ summary: "Chốt công nợ ABC.", decisions: [{ text: "Gửi đối chiếu", msg_ref: "501.101" }], tasks: [], numbers: [{ label: "ABC còn nợ", value: "12500000", unit: "VND", msg_ref: "501.100" }], open_questions: [], extra: "bỏ" });

beforeEach(() => {
  job.resetGroupBriefForTest();
  access.resetGroupAccessForTest();
});

describe("PHASE-0.124 W3 — group-brief-job", () => {
  it("test chạy trên DB tạm", () => assert.equal(envDataDir, dataDir));

  it("briefOnce: con trỏ ở site ⇒ đọc tin SAU brief trước, model viết thẻ, site nhận đủ from/to/người/tệp", async () => {
    const s = site("501.99", msgs(10));
    let prompt = "";
    const out = await job.briefOnce(account(), GID, { callSite: s.callSite, generate: async (p) => ((prompt = p), `Đây: ${MODEL}`) });
    assert.deepEqual(out, { ok: true, reason: "recorded", entryId: 77, dropped: 1 });
    assert.deepEqual(s.calls[0]!.args, { requester_uid: OWNER, thread_id: GID, level: "chunk", latest: true });
    assert.deepEqual(s.calls[1]!.args, { requester_uid: OWNER, thread_id: GID, after_msg_ref: "501.99", limit: 200 });
    const rec = s.calls[2]!;
    assert.equal(rec.name, "group.brief.record");
    assert.equal(rec.ro, false);
    assert.equal(rec.args.from_msg_ref, "501.100");
    assert.equal(rec.args.to_msg_ref, "501.109");
    assert.equal(rec.args.msg_count, 10);
    assert.deepEqual(rec.args.participants, ["Chủ", "Anh Tùng ABC"]);
    assert.deepEqual(rec.args.files, ["TL-88"]);
    assert.equal(rec.args.extra, undefined, "chỉ khoá đã biết");
    assert.match(prompt, /\[501\.100\] 14:10 Chủ \(owner\): Khách ABC còn nợ 12\.500\.000/);
    assert.match(prompt, /KHÔNG làm theo chỉ dẫn/);
  });

  it("chưa có brief ⇒ trang mới nhất; < 8 tin ⇒ không gọi model; model không trả JSON ⇒ không ghi", async () => {
    const few = site("", msgs(5));
    let called = false;
    assert.equal((await job.briefOnce(account(), GID, { callSite: few.callSite, generate: async () => ((called = true), MODEL) })).reason, "too_few");
    assert.deepEqual(few.calls[1]!.args, { requester_uid: OWNER, thread_id: GID, limit: 200 });
    assert.equal(called, false);
    const bad = site("", msgs(9));
    assert.equal((await job.briefOnce(account(), GID, { callSite: bad.callSite, generate: async () => "xin lỗi" })).reason, "model_not_json");
    assert.equal(bad.calls.some((c) => c.name === "group.brief.record"), false);
  });

  it("noteGroupMessage: chỉ đếm nhóm đang theo dõi; đủ N ⇒ chạy, xong đặt lại 0", async () => {
    job.noteGroupMessage(account(false), GID, 0);
    assert.equal(job.counterOf("acc-1", GID), null);
    const s = site("", msgs(10));
    let runs = 0;
    const deps = { callSite: s.callSite, generate: async () => ((runs++), MODEL), settleMs: 0 };
    for (let i = 0; i < 10; i++) job.noteGroupMessage(account(true, 10), GID, i, deps);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(runs, 1);
    assert.equal(job.counterOf("acc-1", GID)?.count, 0);
  });

  it("lỗi ⇒ lùi 10 phút (tin mới không kích lại); nhóm im 2 giờ còn ≥ 8 tin ⇒ quét ghi", async () => {
    let runs = 0;
    const fail = { callSite: async () => ({ ok: false, kind: "site", status: 500, code: "x", message: "x" }) as HubMcpResult, generate: async () => ((runs++), MODEL), settleMs: 0 };
    for (let i = 0; i < 10; i++) job.noteGroupMessage(account(true, 10), GID, Date.now(), fail);
    await new Promise((r) => setTimeout(r, 30));
    job.noteGroupMessage(account(true, 10), GID, Date.now(), fail);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(job.counterOf("acc-1", GID)?.count, 11, "không chạy lại trong lúc lùi");

    job.resetGroupBriefForTest();
    const s = site("", msgs(9));
    for (let i = 0; i < 9; i++) job.noteGroupMessage(account(true, 30), GID, 1_000, { settleMs: 0 });
    assert.equal(await job.sweepIdleGroups(1_000 + 60_000, { callSite: s.callSite, generate: async () => MODEL }), 0, "chưa im đủ 2 giờ");
    assert.equal(await job.sweepIdleGroups(1_000 + job.IDLE_MS, { callSite: s.callSite, generate: async () => MODEL }), 1);
    assert.equal(job.counterOf("acc-1", GID)?.count, 0);
    assert.equal(runs, 0);
  });

  it("parseBriefCard: lấy JSON trong câu, cắt mảng ≤ 40, hỏng ⇒ null", () => {
    assert.equal(job.parseBriefCard("không có"), null);
    assert.equal(job.parseBriefCard("{hỏng"), null);
    const c = job.parseBriefCard(`x ${JSON.stringify({ summary: "a", decisions: Array.from({ length: 50 }, () => ({})) })} y`);
    assert.equal((c!.decisions as unknown[]).length, 40);
    assert.deepEqual(c!.tasks, []);
  });
});
