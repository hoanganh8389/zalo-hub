import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { cidDir } from "../../../contracts/checksum.js";
import { CHANNEL_DECLARATIONS, CHANNEL_NOT_DECLARED, DECLARED_PLATFORMS, channelRoleOf, declarationOf, isDeclared, roleCeilingOf } from "./declarations.js";

const fx = JSON.parse(fs.readFileSync(path.join(cidDir(), "channel-declaration.json"), "utf8")) as Record<string, any>;

describe("channel declarations (S90-G1 cell half)", () => {
  it("the const equals the fixture: declarations, platforms and the refusal frame", () => {
    assert.deepEqual(CHANNEL_DECLARATIONS, fx.declarations);
    assert.deepEqual(DECLARED_PLATFORMS, fx.platforms);
    assert.deepEqual(CHANNEL_NOT_DECLARED, fx.refusal);
  });

  it("helpers: isDeclared / declarationOf / roleCeilingOf", () => {
    for (const p of fx.platforms as string[]) assert.equal(isDeclared(p), true, p);
    assert.equal(isDeclared("telegram"), false);
    assert.equal(declarationOf("telegram"), null);
    assert.equal(declarationOf("messenger")?.channel_ref_source, "page_id");
    assert.equal(roleCeilingOf("zalo"), "owner");
    assert.equal(roleCeilingOf("wp"), "owner");
    assert.equal(roleCeilingOf("messenger"), "customer");
    assert.equal(roleCeilingOf("nope"), null);
  });

  it("an external channel with a customer ceiling never gives more than customer", () => {
    for (const d of CHANNEL_DECLARATIONS) if (d.direction === "external" && d.max_role === "customer") assert.equal(channelRoleOf(d.platform), "customer", d.platform);
    assert.equal(channelRoleOf("nope"), null);
  });

  // [2026-10-05 04:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-B1-2 —
  it("scheduler = the site Scheduler's internal channel: declared, internal, customer by default, owner at most, platform_uid = assigner's user_hash", () => {
    const d = declarationOf("scheduler");
    assert.ok(d);
    assert.equal(d.direction, "internal");
    assert.equal(d.default_role, "customer");
    assert.equal(roleCeilingOf("scheduler"), "owner");
    assert.equal(channelRoleOf("scheduler"), "customer", "the body never raises the role: owner/staff come from the bundle");
    assert.equal(d.channel_ref_source, "client_instance_id (the site)");
    assert.match(d.platform_uid_source, /user_hash of the person who assigned the job/);
    assert.equal(d.adapter.a1, "site BizCity_Scheduler_Report_Back");
    assert.ok(DECLARED_PLATFORMS.includes("scheduler"));
  });
});
