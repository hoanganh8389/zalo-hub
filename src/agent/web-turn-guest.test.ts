// [2026-10-22 09:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 Q126-19 (owner: "đóng cả 4, để qua cell hết") — a /gpt/ guest (not logged in) reaches the cell:
// principal.kind web_guest + wp_user_id 0, only as a customer, only on contact.platform web_guest, never on Cell Chat; its memory id is `guest:<session>`.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { taaDir } from "../../contracts/checksum.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

type Json = Record<string, any>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(taaDir(), `${name}.json`), "utf8")) as Json;

let dataDir: string;
let web: typeof import("./web-turn.js");

before(async () => {
  dataDir = setupTestEnv();
  web = await import("./web-turn.js");
});
after(() => cleanupTestEnv(dataDir));

const guest = (over: Json = {}): Json => {
  const body = structuredClone(fx("turn.gpt").request.body) as Json;
  return {
    ...body,
    tenant: { key_id: 7 },
    role: "customer",
    modes: [],
    principal: { kind: "web_guest", ref: "", wp_user_id: 0 },
    contact: { platform: "web_guest", channel_ref: "site-1", platform_uid: "g_0123456789abcdef" },
    ...over,
  };
};

describe("web guest turn (PHASE-0.126 Q126-19)", () => {
  it("a guest envelope parses and is answered as a customer with no modes", () => {
    const env = web.webTurnEnvelopeSchema.parse(guest());
    const ax = web.webAxisOf(env, 7);
    assert.equal(ax.role, "customer");
    assert.deepEqual(ax.modes, []);
  });

  it("the logged-in fixtures still parse unchanged (wp_user, id ≥ 1)", () => {
    assert.equal(web.webTurnEnvelopeSchema.safeParse(fx("turn.gpt").request.body).success, true);
    assert.equal(web.webTurnEnvelopeSchema.safeParse(fx("turn.twinchat").request.body).success, true);
  });

  it("refuses every mixed shape: guest with an id, a user with id 0, guest as owner, guest without its channel, guest on Cell Chat", () => {
    const bad: Json[] = [
      guest({ principal: { kind: "web_guest", ref: "", wp_user_id: 5 } }),
      guest({ principal: { kind: "wp_user", ref: "", wp_user_id: 0 } }),
      guest({ role: "owner" }),
      guest({ role: "staff" }),
      guest({ contact: { platform: "wp", channel_ref: "site-1", platform_uid: "5" } }),
      guest({ contact: undefined }),
      guest({ mirror: "zalo_owner" }),
    ];
    for (const b of bad) assert.equal(web.webTurnEnvelopeSchema.safeParse(b).success, false, JSON.stringify(b.principal) + " " + String(b.role));
  });
});
