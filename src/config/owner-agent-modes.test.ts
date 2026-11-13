// @axis twin-agent-axis@1 block owner_agent
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { taaDir } from "../../contracts/checksum.js";
import { KNOWN_AGENT_MODES, ownerAgentBundleSchema, ownerAgentFromBundle } from "./owner-agent-block.js";

/**
 * PHASE-0.90 Q90-9 - the site's new agent mode `channel` (post / reply on Facebook and Messenger, admin by default, staff must be
 * granted) reaches the cell as a normal mode: kept on the principal and on staff, while a mode nobody declared is still dropped.
 */
const bundle = () => JSON.parse(fs.readFileSync(path.join(taaDir(), "bundle.owner_agent.json"), "utf8")).account.owner_agent as Record<string, any>;

describe("owner-agent-block · mode channel (Q90-9)", () => {
  it("channel is a known mode", () => {
    assert.ok((KNOWN_AGENT_MODES as readonly string[]).includes("channel"));
  });

  it("principal and staff keep channel; an undeclared mode is dropped and reported, never an error", () => {
    const b = bundle();
    b.principal.modes = ["notebook", "channel", "hack"];
    const r = ownerAgentFromBundle(ownerAgentBundleSchema.parse(b));
    assert.deepEqual(r.block!.principal!.modes, ["notebook", "channel"]);
    assert.ok(r.ignoredModes.some((x) => x.includes("hack")), "the unknown mode is listed as ignored");
    assert.ok(!r.ignoredModes.some((x) => x.includes("channel")), "channel is not ignored");
  });
});
