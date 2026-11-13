import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { taaDir } from "../../contracts/checksum.js";
import { ownerAgentBundleSchema, ownerAgentFromBundle } from "../config/owner-agent-block.js";
import { contactOut, personIdOfRole } from "./contact-ref.js";

/** PHASE-0.90 S90-Z4 (R-CID-11): ContactOut carries hashes only; one person ⇒ one person_ref on every channel */

const fx = JSON.parse(fs.readFileSync(path.join(taaDir(), "bundle.owner_agent.person.json"), "utf8")) as Record<string, any>;
const block = ownerAgentFromBundle(ownerAgentBundleSchema.parse(fx.account.owner_agent)).block;
const OWNER = fx.account.owner_agent.principal;

describe("contact-ref (S90-Z4)", () => {
  it("chủ trên Zalo và trên web: platform_ref khác, person_ref giống; không có UID/person id thô", () => {
    const person = personIdOfRole(block, "owner", OWNER.user_hash);
    assert.equal(person, OWNER.person_id);
    const zalo = contactOut(7, "zalo", fx.account.account_id, fx.account.policy.owner_uid, person);
    const web = contactOut(7, "wp", "inst_7f3a", "1", person);
    assert.notEqual(zalo.platform_ref, web.platform_ref);
    assert.equal(zalo.person_ref, web.person_ref);
    const text = JSON.stringify([zalo, web]);
    assert.doesNotMatch(text, new RegExp(`${fx.account.policy.owner_uid}|${OWNER.person_id}`));
  });

  it("cùng UID ở tenant khác ⇒ platform_ref khác (khoá luôn có tenant)", () => {
    assert.notEqual(contactOut(7, "zalo", "100001", "123").platform_ref, contactOut(8, "zalo", "100001", "123").platform_ref);
  });

  it("khách / hash không khớp / khối tắt ⇒ không person (không đoán)", () => {
    assert.equal(personIdOfRole(block, "customer", OWNER.user_hash), null);
    assert.equal(personIdOfRole(block, "owner", "ab".repeat(32)), null);
    assert.equal(personIdOfRole({ ...block, enabled: false }, "owner", OWNER.user_hash), null);
    assert.equal(contactOut(7, "zalo", "1", "2").person_ref, undefined);
  });

  it("nhân sự: person của đúng dòng staff", () => {
    const s = fx.account.owner_agent.staff[0];
    assert.equal(personIdOfRole(block, "staff", s.user_hash), s.person_id);
  });
});
