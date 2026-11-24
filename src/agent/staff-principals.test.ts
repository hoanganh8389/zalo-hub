// @axis twin-agent-axis@1 surface zalo_personal
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { taaDir } from "../../contracts/checksum.js";
import {
  MAX_STAFF_PRINCIPALS,
  ownerAgentBundleSchema,
  ownerAgentFromBundle,
  parseOwnerAgentJson,
  staffCounts,
  type OwnerAgentBlock,
} from "../config/owner-agent-block.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { ToolAxisScope, TurnAxis } from "./turn-axis.js";
import { findStaffPrincipal, resolveTurnRole } from "./turn-role.js";

/**
 * PHASE-0.87 wave 2 W2-8/W2-10 (doc 50 §5.1/§5.2/§5.5) - staff principals of a number:
 *   - every case of `taa/turn.zalo.staff.json` (bundle `taa/bundle.owner_agent.staff.json`);
 *   - bundle parsing: with/without staff, bad entries ignored, > 20 truncated with a warning, stored JSON round trip;
 *   - owner-only capabilities never reach a staff turn (request_deep_analysis out of the schema, cross-thread / group
 *     admin gates still refuse the staff UID);
 *   - prompt: staff overlay never calls the person "chủ tài khoản", owner/customer blocks unchanged;
 *   - turn-complete of a staff turn = fixture `taa/turn-complete.staff.json` keys, contract 1.1.0, user_hash.
 */

type Json = Record<string, any>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(taaDir(), `${name}.json`), "utf8")) as Json;

const BUNDLE = fx("bundle.owner_agent.staff").account;
const parsed = ownerAgentFromBundle(ownerAgentBundleSchema.parse(BUNDLE.owner_agent));
const BLOCK: OwnerAgentBlock = parsed.block;
const OWNER_UID = BUNDLE.policy.owner_uid as string;

let dataDir: string;
let registry: typeof import("./tools/tool-registry.js");
let gates: { cross: typeof import("./tools/cross-thread-gate.js"); action: typeof import("./tools/owner-action-gate.js") };
let prompt: typeof import("./owner-agent-prompt.js");
let persona: typeof import("./persona-prompt.js");
let tc: typeof import("./turn-complete.js");

before(async () => {
  dataDir = setupTestEnv();
  registry = await import("./tools/tool-registry.js");
  gates = { cross: await import("./tools/cross-thread-gate.js"), action: await import("./tools/owner-action-gate.js") };
  prompt = await import("./owner-agent-prompt.js");
  persona = await import("./persona-prompt.js");
  tc = await import("./turn-complete.js");
  // [2026-10-22 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 Q126-19 — request_deep_analysis is hidden by default now (DEEP_ANALYSIS_MPR off: the cell answers deep
  // questions itself). It stays THE example of an owner-only tool here, so this suite turns the way back on: the owner-only gate is what it proves, not the default.
  await (await import("../config/runtime-tuning-settings.js")).setTuning("DEEP_ANALYSIS_MPR", true);
});

after(async () => {
  await (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

type Case = {
  name: string;
  sender_uid: string;
  is_group: boolean;
  is_self: boolean;
  expect: { turn: boolean; role: string; role_evidence: string; blocks: string[]; modes?: string[]; user_hash?: string; capture?: { files: boolean; remember: boolean }; owner_only_tools?: boolean };
};

describe("resolveTurnRole - taa/turn.zalo.staff.json (W2-8)", () => {
  const t = fx("turn.zalo.staff") as { bundle: string; cases: Case[] };

  it("fixture trỏ đúng bundle nhân sự; bundle có 3 nhân sự, chủ giữ nguyên", () => {
    assert.equal(t.bundle, "bundle.owner_agent.staff.json");
    assert.equal(BLOCK.enabled, true);
    assert.equal(BLOCK.principal?.userHash, BUNDLE.owner_agent.principal.user_hash);
    assert.equal(BLOCK.staff?.length, 3);
    assert.deepEqual(parsed.ignoredStaff, []);
    assert.deepEqual(parsed.warnings, []);
  });

  for (const c of t.cases) {
    it(c.name, () => {
      const r = resolveTurnRole({ account: { ownerUserId: OWNER_UID, ownerAgent: BLOCK }, latest: { senderId: c.sender_uid, isGroup: c.is_group, isSelf: c.is_self } });
      assert.equal(r.turn, c.expect.turn);
      if (!r.turn) return;
      assert.equal(r.role, c.expect.role);
      assert.equal(r.evidence, c.expect.role_evidence);
      assert.deepEqual(r.blocks, c.expect.blocks);
      if (c.expect.modes) assert.deepEqual(r.modes, c.expect.modes);
      if (c.expect.user_hash) assert.equal(r.userHash, c.expect.user_hash);
      else assert.equal(r.userHash, "", "khách không có user_hash");
      if (c.expect.capture) assert.deepEqual(r.capture, c.expect.capture);
      if (c.expect.owner_only_tools !== undefined) {
        // owner_only_tools ⇔ the owner-only tool enters the schema when the mode is granted
        const axis: ToolAxisScope = { role: r.role, modes: [...r.modes, "deep_analysis"], capture: r.capture };
        const keys = registry.listAvailableTools({ agent: { disabledTools: [] } as never, account: { disabledTools: [] } }, { axis }).map((d) => d.key);
        assert.equal(keys.includes("request_deep_analysis"), c.expect.owner_only_tools);
      }
    });
  }

  it("UID chủ cũng nằm trong danh sách nhân sự ⇒ vẫn là owner (chủ thắng trước)", () => {
    const block: OwnerAgentBlock = { ...BLOCK, staff: [{ ...BLOCK.staff![0]!, uid: OWNER_UID }] };
    const r = resolveTurnRole({ account: { ownerUserId: OWNER_UID, ownerAgent: block }, latest: { senderId: OWNER_UID, isGroup: false, isSelf: false } });
    assert.ok(r.turn && r.role === "owner");
  });

  it("khối tắt (enabled:false) ⇒ nhân sự cũng là khách; sender rỗng không khớp ai", () => {
    const r = resolveTurnRole({ account: { ownerUserId: OWNER_UID, ownerAgent: { ...BLOCK, enabled: false } }, latest: { senderId: "2222222222222222222", isGroup: false, isSelf: false } });
    assert.ok(r.turn && r.role === "customer");
    assert.equal(findStaffPrincipal(BLOCK, ""), null);
  });
});

describe("bundle owner_agent.staff (W2-8)", () => {
  const oa = BUNDLE.owner_agent as Json;

  it("không có staff ⇒ [] (bundle 1.2 cũ), chủ y như trước", () => {
    const { block, ignoredStaff, warnings } = ownerAgentFromBundle(ownerAgentBundleSchema.parse(fx("bundle.owner_agent").account.owner_agent));
    assert.deepEqual(block.staff, []);
    assert.deepEqual(ignoredStaff, []);
    assert.deepEqual(warnings, []);
    assert.deepEqual(staffCounts(block), { total: 0, withModes: 0 });
  });

  it("dòng hỏng (hash sai, thiếu uid, trùng uid, trùng chủ) ⇒ bỏ dòng, mode lạ ⇒ bỏ mode; không lỗi cả bundle", () => {
    const good = oa.staff[0];
    const raw = {
      ...oa,
      staff: [good, { ...good, uid: "555", user_hash: "nope" }, { ...good, uid: "" }, { ...good, user_hash: "ee".repeat(32) }, { ...good, uid: "666", user_hash: oa.principal.user_hash }, { uid: 777, user_hash: "ff".repeat(32), modes: ["notebook", "teleport"] }, "rác"],
    };
    const r = ownerAgentFromBundle(ownerAgentBundleSchema.parse(raw));
    assert.deepEqual(r.block.staff?.map((s) => s.uid), [good.uid, "777"]);
    assert.deepEqual(r.ignoredStaff, ["staff.1", "staff.2", "staff.3", "staff.4", "staff.5.modes.teleport", "staff.6"]);
    assert.deepEqual(r.block.staff?.[1]?.modes, ["notebook"]);
    assert.deepEqual(r.block.staff?.[1]?.capture, { files: true, remember: true }, "mặc định bật như chủ");
    assert.ok(!JSON.stringify(r.ignoredStaff).includes(good.uid) && !JSON.stringify(r.ignoredStaff).includes(good.user_hash), "không lộ UID/hash");
  });

  it(`> ${MAX_STAFF_PRINCIPALS} người ⇒ giữ ${MAX_STAFF_PRINCIPALS} người đầu + cảnh báo`, () => {
    const many = Array.from({ length: 23 }, (_, i) => ({ uid: String(900000 + i), user_hash: (i + 16).toString(16).padStart(2, "0").repeat(32), modes: ["notebook"] }));
    const r = ownerAgentFromBundle(ownerAgentBundleSchema.parse({ ...oa, staff: many }));
    assert.equal(r.block.staff?.length, MAX_STAFF_PRINCIPALS);
    assert.equal(r.block.staff?.[19]?.uid, "900019");
    assert.equal(r.warnings.length, 1);
    assert.match(r.warnings[0]!, /23 người > 20/);
  });

  it("chỉ có nhân sự (không principal chủ) ⇒ khối vẫn bật cho nhân sự; nhân sự toàn modes [] ⇒ tắt", () => {
    const onlyStaff = ownerAgentFromBundle(ownerAgentBundleSchema.parse({ ...oa, principal: null }));
    assert.equal(onlyStaff.block.enabled, true);
    const r = resolveTurnRole({ account: { ownerUserId: OWNER_UID, ownerAgent: onlyStaff.block }, latest: { senderId: "2222222222222222222", isGroup: false, isSelf: false } });
    assert.ok(r.turn && r.role === "staff");
    const mute = ownerAgentFromBundle(ownerAgentBundleSchema.parse({ ...oa, principal: null, staff: [oa.staff[2]] }));
    assert.equal(mute.block.enabled, false);
  });

  it("lưu owner_agent_json rồi đọc lại giữ nguyên nhân sự; dòng cũ (đợt 1) đọc ra staff []", () => {
    const back = parseOwnerAgentJson(JSON.stringify(BLOCK));
    assert.deepEqual(back?.staff, BLOCK.staff);
    assert.deepEqual(staffCounts(back), { total: 3, withModes: 2 });
    const old = parseOwnerAgentJson(JSON.stringify({ enabled: true, principal: { userHash: "ab".repeat(32), modes: ["notebook"] }, capture: { files: true, remember: true }, ownerKnowledgeRef: "" }));
    assert.deepEqual(old?.staff, []);
  });
});

describe("chỉ-chủ vẫn chỉ-chủ (D-W2-2)", () => {
  const staffMsg = { senderId: "2222222222222222222", isGroup: false } as never;
  const account = { ownerUserId: OWNER_UID } as never;

  it("cổng đọc chéo thread + quản trị nhóm từ chối UID nhân sự (so UID chủ, không nhìn vai)", () => {
    const a = gates.cross.chanDocCheoThread({ account, message: staffMsg });
    const b = gates.action.chanKhongPhaiChu({ account, message: staffMsg });
    assert.ok(a && b);
    assert.equal(gates.cross.chanDocCheoThread({ account, message: { senderId: OWNER_UID, isGroup: false } as never }), null);
  });

  it("lượt nhân sự: tool theo mode của chính họ, không request_deep_analysis dù có mode; remember tắt ⇒ vắng", () => {
    const keys = (axis: ToolAxisScope) => registry.listAvailableTools({ agent: { disabledTools: [] } as never, account: { disabledTools: [] } }, { axis }).map((d) => d.key);
    const editor = keys({ role: "staff", modes: ["notebook", "astro_self", "deep_analysis"], capture: { files: true, remember: true } });
    assert.ok(editor.includes("notebook_search") && editor.includes("notebook_remember") && editor.includes("astro_self"));
    assert.ok(!editor.includes("request_deep_analysis"));
    assert.ok(!editor.includes("biz_sales"), "không mode sales ⇒ không biz_sales");
    const sup = keys({ role: "staff", modes: ["notebook", "sales"], capture: { files: true, remember: false } });
    assert.ok(sup.includes("biz_sales") && !sup.includes("notebook_remember"));
    assert.ok(keys({ role: "owner", modes: ["deep_analysis"], capture: { files: true, remember: true } }).includes("request_deep_analysis"));
  });
});

describe("prompt theo vai nhân sự (W2-8)", () => {
  it("nhân sự: lớp phủ nhân sự, không gọi họ là chủ tài khoản, không luật base; chủ/khách không đổi", () => {
    const staff = prompt.axisPersonaSections({ role: "staff", modes: ["notebook"], capture: { files: true, remember: true }, captureNote: "Hệ thống: x" });
    assert.ok(staff[0]!.startsWith(prompt.STAFF_OVERLAY));
    assert.ok(!staff.join("\n").includes("CHỦ tài khoản của số này"));
    assert.ok(!staff.join("\n").includes(prompt.BASE_NOTEBOOK_RULE));
    assert.equal(staff[1], "Hệ thống: x");
    const owner = prompt.axisPersonaSections({ role: "owner", modes: ["notebook"], capture: { files: false, remember: true } });
    assert.deepEqual(owner, [prompt.OWNER_OVERLAY]);
    assert.deepEqual(prompt.axisPersonaSections({ role: "customer", modes: [], capture: { files: false, remember: false } }), [prompt.BASE_NOTEBOOK_RULE]);
  });

  it("system prompt của lượt nhân sự có khối nhân sự; của chủ không có", () => {
    const agent = { id: "a", name: "test", persona: "", disabledTools: [] } as never;
    const msg = { threadId: "t1", senderName: "Lan", senderId: "u1", isGroup: false, text: "hi", images: [] } as never;
    const sp = (axis: ToolAxisScope) => persona.buildSystemPrompt(agent, msg, undefined, { disabledTools: [] }, false, undefined, axis);
    assert.ok(sp({ role: "staff", modes: ["notebook"], capture: { files: true, remember: true } }).includes("Khối nhân sự của shop"));
    assert.ok(!sp({ role: "owner", modes: ["notebook"], capture: { files: true, remember: true } }).includes("Khối nhân sự"));
  });
});

describe("turn-complete lượt nhân sự (W2-10)", () => {
  it("cùng bộ khoá với taa/turn-complete.staff.json, contract 1.1.0, user_hash của nhân sự; lượt chủ giữ 1.0.0", () => {
    const want = fx("turn-complete.staff").request.body as Json;
    const axis: TurnAxis = {
      surface: "zalo_personal", role: "staff", modes: ["notebook", "astro_self"], blocks: ["base", "owner_agent"], userHash: want.user_hash, traceId: want.trace_id,
      tenantId: 7, accountId: "100001", capture: { files: true, remember: true }, anchorMsgId: "m", captured: 1, rememberCalls: 0, packsRead: [],
    };
    const ev = tc.buildTurnCompleteEvent({ axis, answer: "Dạ", finishReason: "stop", model: "m", tokens: { prompt: 1, completion: 2 }, spans: { t_recv: 0 }, trace: [] });
    assert.deepEqual(Object.keys(ev).sort(), Object.keys(want).sort());
    assert.equal(ev.contract, want.contract);
    assert.equal(ev.role, "staff");
    assert.equal(ev.user_hash, want.user_hash);
    assert.equal(ev.idempotency_key, want.idempotency_key, "khoá idempotency không đổi hình dạng");
    const owner = tc.buildTurnCompleteEvent({ axis: { ...axis, role: "owner" }, answer: "Dạ", finishReason: "stop", model: "m", tokens: { prompt: 1, completion: 2 }, spans: {}, trace: [] });
    assert.equal(owner.contract, "twin-agent-turn-complete@1.0.0");
    assert.equal("user_hash" in owner, false);
  });
});
