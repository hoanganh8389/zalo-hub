// [2026-10-12 09:46 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B5
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../../shared/test-env-setup.js";
import type { TurnAxis } from "../../turn-axis.js";

let dataDir: string;
let mod: typeof import("./profile-tools.js");

before(async () => {
  dataDir = setupTestEnv(); // no HUB_MCP config ⇒ turnSiteScopeOf never eligible - exercises the "chưa sẵn sàng" branch
  mod = await import("./profile-tools.js");
});
after(async () => {
  await (await import("../../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

function axisOf(role: "owner" | "staff"): TurnAxis {
  return {
    surface: "zalo_personal",
    role,
    modes: ["notebook"],
    blocks: [],
    userHash: "h".repeat(64),
    traceId: "t1",
    tenantId: 7,
    accountId: "acc1",
    capture: { files: true, remember: true },
    anchorMsgId: "m1",
    packsRead: [],
    captured: 0,
    rememberCalls: 0,
    contact: { platform: "zalo", account_id: "acc1", user_hash: "h".repeat(64) } as unknown as TurnAxis["contact"],
    siteTools: [],
  };
}

describe("profile_* tools (thin site-MCP wrappers)", () => {
  it("profile_propose: staff ⇒ fixed refusal, never calls site", async () => {
    const axis = axisOf("staff");
    const t = mod.createProfileProposeTool({ axis, isolated: false });
    const out = await (t.execute as (i: unknown) => Promise<unknown>)({ family: "education", name: "Lớp 5", skills: [], schedule: [] });
    assert.deepEqual(out, { ok: false, loi: "Chỉ chủ tài khoản mới soạn/đổi hồ sơ Guru được. Nhờ chủ thực hiện việc này giúp bạn." });
  });

  it("profile_propose: owner but site has no profile.propose listed ⇒ honest 'chưa sẵn sàng', no throw", async () => {
    const axis = axisOf("owner");
    const t = mod.createProfileProposeTool({ axis, isolated: false });
    const out = await (t.execute as (i: unknown) => Promise<unknown>)({ family: "commerce", name: "Shop A", skills: [], schedule: [] });
    assert.ok(out && typeof out === "object" && (out as { ok?: unknown }).ok === false);
    assert.match((out as { loi: string }).loi, /chưa có công cụ profile\.propose/);
  });

  it("profile_set_policy: customer role (no axis role gate) ⇒ refuses", async () => {
    const axis = { ...axisOf("owner"), role: "customer" } as unknown as TurnAxis;
    const t = mod.createProfileSetPolicyTool({ axis, isolated: false });
    const out = await (t.execute as (i: unknown) => Promise<unknown>)({ direction: "hoi_ky_hon" });
    assert.deepEqual(out, { ok: false, loi: "Chỉ chủ tài khoản hoặc nhân sự mới dùng được công cụ này." });
  });

  it("profile_set_policy: staff allowed to call (not owner-only) but site tool not listed ⇒ chưa sẵn sàng", async () => {
    const axis = axisOf("staff");
    const t = mod.createProfileSetPolicyTool({ axis, isolated: false });
    const out = await (t.execute as (i: unknown) => Promise<unknown>)({ direction: "lam_nhanh_hon" });
    assert.match((out as { loi: string }).loi, /profile\.set_policy/);
  });

  it("profile_list: no axis ⇒ refuses", async () => {
    const t = mod.createProfileListTool({ axis: undefined, isolated: false });
    const out = await (t.execute as (i: unknown) => Promise<unknown>)({});
    assert.deepEqual(out, { ok: false, loi: "Chỉ chủ tài khoản hoặc nhân sự mới dùng được công cụ này." });
  });
});
