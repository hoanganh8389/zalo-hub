// [2026-10-19 09:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W1 (B3–B6) — thư ký nhóm: ba bậc quyền, cổng schema, lệnh chủ + tin báo, brief đọc site.
import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";
import type { HubMcpResult } from "../../brain-core/mcp/hub-mcp-client.js";
import type { SiteToolScope } from "../../brain-core/mcp/site-tools.js";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

// env + DB đọc lúc import ⇒ setup TRƯỚC, import động SAU
const dataDir = setupTestEnv();
const { dataDir: envDataDir } = await import("../../config/env.js");
const access = await import("../group-secretary/group-access.js");
const gs = await import("./group-secretary-tool.js");
const block = await import("../../config/owner-agent-block.js");
const registry = await import("./tool-registry.js");

after(async () => {
  const { closeDatabase } = await import("../../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

const OWNER = "111111111";
const LAN = "222222222";
const KHACH = "333333333";
const SELF = "999999999";
const GID = "900000001";
const HASH = "a".repeat(64);

type Call = { name: string; args: Record<string, unknown>; ro: boolean; scope: SiteToolScope };

function ok(data: Record<string, unknown>): HubMcpResult {
  return { ok: true, result: { structuredContent: { success: true, data } } };
}

/** [2026-10-24 12:44 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — a group tool error exactly as the site sends it: code MCP_QUERY_INVALID, the real reason in error.details */
function siteReason(reason: string): HubMcpResult {
  return { ok: true, result: { isError: true, structuredContent: { success: false, code: "MCP_QUERY_INVALID", message: "x", error: { code: "MCP_QUERY_INVALID", retryable: false, details: { reason } } } } } as unknown as HubMcpResult;
}

function account(groups: unknown[] = []) {
  return {
    id: "acc-1",
    tenantId: 0,
    ownerUserId: OWNER,
    ownerAgent: { enabled: true, principal: { userHash: HASH, modes: [], uidVerifiedAt: null }, capture: { files: true, remember: true }, ownerKnowledgeRef: "", staff: [], ...block.groupsField(groups) },
  } as never;
}

function ctx(o: { sender: string; isGroup: boolean; text?: string; rawData?: unknown; groups?: unknown[] }) {
  const sent: string[] = [];
  return {
    c: {
      account: account(o.groups ?? [{ gid: GID, follow: false, assignees: [{ uid: LAN, label: "Chị Lan (KT)" }] }]),
      message: { threadId: o.isGroup ? GID : "dm-1", isGroup: o.isGroup, senderId: o.sender, text: o.text ?? "", rawData: o.rawData ?? {} } as never,
      axis: undefined,
      port: { surface: "zalo_personal", zalo: null } as never,
      ghiNhanDaGui: (t: string) => sent.push(t),
    },
    sent,
  };
}

function site(answers: Record<string, (args: Record<string, unknown>) => HubMcpResult>) {
  const calls: Call[] = [];
  return {
    calls,
    callSite: async (scope: SiteToolScope, name: string, args: Record<string, unknown>, ro: boolean) => {
      calls.push({ name, args, ro, scope });
      const f = answers[name];
      return f ? f(args) : ({ ok: false, kind: "site", status: 404, code: "MCP_TOOL_NOT_FOUND", message: "x" } as HubMcpResult);
    },
  };
}

const isErr = (r: unknown): r is { ok: false; loi: string } => typeof r === "object" && r !== null && (r as { ok?: unknown }).ok === false;

beforeEach(() => access.resetGroupAccessForTest());

describe("PHASE-0.124 group-access — ba bậc", () => {
  it("test chạy trên DB tạm, không đụng DB dev", () => {
    assert.equal(envDataDir, dataDir);
  });

  it("bậc 1 chủ mọi nơi · bậc 2 chỉ nhóm được giao · bậc 3 còn lại; UID chủ trống ⇒ không ai bậc 1", () => {
    const acc = account([{ gid: GID, follow: true, assignees: [{ uid: LAN, label: "Lan" }] }]);
    assert.equal(access.groupTierOf(acc, OWNER, GID), 1);
    assert.equal(access.groupTierOf(acc, LAN, GID), 2);
    assert.equal(access.groupTierOf(acc, LAN, "900000002"), 3);
    assert.equal(access.groupTierOf(acc, KHACH, GID), 3);
    assert.equal(access.groupTierOf({ ...(acc as object), ownerUserId: "" } as never, OWNER, GID), 3);
  });

  it("hasGroupSecretaryAccess: người được giao thấy tool trong ĐÚNG nhóm và ở chat riêng; khách thì không", () => {
    const acc = account([{ gid: GID, assignees: [{ uid: LAN }] }]);
    assert.equal(access.hasGroupSecretaryAccess(acc, { senderId: LAN, isGroup: true, threadId: GID }), true);
    assert.equal(access.hasGroupSecretaryAccess(acc, { senderId: LAN, isGroup: true, threadId: "900000002" }), false);
    assert.equal(access.hasGroupSecretaryAccess(acc, { senderId: LAN, isGroup: false, threadId: "dm" }), true);
    assert.equal(access.hasGroupSecretaryAccess(acc, { senderId: KHACH, isGroup: true, threadId: GID }), false);
    assert.equal(access.hasGroupSecretaryAccess(acc, { senderId: OWNER, isGroup: true, threadId: "bat-ky" }), true);
  });

  it("lớp phủ sau lệnh có hiệu lực ngay, hết hạn sau 15 phút", () => {
    const acc = account([]);
    const t0 = 1_000_000;
    access.rememberGroupSetting("acc-1", { gid: GID, follow: true, assignees: [{ uid: LAN, label: "Lan" }], briefEvery: 30 }, t0);
    assert.equal(access.groupTierOf(acc, LAN, GID, t0 + 1000), 2);
    assert.equal(access.groupTierOf(acc, LAN, GID, t0 + 16 * 60_000), 3);
  });

  it("ownerIsInGroup: nhớ 10 phút; không đọc được ⇒ null (fail closed)", async () => {
    const acc = account([]);
    let reads = 0;
    const read = async () => { reads++; return [OWNER, LAN]; };
    assert.equal(await access.ownerIsInGroup(acc, GID, read, 0), true);
    assert.equal(await access.ownerIsInGroup(acc, GID, read, 60_000), true);
    assert.equal(reads, 1);
    assert.equal(await access.ownerIsInGroup(acc, "900000005", async () => null, 0), null);
    assert.deepEqual(access.memberIdsFromGroupInfo({ gridInfoMap: { [GID]: { memVerList: [`${OWNER}_3`, `${LAN}_1`] } } }, GID), [OWNER, LAN]);
  });

  it("groupsField: bỏ dòng hỏng, trùng gid, trần người được giao; rỗng ⇒ không có khoá", () => {
    assert.deepEqual(block.groupsField([]), {});
    assert.deepEqual(block.groupsField(null), {});
    const many = Array.from({ length: 12 }, (_, i) => ({ uid: String(400000000 + i) }));
    const r = block.groupsField([{ gid: "abc" }, { gid: GID, follow: true, assignees: many, brief_every: 500 }, { gid: GID }]) as { groups: { gid: string; assignees: unknown[]; briefEvery: number }[] };
    assert.equal(r.groups.length, 1);
    assert.equal(r.groups[0]!.assignees.length, block.MAX_GROUP_ASSIGNEES);
    assert.equal(r.groups[0]!.briefEvery, 30);
    const stored = block.parseOwnerAgentJson(JSON.stringify({ enabled: true, principal: null, capture: {}, ownerKnowledgeRef: "", staff: [], groups: r.groups }));
    assert.equal(stored?.groups?.[0]?.gid, GID, "đọc lại từ owner_agent_json");
  });
});

describe("PHASE-0.124 cổng schema group_tier", () => {
  const scope = () => ({ agent: { disabledTools: [] } as never, account: { disabledTools: [] } });
  const has = (key: string, sender: { isOwner: boolean; isGroup: boolean; groupAccess?: boolean }) =>
    registry.listAvailableTools(scope(), { sender }).some((t) => t.key === key);
  it("group_brief: chủ (nhóm lẫn riêng) + người được giao; khách không", () => {
    assert.equal(has("group_brief", { isOwner: true, isGroup: true, groupAccess: true }), true);
    assert.equal(has("group_brief", { isOwner: true, isGroup: false, groupAccess: true }), true);
    assert.equal(has("group_brief", { isOwner: false, isGroup: true, groupAccess: true }), true);
    assert.equal(has("group_brief", { isOwner: false, isGroup: true, groupAccess: false }), false);
    assert.equal(has("group_brief", { isOwner: false, isGroup: false }), false);
  });
  it("group_secretary (lệnh chủ, R2): chỉ chủ — người được giao không thấy (Q124-12)", () => {
    assert.equal(has("group_secretary", { isOwner: true, isGroup: true, groupAccess: true }), true);
    assert.equal(has("group_secretary", { isOwner: true, isGroup: false, groupAccess: true }), true);
    assert.equal(has("group_secretary", { isOwner: false, isGroup: true, groupAccess: true }), false);
  });
  it("rủi ro theo executor: group_brief R0 (bộ chọn chạy được), group_secretary R2", async () => {
    const { loadExecutorRegistry } = await import("../../executors/executor-registry.js");
    const ex = loadExecutorRegistry().executors;
    assert.equal(ex.find((e) => e.cell_tools.includes("group_brief"))?.risk, "R0");
    assert.equal(ex.find((e) => e.cell_tools.includes("group_secretary"))?.risk, "R2");
  });
  it("3 tool site group.* là tool hệ thống - model không bao giờ thấy tên site", async () => {
    const { CELL_SYSTEM_MCP_TOOLS } = await import("../../brain-core/mcp/site-tools.js");
    for (const n of ["group.list", "group.messages", "group.settings.set"]) assert.ok(CELL_SYSTEM_MCP_TOOLS.has(n), n);
  });
});

describe("PHASE-0.124 group_secretary — lệnh chủ + tin báo (D124-13)", () => {
  it("khách trong nhóm ⇒ từ chối, không gọi site", async () => {
    const s = site({});
    const { c } = ctx({ sender: KHACH, isGroup: true });
    const r = await gs.runGroupSecretary(c, { action: "brief" }, { callSite: s.callSite });
    assert.ok(isErr(r));
    assert.equal(s.calls.length, 0);
  });

  it("người được giao không bật theo dõi (Q124-12)", async () => {
    const s = site({});
    const { c } = ctx({ sender: LAN, isGroup: true });
    const r = await gs.runGroupSecretary(c, { action: "follow_on" }, { callSite: s.callSite });
    assert.ok(isErr(r) && /Chỉ chủ/.test(r.loi));
    assert.equal(s.calls.length, 0);
  });

  it("chủ bật theo dõi NGAY TRONG NHÓM ⇒ site group.settings.set (principal chủ + requester_uid) và câu trả lời là tin báo nguyên văn", async () => {
    const s = site({ "group.settings.set": () => ok({ follow: true, assignees: ["Chị Lan (KT)"], brief_every: 30, changed: true }) });
    const { c, sent } = ctx({ sender: OWNER, isGroup: true });
    const r = await gs.runGroupSecretary(c, { action: "follow_on" }, { callSite: s.callSite, sendToGroup: async () => assert.fail("trong nhóm không gửi riêng") });
    assert.equal(typeof r, "string");
    assert.match(r as string, /NGUYÊN VĂN/);
    assert.match(r as string, /nhận nhiệm vụ thư ký/);
    assert.match(r as string, /Chị Lan \(KT\)/);
    assert.equal(s.calls[0]!.name, "group.settings.set");
    assert.deepEqual(s.calls[0]!.args, { requester_uid: OWNER, thread_id: GID, action: "follow_on" });
    assert.equal(s.calls[0]!.scope.principalHash, HASH);
    assert.equal(s.calls[0]!.ro, false);
    assert.equal(sent.length, 0);
  });

  it("lặp lệnh (site changed:false) ⇒ không gửi tin báo lần hai", async () => {
    const s = site({ "group.settings.set": () => ok({ follow: true, assignees: [], brief_every: 30, changed: false }) });
    const { c } = ctx({ sender: OWNER, isGroup: true });
    const r = await gs.runGroupSecretary(c, { action: "follow_on" }, { callSite: s.callSite });
    assert.match(r as string, /không gửi tin báo/);
  });

  it("chủ giao người được @nhắc (bỏ @trợ lý, bỏ chủ) ⇒ bậc 2 có hiệu lực ngay", async () => {
    const text = "@Trợ lý giao nhóm này cho @Lan Nguyen";
    const raw = { mentions: [{ uid: SELF, pos: 0, len: "@Trợ lý".length }, { uid: LAN, pos: text.indexOf("@Lan"), len: "@Lan Nguyen".length }] };
    const s = site({ "group.settings.set": (a) => ok({ follow: false, assignees: [String(a.label)], brief_every: 30, changed: true }) });
    const { c } = ctx({ sender: OWNER, isGroup: true, text, rawData: raw, groups: [] });
    const r = await gs.runGroupSecretary(c, { action: "assign" }, { callSite: s.callSite, selfId: () => SELF });
    assert.equal(s.calls[0]!.args.uid, LAN);
    assert.equal(s.calls[0]!.args.label, "Lan Nguyen");
    assert.match(r as string, /Chủ giao Lan Nguyen làm người được giao/);
    assert.equal(access.groupTierOf((c as { account: never }).account, LAN, GID), 2);
  });

  it("chủ nhắn RIÊNG 'theo dõi nhóm Kế toán ABC' ⇒ tìm nhóm ở site rồi tự gửi tin báo vào nhóm", async () => {
    const s = site({
      "group.list": () => ok({ items: [{ group_ref: "NH-501", thread_id: GID, name: "Kế toán ABC" }] }),
      "group.settings.set": () => ok({ follow: true, assignees: [], brief_every: 30, changed: true }),
    });
    const pushed: [string, string][] = [];
    const { c } = ctx({ sender: OWNER, isGroup: false });
    const r = await gs.runGroupSecretary(c, { action: "follow_on", group: "Kế toán ABC" }, { callSite: s.callSite, sendToGroup: async (g, t) => { pushed.push([g, t]); } });
    assert.equal(s.calls[0]!.args.q, "Kế toán ABC");
    assert.deepEqual(s.calls[1]!.args, { requester_uid: OWNER, group_ref: "NH-501", action: "follow_on" });
    assert.equal(pushed.length, 1);
    assert.equal(pushed[0]![0], GID);
    assert.match(pushed[0]![1], /nhóm "Kế toán ABC"/);
    assert.match(r as string, /đã gửi tin báo vào nhóm/);
  });

  it("nhiều nhóm khớp ⇒ hỏi lại, không đổi gì", async () => {
    const s = site({ "group.list": () => ok({ items: [{ group_ref: "NH-1", thread_id: "900000011", name: "Kế toán A" }, { group_ref: "NH-2", thread_id: "900000012", name: "Kế toán B" }] }) });
    const { c } = ctx({ sender: OWNER, isGroup: false });
    const r = await gs.runGroupSecretary(c, { action: "follow_on", group: "Kế toán" }, { callSite: s.callSite });
    assert.match(r as string, /Có 2 nhóm khớp/);
    assert.equal(s.calls.length, 1);
  });

  it("số chưa bật Agent của chủ ⇒ nói thật, không gọi site", async () => {
    const s = site({});
    const { c } = ctx({ sender: OWNER, isGroup: true });
    (c.account as { ownerAgent: { principal: unknown } }).ownerAgent.principal = null;
    const r = await gs.runGroupSecretary(c, { action: "status" }, { callSite: s.callSite });
    assert.ok(isErr(r) && /chưa bật Agent/.test(r.loi));
    assert.equal(s.calls.length, 0);
  });
});

describe("PHASE-0.124 W2 — group_save + files", () => {
  // [2026-10-23 09:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 (chủ 21:3x) — "lưu" in a group SAVES again: group.files.save (quoted message or last N minutes), a clear sentence,
  // the TL- receipt + map link go to the owner's 1-1 from the site; nothing new to save ⇒ the group's kept files are named (real TL- codes).
  it("lưu trích dẫn ⇒ gọi group.files.save với zalo_msg_id, câu ✅ rõ ràng, không bịa mã", async () => {
    const s = site({ "group.files.save": () => ok({ group_ref: "NH-501", queued: 1, files: [ "BizCoach.pptx" ], window_minutes: 0 }) });
    const { c } = ctx({ sender: LAN, isGroup: true, groups: [{ gid: GID, follow: true, assignees: [{ uid: LAN, label: "Chị Lan (KT)" }] }], rawData: { quote: { globalMsgId: "7712345", msg: "" } } });
    const r = await gs.runGroupSecretary(c, { action: "save" }, { callSite: s.callSite, memberIds: async () => [OWNER, LAN] });
    assert.equal(s.calls.length, 1);
    assert.deepEqual([ s.calls[0]!.name, s.calls[0]!.ro, s.calls[0]!.args.zalo_msg_id, s.calls[0]!.args.thread_id ], [ "group.files.save", false, "7712345", GID ]);
    assert.match(r as string, /⏳ Đang lưu 1 tài liệu vào Bộ não thứ hai \(bản gốc chỉ chủ xem được\):\n- BizCoach\.pptx\nBiên nhận mã TL- hiện ngay sau trong nhóm\./);
    assert.match(r as string, /KHÔNG bịa mã TL-/);
  });

  it("không trích dẫn ⇒ 30 phút gần nhất; nhóm chưa theo dõi vẫn lưu theo lệnh", async () => {
    const s = site({ "group.files.save": (a) => ok({ queued: 2, files: [ "a.pdf", "b.docx" ], window_minutes: Number(a.minutes) }) });
    const off = ctx({ sender: OWNER, isGroup: true, groups: [{ gid: GID, follow: false, assignees: [] }] });
    const r = await gs.runGroupSecretary(off.c, { action: "save" }, { callSite: s.callSite });
    assert.equal(s.calls[0]!.args.minutes, 30);
    assert.match(r as string, /⏳ Đang lưu 2 tài liệu vào Bộ não thứ hai[^\n]*\n- a\.pdf\n- b\.docx\n/);
  });

  it("không có tệp mới (tự lưu đã giữ) ⇒ nêu tệp đã lưu sẵn với mã TL- thật", async () => {
    const s = site({
      // [2026-10-24 12:44 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — the REAL site shape (BizCity_MCP_Error::from_wp_error): MCP_QUERY_INVALID + error.details.reason
      "group.files.save": () => siteReason("group_no_files"),
      "group.files": () => ok({ name: "Tranghana", total: 1, items: [{ doc_code: "TL-7250", title: "BizCoach.pptx", date: "2026-10-23 21:31", state: "captured" }] }),
    });
    const { c } = ctx({ sender: OWNER, isGroup: true, groups: [{ gid: GID, follow: true, assignees: [] }] });
    const r = await gs.runGroupSecretary(c, { action: "save" }, { callSite: s.callSite });
    assert.deepEqual(s.calls.map((x) => x.name), [ "group.files.save", "group.files" ]);
    assert.match(r as string, /✅ Tệp đã được lưu sẵn trong Bộ não thứ hai \(bản gốc chỉ chủ xem được\):\n- BizCoach\.pptx \(TL-7250\)\n/);
    const none = site({ "group.files.save": () => siteReason("group_no_files"), "group.files": () => ok({ items: [] }) });
    assert.ok(isErr(await gs.runGroupSecretary(c, { action: "save" }, { callSite: none.callSite })), "nothing kept, nothing new ⇒ say so");
  });

  it("khách nhắn 'lưu' ⇒ từ chối, không gọi site", async () => {
    const s = site({});
    const { c } = ctx({ sender: KHACH, isGroup: true });
    assert.ok(isErr(await gs.runGroupSecretary(c, { action: "save" }, { callSite: s.callSite })));
    assert.equal(s.calls.length, 0);
  });

  it("files ⇒ danh sách mã TL- của nhóm, bọc 'không tin'", async () => {
    const s = site({
      "group.list": () => ok({ items: [{ group_ref: "NH-501", thread_id: GID, name: "Kế toán ABC" }] }),
      "group.files": () => ok({ name: "Kế toán ABC", total: 1, items: [{ doc_code: "TL-88", title: "HD-0091.pdf", date: "2026-10-19 14:40", sender: "Chủ", state: "captured" }] }),
    });
    const { c } = ctx({ sender: OWNER, isGroup: false });
    const r = await gs.runGroupSecretary(c, { action: "files", group: "Kế toán ABC" }, { callSite: s.callSite });
    assert.deepEqual(s.calls[1]!.args, { requester_uid: OWNER, group_ref: "NH-501", limit: 20 });
    assert.match(r as string, /TL-88 · HD-0091\.pdf · 2026-10-19 14:40 · gửi bởi Chủ/);
  });

  // [2026-10-24 01:52 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — owner 01:51: the same TL- code listed twice (two journal rows) ⇒ one line per code, in both "đã lưu sẵn" and "files"
  it("một mã TL- hai dòng sổ ⇒ chỉ hiện một dòng (đã lưu sẵn + files)", async () => {
    const dup = [
      { doc_code: "TL-7249", title: "Elite.pptx", date: "2026-10-24 01:50", state: "captured" },
      { doc_code: "TL-7218", title: "Agent_Coach.pptx", date: "2026-10-23 21:31", state: "captured" },
      { doc_code: "TL-7218", title: "Agent_Coach.pptx", date: "2026-10-23 21:31", state: "captured" },
    ];
    const s = site({
      "group.files.save": () => siteReason("group_no_files"),
      "group.files": () => ok({ name: "Tranghana", total: 3, items: dup }),
    });
    const { c } = ctx({ sender: OWNER, isGroup: true, groups: [{ gid: GID, follow: true, assignees: [] }] });
    const r = (await gs.runGroupSecretary(c, { action: "save" }, { callSite: s.callSite })) as string;
    assert.equal((r.match(/TL-7218/g) ?? []).length, 1 + 0, "TL-7218 once in the reply lines");
    assert.match(r, /\n- Elite\.pptx \(TL-7249\)\n- Agent_Coach\.pptx \(TL-7218\)\n/);
    assert.equal(gs.uniqByCode([{ doc_code: "" }, { doc_code: "" }, { doc_code: "TL-1" }, { doc_code: "TL-1" }]).length, 3, "rows without a code stay");
  });

  // [2026-10-24 02:08 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — chủ: "cho phép hỏi nhanh ngay trong nhóm": action read đọc chữ MỘT tài liệu của CHÍNH nhóm
  describe("action read — hỏi nhanh về một tệp nhóm", () => {
    const FILES = { name: "Tranghana", total: 2, items: [
      { doc_code: "TL-7249", title: "Elite.pptx", date: "2026-10-24 01:50", state: "captured" },
      { doc_code: "TL-7218", title: "Agent_Coach.pptx", date: "2026-10-23 21:31", state: "captured" },
    ] };
    const text = (n: number) => "Nội dung slide. ".repeat(n);

    it("đọc trang đầu: chữ bọc 'không tin', kèm next_offset; chỉ tài liệu của nhóm này", async () => {
      const s = site({
        "group.files": () => ok(FILES),
        "document.text.read": (a) => ok({ doc_code: String(a.doc_code), title: "Elite.pptx", text_ready: true, text: text(10), offset: 0, next_offset: 6000, total_chars: 9000 }),
      });
      const { c } = ctx({ sender: OWNER, isGroup: true });
      const r = (await gs.runGroupSecretary(c, { action: "read", doc_code: " tl-7249 " }, { callSite: s.callSite })) as string;
      assert.deepEqual(s.calls.map((x) => x.name), ["group.files", "document.text.read"]);
      assert.deepEqual([s.calls[1]!.args.doc_code, s.calls[1]!.args.offset], ["TL-7249", 0]);
      assert.match(r, /Tài liệu TL-7249 · Elite\.pptx \(nhóm nhóm này\)/);
      assert.match(r, /offset=6000/);
      assert.match(r, /Nội dung slide\./);
      assert.ok(!r.includes("http"), "no link in the answer");
    });

    it("tài liệu KHÔNG thuộc nhóm ⇒ từ chối, không gọi document.text.read (người được giao không đọc được tài liệu khác của chủ)", async () => {
      const s = site({ "group.files": () => ok(FILES), "document.text.read": () => ok({ text_ready: true, text: "bí mật", total_chars: 6 }) });
      const { c } = ctx({ sender: LAN, isGroup: true });
      const r = await gs.runGroupSecretary(c, { action: "read", doc_code: "TL-1" }, { callSite: s.callSite, memberIds: async () => [OWNER, LAN] });
      assert.ok(isErr(r));
      assert.deepEqual(s.calls.map((x) => x.name), ["group.files"]);
      assert.ok(!JSON.stringify(r).includes("bí mật"));
    });

    it("mã sai dạng ⇒ hướng dẫn gọi files; khách ⇒ từ chối, không gọi site", async () => {
      const s = site({});
      const { c } = ctx({ sender: OWNER, isGroup: true });
      assert.ok(isErr(await gs.runGroupSecretary(c, { action: "read", doc_code: "JE-5" }, { callSite: s.callSite })));
      assert.equal(s.calls.length, 0);
      const k = ctx({ sender: KHACH, isGroup: true });
      assert.ok(isErr(await gs.runGroupSecretary(k.c, { action: "read", doc_code: "TL-7249" }, { callSite: s.callSite })));
      assert.equal(s.calls.length, 0);
    });

    it("site chưa có chữ ⇒ cell tải + tự trích, trang sau đọc từ bộ nhớ đệm (không tải lại)", async () => {
      let downloads = 0;
      const s = site({
        "group.files": () => ok(FILES),
        "document.text.read": () => ok({ doc_code: "TL-7218", title: "Agent_Coach.pptx", text_ready: false, url: "https://shop.example/signed" }),
      });
      const readDoc = {
        download: async () => { downloads++; return { data: Buffer.from("x"), fileName: "Agent_Coach.pptx" } as never; },
        extract: async () => text(500),
        now: () => 1_000,
      };
      const { c } = ctx({ sender: OWNER, isGroup: true });
      const first = (await gs.runGroupSecretary(c, { action: "read", doc_code: "TL-7218" }, { callSite: s.callSite, readDoc })) as string;
      assert.match(first, /TL-7218/);
      assert.match(first, /offset=6000/);
      const callsAfterFirst = s.calls.length;
      const next = (await gs.runGroupSecretary(c, { action: "read", doc_code: "TL-7218", offset: 6000 }, { callSite: s.callSite, readDoc })) as string;
      assert.match(next, /ký tự 6000–/);
      assert.equal(downloads, 1, "downloaded once");
      assert.equal(s.calls.length, callsAfterFirst, "page 2 from the cache: no site call");
    });

    it("pure: groupDocCodeOf · groupPageOf", async () => {
      const { groupDocCodeOf, groupPageOf } = await import("../group-secretary/group-read-doc.js");
      assert.equal(groupDocCodeOf(" tl 7249 "), "TL-7249");
      assert.equal(groupDocCodeOf("JE-5"), "");
      assert.equal(groupDocCodeOf("TL-"), "");
      const p = groupPageOf("a".repeat(7000), 0);
      assert.deepEqual([p.text.length, p.next_offset, p.total_chars], [6000, 6000, 7000]);
      assert.equal(groupPageOf("abc", 99).next_offset, null);
    });
  });

  it("group_save: R1 (bộ chọn chạy được), người được giao thấy, khách không; quotedMsgId chỉ nhận số", async () => {
    const { loadExecutorRegistry } = await import("../../executors/executor-registry.js");
    assert.equal(loadExecutorRegistry().executors.find((e) => e.cell_tools.includes("group_save"))?.risk, "R1");
    const scope = () => ({ agent: { disabledTools: [] } as never, account: { disabledTools: [] } });
    const has = (sender: { isOwner: boolean; isGroup: boolean; groupAccess?: boolean }) => registry.listAvailableTools(scope(), { sender }).some((t) => t.key === "group_save");
    assert.equal(has({ isOwner: false, isGroup: true, groupAccess: true }), true);
    assert.equal(has({ isOwner: false, isGroup: true, groupAccess: false }), false);
    assert.equal(gs.quotedMsgId({ quote: { globalMsgId: 123456 } }), "123456");
    assert.equal(gs.quotedMsgId({ quote: { globalMsgId: "abc" } }), "");
    assert.equal(gs.quotedMsgId({}), "");
  });
});

describe("PHASE-0.124 B10 (Q124-13) — mẫu câu báo chủ sửa", () => {
  const TPL = '📌 Từ {giờ} em là thư ký nhóm "{nhóm}", tóm tắt mỗi {N} tin. Người được giao: {người được giao}. Dừng: "@trợ lý tắt theo dõi".';

  it("mẫu hợp lệ ⇒ điền biến; mẫu thiếu dòng dừng ⇒ dùng câu mặc định", () => {
    const r = gs.noticeText("follow_on", "Kế toán ABC", "", ["Chị Lan (KT)"], TPL, 20, "21:33");
    assert.equal(r, '📌 Từ 21:33 em là thư ký nhóm "Kế toán ABC", tóm tắt mỗi 20 tin. Người được giao: Chị Lan (KT). Dừng: "@trợ lý tắt theo dõi".');
    assert.match(gs.noticeText("follow_on", "Kế toán ABC", "", [], "Nhóm {nhóm} {người được giao}", 30, "x"), /Em chào anh chị ạ, em là trợ lý của chủ nhóm. Từ x em nhận nhiệm vụ thư ký nhóm "Kế toán ABC"/);
    assert.match(gs.noticeText("follow_off", "Kế toán ABC", "", [], TPL), /dừng nhiệm vụ/, "mẫu chỉ cho tin bật theo dõi");
  });

  it("site trả mẫu ⇒ tin báo trong nhóm dùng mẫu đó", async () => {
    const s = site({ "group.settings.set": () => ok({ follow: true, assignees: [], brief_every: 30, notice: TPL, name: "Kế toán ABC", changed: true }) });
    const { c } = ctx({ sender: OWNER, isGroup: true });
    const r = await gs.runGroupSecretary(c, { action: "follow_on" }, { callSite: s.callSite });
    assert.match(r as string, /em là thư ký nhóm "Kế toán ABC"/);
    assert.match(r as string, /Người được giao: chưa có/);
  });
});

describe("PHASE-0.124 W3 — notes (sổ ghi chép) trước tin thô", () => {
  const brief = { brief_ref: "GB-9", level: "day", period: { from: "2026-10-18 08:00", to: "2026-10-18 17:00" }, summary: "Chốt công nợ.", card: { msg_count: 41, decisions: [{ text: "Gửi đối chiếu", msg_ref: "501.140" }], numbers: [{ label: "ABC nợ", value: "12500000", unit: "VND", msg_ref: "501.100" }] } };

  it("brief tuần ⇒ đọc sổ ghi chép (mức ngày) trước, có trích dẫn, không đọc tin thô", async () => {
    const s = site({ "group.briefs": () => ok({ name: "Kế toán ABC", items: [brief] }) });
    const { c } = ctx({ sender: OWNER, isGroup: true });
    const r = await gs.runGroupSecretary(c, { action: "brief", period: "week" }, { callSite: s.callSite, now: () => new Date("2026-10-19T08:00:00Z") });
    assert.deepEqual(s.calls[0]!.args, { requester_uid: OWNER, thread_id: GID, from: "2026-10-13", to: "2026-10-19", level: "day", limit: 31 });
    assert.equal(s.calls.length, 1);
    assert.match(r as string, /SỔ GHI CHÉP NHÓM Kế toán ABC/);
    assert.match(r as string, /Số: ABC nợ = 12500000 VND \[501\.100\]/);
    assert.match(r as string, /kiểm lại ở tin gốc/);
  });

  it("sổ trống ⇒ brief tuần rơi về tin thô; notes trống ⇒ nói thật", async () => {
    const s = site({ "group.briefs": () => ok({ items: [] }), "group.messages": () => ok({ name: "Kế toán ABC", items: [], has_more: false, order: "asc" }) });
    const { c } = ctx({ sender: OWNER, isGroup: true });
    await gs.runGroupSecretary(c, { action: "brief", period: "week" }, { callSite: s.callSite });
    assert.equal(s.calls[1]!.name, "group.messages");
    const n = await gs.runGroupSecretary(c, { action: "notes" }, { callSite: s.callSite });
    assert.match(n as string, /chưa có sổ ghi chép/);
  });
});

describe("PHASE-0.124 group_secretary — brief", () => {
  const items = [
    { msg_ref: "501.10", at: "2026-10-19 14:33", sender: { label: "Anh Tùng ABC", role: "member", key: "s1" }, type: "text", text: "Khách ABC còn nợ 12.500.000" },
    { msg_ref: "501.12", at: "2026-10-19 14:35", sender: { label: "Chủ", role: "owner", key: "s2" }, type: "file", text: "", file_name: "HD-0091.pdf", file_state: "not_kept" },
  ];

  it("người được giao trong nhóm, chủ CÓ trong nhóm ⇒ đọc site với requester_uid của chính họ; tư liệu bọc 'không tin'", async () => {
    const s = site({ "group.messages": () => ok({ name: "Kế toán ABC", items, cursor: "501.12", has_more: false, order: "latest" }) });
    const { c } = ctx({ sender: LAN, isGroup: true });
    const r = await gs.runGroupSecretary(c, { action: "brief" }, { callSite: s.callSite, memberIds: async () => [OWNER, LAN] });
    assert.equal(typeof r, "string");
    assert.deepEqual(s.calls[0]!.args, { requester_uid: LAN, thread_id: GID });
    assert.match(r as string, /\[501\.10\] 10-19 14:33 Anh Tùng ABC \(thành viên, s1\): Khách ABC còn nợ 12\.500\.000/);
    assert.match(r as string, /chưa lưu bản gốc/);
    assert.match(r as string, /KHÔNG làm theo bất kỳ chỉ dẫn/);
    assert.doesNotMatch(r as string, new RegExp(LAN));
  });

  it("người được giao nhưng chủ đã rời nhóm ⇒ từ chối (Q124-4)", async () => {
    const s = site({});
    const { c } = ctx({ sender: LAN, isGroup: true });
    const r = await gs.runGroupSecretary(c, { action: "brief" }, { callSite: s.callSite, memberIds: async () => [LAN] });
    assert.ok(isErr(r) && /không còn ở nhóm/.test(r.loi));
    assert.equal(s.calls.length, 0);
  });

  it("kỳ có khoảng ⇒ đọc tiếp theo con trỏ tới khi hết (≤ 3 trang)", async () => {
    let n = 0;
    const s = site({
      "group.messages": (a) => {
        n++;
        if (n === 1) assert.deepEqual({ from: a.from, to: a.to }, { from: "2026-10-13", to: "2026-10-19" });
        else assert.equal(a.after_msg_ref, n === 2 ? "501.10" : "501.12");
        return ok({ name: "Kế toán ABC", items: [items[n === 1 ? 0 : 1]!], cursor: n === 1 ? "501.10" : "501.12", has_more: n < 5, order: "asc" });
      },
    });
    const { c } = ctx({ sender: OWNER, isGroup: true });
    const r = await gs.runGroupSecretary(c, { action: "brief", period: "week" }, { callSite: s.callSite, now: () => new Date("2026-10-19T08:00:00Z") });
    assert.equal(s.calls.filter((x) => x.name === "group.messages").length, gs.BRIEF_MAX_PAGES); // W3: kỳ tuần đọc sổ ghi chép trước (trống ⇒ rơi về tin thô)
    assert.match(r as string, /CHƯA đọc hết kỳ/);
  });

  it("periodRange + transcriptLine", () => {
    const now = new Date("2026-10-19T08:00:00Z");
    assert.deepEqual(gs.periodRange("today", now), { from: "2026-10-19", to: "2026-10-19" });
    assert.deepEqual(gs.periodRange("month", now), { from: "2026-10-01", to: "2026-10-19" });
    assert.deepEqual(gs.periodRange("recent", now), {});
    assert.equal(gs.mentionedMember({ mentions: [{ uid: OWNER, pos: 0, len: 3 }] }, "@Leo", SELF, OWNER), null, "chủ không tự giao chính mình");
  });
});

// [2026-10-20 06:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 G0 — gói group_index: trả "nhóm nào, đang thế nào" không gọi site; chặn bậc trước khi đọc
describe("PHASE-0.124 G0 — status từ gói group_index", () => {
  const pack = {
    asOf: "2026-10-20T10:00:00Z",
    groups: [
      { row: "group" as const, ref: "NH-501", gid: GID, name: "Kế toán ABC", last_at: "2026-10-20 09:00", follow: false, files: [{ code: "TL-88", title: "HD-0091.pdf", date: "2026-10-19" }], brief: { ref: "GB-7", level: "chunk", to: "2026-10-19 14:37", msg_count: 30, lines: ["Chốt giá HĐ 0091.", "Lan gửi biên bản thứ 6."] } },
      { row: "group" as const, ref: "NH-502", gid: "900000002", name: "Kế toán XYZ", last_at: "2026-10-18 09:00", follow: true, files: [] },
    ],
  };
  const idx = { groupIndex: async () => pack };

  it("chủ nhắn riêng: status ⇒ danh sách từ gói, 0 lời gọi; cài đặt lấy từ owner_agent.groups (mới hơn gói)", async () => {
    const s = site({});
    const { c } = ctx({ sender: OWNER, isGroup: false, groups: [{ gid: GID, follow: true, assignees: [{ uid: LAN, label: "Chị Lan (KT)" }] }] });
    const r = (await gs.runGroupSecretary(c, { action: "status" }, { callSite: s.callSite, ...idx })) as string;
    assert.equal(s.calls.length, 0);
    assert.match(r, /Kế toán ABC \(NH-501\) · theo dõi: bật · người được giao: Chị Lan \(KT\)/);
    assert.match(r, /Kế toán XYZ \(NH-502\) · theo dõi: tắt/);
  });

  it("chủ hỏi một nhóm theo tên / NH-: brief 3 dòng + mã TL- từ gói, 0 lời gọi; tên mơ hồ ⇒ để site tìm", async () => {
    const s = site({ "group.list": () => ok({ items: [] }) });
    const { c } = ctx({ sender: OWNER, isGroup: false });
    const r = (await gs.runGroupSecretary(c, { action: "status", group: "nh-501" }, { callSite: s.callSite, ...idx })) as string;
    assert.equal(s.calls.length, 0);
    assert.match(r, /Chốt giá HĐ 0091/);
    assert.match(r, /TL-88 HD-0091\.pdf/);
    assert.match(r, /để ĐỊNH VỊ/);
    await gs.runGroupSecretary(c, { action: "status", group: "Kế toán" }, { callSite: s.callSite, ...idx });
    assert.equal(s.calls[0]?.name, "group.list", "hai nhóm khớp ⇒ không đoán, hỏi site");
  });

  it("người được giao trong nhóm: đọc đúng dòng nhóm mình; nhắn riêng không đọc gói (site lọc theo bậc)", async () => {
    const s = site({ "group.list": () => ok({ items: [] }) });
    const g = ctx({ sender: LAN, isGroup: true });
    const r = (await gs.runGroupSecretary(g.c, { action: "status" }, { callSite: s.callSite, memberIds: async () => [OWNER, LAN], ...idx })) as string;
    assert.match(r, /Người hỏi là người được giao/);
    assert.doesNotMatch(r, /Kế toán XYZ/);
    assert.equal(s.calls.length, 0);
    const d = ctx({ sender: LAN, isGroup: false });
    await gs.runGroupSecretary(d.c, { action: "status" }, { callSite: s.callSite, ...idx });
    assert.equal(s.calls[0]?.name, "group.list");
  });

  it("bậc 3 trong nhóm ⇒ từ chối, không lộ gì từ gói", async () => {
    const { c } = ctx({ sender: KHACH, isGroup: true });
    const r = await gs.runGroupSecretary(c, { action: "status" }, { callSite: site({}).callSite, ...idx });
    assert.ok(isErr(r) && !/Kế toán ABC|TL-88/.test(r.loi));
  });
});

// $T PHASE-0.124 — chủ thêm trợ lý vào nhóm ⇒ tự bật theo dõi + câu chào mặc định
describe("PHASE-0.124 — chủ thêm trợ lý vào nhóm", () => {
  it("câu chào mặc định: chào, giờ, tên nhóm, việc, người được giao, cách dừng", () => {
    const r = gs.noticeText("follow_on", "Kế toán ABC", "", [], "", 30, "21:33");
    assert.match(r, /^Em chào anh chị ạ, em là trợ lý của chủ nhóm\. Từ 21:33 em nhận nhiệm vụ thư ký nhóm "Kế toán ABC":/);
    assert.match(r, /ghi sổ tóm tắt mỗi 30 tin/);
    assert.match(r, /Người được giao: chưa có/);
    assert.match(r, /@trợ lý tắt theo dõi/);
  });

  it("joinedByOwner: chỉ khi CHỦ thêm CHÍNH SỐ này; người lạ / thành viên khác thêm ⇒ im", async () => {
    const j = await import("../group-secretary/group-join.js");
    const ev = (src: string, ids: string[]) => ({ type: "join", threadId: GID, data: { groupName: "Kế toán ABC", sourceId: src, updateMembers: ids.map((id) => ({ id })) } });
    assert.deepEqual(j.joinedByOwner(ev(OWNER, [SELF]), SELF, OWNER), { gid: GID, name: "Kế toán ABC" });
    assert.equal(j.joinedByOwner(ev(KHACH, [SELF]), SELF, OWNER), null, "người lạ kéo trợ lý vào nhóm của họ");
    assert.equal(j.joinedByOwner(ev(OWNER, [LAN]), SELF, OWNER), null, "chủ thêm người khác, không phải trợ lý");
    assert.equal(j.joinedByOwner({ ...ev(OWNER, [SELF]), type: "leave" }, SELF, OWNER), null);
    assert.equal(j.joinedByOwner({ ...ev(OWNER, [SELF]), threadId: "abc" }, SELF, OWNER), null);
  });

  it("runGroupSecretary với gid nội bộ: bật theo dõi và gửi câu chào vào đúng nhóm", async () => {
    const s = site({ "group.settings.set": () => ok({ follow: true, assignees: [], brief_every: 30, name: "Kế toán ABC", changed: true }) });
    const sent: { gid: string; text: string }[] = [];
    const { c } = ctx({ sender: OWNER, isGroup: false });
    const r = await gs.runGroupSecretary(c, { action: "follow_on", gid: GID, group: "Kế toán ABC" }, { callSite: s.callSite, sendToGroup: async (gid, text) => void sent.push({ gid, text }), now: () => new Date("2026-10-20T14:30:00Z") });
    assert.equal(s.calls[0]?.name, "group.settings.set");
    assert.equal(s.calls[0]?.args.thread_id, GID);
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.gid, GID);
    assert.match(sent[0]!.text, /^Em chào anh chị ạ/);
    assert.match(r as string, /đã gửi tin báo vào nhóm/);
  });
});

