// @axis twin-agent-axis@1 surface zalo_personal
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { taaDir } from "../../contracts/checksum.js";
import type { AgentMode, OwnerAgentBlock } from "../config/owner-agent-block.js";
import { isOwnerSender } from "./owner-sender.js";
import { resolveTurnRole } from "./turn-role.js";

/** PHASE-0.87 BC-1 - every case of `taa/turn.zalo.json` + the shared owner test (same function as the tool gates). */

type Case = {
  name: string;
  sender_uid: string;
  is_group: boolean;
  is_self: boolean;
  account_override?: { owner_uid?: string; owner_agent_principal?: boolean };
  expect: { turn: boolean; role?: string; role_evidence?: string; blocks?: string[]; modes?: string[] };
};
type Fixture = { account: { owner_uid: string; owner_agent_principal: boolean; modes: string[] }; cases: Case[] };

const fx = JSON.parse(fs.readFileSync(path.join(taaDir(), "turn.zalo.json"), "utf8")) as Fixture;

function block(principal: boolean, modes: string[]): OwnerAgentBlock {
  return {
    enabled: principal,
    principal: principal ? { userHash: "5f1c3a0b9e2d4c7a", modes: modes as AgentMode[], uidVerifiedAt: null } : null,
    capture: { files: true, remember: true },
    ownerKnowledgeRef: "",
  };
}

describe("resolveTurnRole - taa/turn.zalo.json", () => {
  for (const c of fx.cases) {
    it(c.name, () => {
      const ownerUid = c.account_override?.owner_uid ?? fx.account.owner_uid;
      const principal = c.account_override?.owner_agent_principal ?? fx.account.owner_agent_principal;
      const r = resolveTurnRole({
        account: { ownerUserId: ownerUid, ownerAgent: block(principal, fx.account.modes) },
        latest: { senderId: c.sender_uid, isGroup: c.is_group, isSelf: c.is_self },
      });
      assert.equal(r.turn, c.expect.turn);
      if (!r.turn) return;
      assert.equal(r.role, c.expect.role);
      assert.equal(r.evidence, c.expect.role_evidence);
      assert.deepEqual(r.blocks, c.expect.blocks);
      assert.deepEqual(r.modes, c.expect.modes);
      assert.equal(r.userHash !== "", r.role === "owner", "user_hash chỉ có ở lượt chủ");
    });
  }

  it("khách trùng TÊN hiển thị với chủ nhưng khác UID ⇒ customer (không có trường tên nào tham gia)", () => {
    const r = resolveTurnRole({
      account: { ownerUserId: fx.account.owner_uid, ownerAgent: block(true, ["notebook"]) },
      latest: { senderId: "999", isGroup: false, isSelf: false },
    });
    assert.ok(r.turn && r.role === "customer");
  });

  it("owner_agent.enabled=false ⇒ customer dù có principal", () => {
    const b = { ...block(true, ["notebook"]), enabled: false };
    const r = resolveTurnRole({ account: { ownerUserId: fx.account.owner_uid, ownerAgent: b }, latest: { senderId: fx.account.owner_uid, isGroup: false, isSelf: false } });
    assert.ok(r.turn && r.role === "customer");
  });
});

describe("isOwnerSender - một điều kiện chủ cho mọi năng lực chủ", () => {
  it("rỗng/khoảng trắng ⇒ không ai là chủ (fail closed), kể cả sender rỗng", () => {
    assert.equal(isOwnerSender("", ""), false);
    assert.equal(isOwnerSender("  ", "  "), false);
    assert.equal(isOwnerSender(undefined, "x"), false);
  });
  it("so sánh trực tiếp UID", () => {
    assert.equal(isOwnerSender("123", "123"), true);
    assert.equal(isOwnerSender("123", "1234"), false);
  });
});
