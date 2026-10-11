// @axis twin-agent-axis@1 block owner_agent
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { ParsedMessage } from "./zalo-message-parser.js";

/**
 * PHASE-0.87 - "Thử bot" `as_role` / `as_modes` (BC §4 self-check): owner = the bundle principal of the number, modes
 * narrowed to what the principal really has (never widened), groups are always customer, no axis when not asked.
 */

let dataDir: string;
let tt: typeof import("./test-turn.js");

const HASH = "ab".repeat(32);
const account = (withPrincipal = true) =>
  ({
    id: "100001",
    tenantId: 7,
    ownerAgent: withPrincipal
      ? { enabled: true, principal: { userHash: HASH, modes: ["notebook", "sales"], uidVerifiedAt: null }, capture: { files: true, remember: true }, ownerKnowledgeRef: "" }
      : null,
  }) as never;
const msg = (isGroup = false) => ({ isGroup }) as ParsedMessage;

before(async () => {
  dataDir = setupTestEnv();
  tt = await import("./test-turn.js");
});

after(async () => {
  cleanupTestEnv(dataDir);
});

describe("Thử bot · as_role / as_modes", () => {
  it("không hỏi vai ⇒ không axis (đường cũ)", () => {
    assert.equal(tt.testAxisOf({ account: account(), text: "x" }, msg()), undefined);
  });

  it("owner ⇒ principal của bundle; as_modes chỉ thu hẹp, không nới (mode lạ bị bỏ)", () => {
    const a = tt.testAxisOf({ account: account(), text: "x", asRole: "owner", asModes: ["sales", "deep_analysis"] }, msg())!;
    assert.equal(a.role, "owner");
    assert.equal(a.userHash, HASH);
    assert.deepEqual(a.modes, ["sales"], "deep_analysis principal không có ⇒ không được thêm");
    assert.deepEqual(tt.testAxisOf({ account: account(), text: "x", asRole: "owner" }, msg())!.modes, ["notebook", "sales"]);
  });

  it("owner trong nhóm / số chưa có principal / as_role customer ⇒ khách", () => {
    for (const a of [
      tt.testAxisOf({ account: account(), text: "x", asRole: "owner" }, msg(true)),
      tt.testAxisOf({ account: account(false), text: "x", asRole: "owner" }, msg()),
      tt.testAxisOf({ account: account(), text: "x", asRole: "customer" }, msg()),
    ]) {
      assert.equal(a!.role, "customer");
      assert.deepEqual(a!.modes, []);
      assert.equal(a!.userHash, "");
    }
  });
});

describe("Thử bot · as_role staff (W2-8)", () => {
  it("nhân sự trong bundle ⇒ vai staff, mode của chính họ (as_modes chỉ thu hẹp); hash lạ / hash chủ / trong nhóm ⇒ khách", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const { taaDir } = await import("../../contracts/checksum.js");
    const { ownerAgentBundleSchema, ownerAgentFromBundle } = await import("../config/owner-agent-block.js");
    const fxStaff = JSON.parse(fs.readFileSync(path.join(taaDir(), "bundle.owner_agent.staff.json"), "utf8")) as { account: { owner_agent: unknown } };
    const block = ownerAgentFromBundle(ownerAgentBundleSchema.parse(fxStaff.account.owner_agent)).block;
    const acc = { id: "100001", tenantId: 7, ownerAgent: block } as never;
    const B = "bb22".repeat(16);
    const a = tt.testAxisOf({ account: acc, text: "x", asRole: "staff", asUserHash: B, asModes: ["sales", "deep_analysis"] }, msg())!;
    assert.equal(a.role, "staff");
    assert.equal(a.userHash, B);
    assert.deepEqual(a.modes, ["sales"]);
    assert.ok(tt.testAxisOf({ account: acc, text: "x", asRole: "staff", asUserHash: B }, msg())!.modes.includes("customers"));
    for (const [h, group] of [["ee55".repeat(16), false], [block.principal!.userHash, false], [B, true]] as const) {
      const c = tt.testAxisOf({ account: acc, text: "x", asRole: "staff", asUserHash: h }, msg(group))!;
      assert.equal(c.role, "customer");
      assert.equal(c.userHash, "");
    }
    assert.equal(tt.testAxisOf({ account: acc, text: "x", asRole: "staff", asUserHash: "cc33".repeat(16) }, msg())!.role, "customer", "nhân sự không có mode nào ⇒ khách");
  });
});
