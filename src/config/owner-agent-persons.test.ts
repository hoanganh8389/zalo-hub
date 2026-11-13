// @axis twin-agent-axis@1 block owner_agent
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { taaDir } from "../../contracts/checksum.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * PHASE-0.90 S90-Z3 (R-CONTACT-ID R-CID-6a, fixture taa/bundle.owner_agent.person): a verified owner's Zalo row and
 * their WP row on the site become ONE person; an unverified staff Zalo row stays unlinked; a binding can never claim a
 * Zalo row; the stored block keeps person fields across a reload.
 */

type Json = Record<string, any>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(taaDir(), `${name}.json`), "utf8")) as Json;

let dataDir: string;
let contacts: typeof import("../conversation/contact-store.js");
let oab: typeof import("./owner-agent-block.js");
let persons: typeof import("./owner-agent-persons.js");

before(async () => {
  dataDir = setupTestEnv();
  contacts = await import("../conversation/contact-store.js");
  oab = await import("./owner-agent-block.js");
  persons = await import("./owner-agent-persons.js");
});

after(async () => {
  await (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("owner-agent persons (S90-Z3)", () => {
  it("bundle 1.4: chủ đã xác minh ⇒ dòng zalo + dòng wp cùng person; staff chưa xác minh ⇒ chỉ dòng wp; binding zalo bị bỏ", async () => {
    const f = fx("bundle.owner_agent.person");
    const acc = f.account;
    const { block } = oab.ownerAgentFromBundle(oab.ownerAgentBundleSchema.parse(acc.owner_agent));
    const out = await persons.linkOwnerAgentPersons(acc.account_id, acc.policy.owner_uid, block);
    assert.deepEqual(out, { linked: f.expect.linked, skipped: f.expect.skipped });

    const ownerPerson = acc.owner_agent.principal.person_id;
    assert.deepEqual((await contacts.listContactsOfPerson(0, ownerPerson)).map((r) => r.platform).sort(), f.expect.owner_rows);
    const staffPerson = acc.owner_agent.staff[0].person_id;
    assert.deepEqual((await contacts.listContactsOfPerson(0, staffPerson)).map((r) => r.platform).sort(), f.expect.staff_rows);
    const staffZalo = await contacts.getContactByKey(0, contacts.zaloContactKey(acc.account_id, acc.owner_agent.staff[0].uid));
    assert.equal(Boolean(staffZalo?.personId), f.expect.staff_zalo_row_linked, "UID chưa xác minh ⇒ không nối");
    const claimed = await contacts.getContactByKey(0, contacts.zaloContactKey(acc.account_id, "9999999999999999999"));
    assert.equal(claimed, null, "binding không bao giờ được nhận một dòng zalo");
  });

  it("person_id sai dạng ⇒ bỏ cả person (không nối gì), principal vẫn giữ; bundle 1.3 không nối gì", async () => {
    const acc = structuredClone(fx("bundle.owner_agent.person").account);
    acc.owner_agent.principal.person_id = "not-a-uuid";
    acc.owner_agent.staff = [];
    const { block } = oab.ownerAgentFromBundle(oab.ownerAgentBundleSchema.parse(acc.owner_agent));
    assert.ok(block.principal, "principal giữ");
    assert.equal(block.principal!.personId, null);
    assert.deepEqual(await persons.linkOwnerAgentPersons("100009", acc.policy.owner_uid, block), { linked: 0, skipped: 0 });
    const old = oab.ownerAgentFromBundle(oab.ownerAgentBundleSchema.parse(fx("bundle.owner_agent").account.owner_agent)).block;
    assert.deepEqual(await persons.linkOwnerAgentPersons("100010", "1234567890123456789", old), { linked: 0, skipped: 0 });
  });

  it("khối lưu (owner_agent_json) đọc lại vẫn giữ person_id + bindings", () => {
    const { block } = oab.ownerAgentFromBundle(oab.ownerAgentBundleSchema.parse(fx("bundle.owner_agent.person").account.owner_agent));
    const back = oab.parseOwnerAgentJson(JSON.stringify(block))!;
    assert.equal(back.principal!.personId, block.principal!.personId);
    assert.deepEqual(back.principal!.bindings, block.principal!.bindings);
    assert.equal(back.staff![0]!.personId, block.staff![0]!.personId);
  });
});
