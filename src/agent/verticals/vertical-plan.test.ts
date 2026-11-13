// @axis twin-agent-axis@1 mode vertical
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { taaDir } from "../../../contracts/checksum.js";
import type { AccountConfig } from "../../config/account-store.js";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import { thanhKetQuaStream, type KetQuaGenerate } from "../streaming-model-test-helper.js";

/**
 * PHASE-0.89 S89-B11 (doc 41 §1 `capability: vertical.<id>`): the Hub's plan flag excludes a vertical -> `vertical_not_in_plan`
 * BEFORE any model call; a snapshot that does not mention the key (older Hub) or an allowed one runs as today.
 */

type Json = Record<string, any>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(taaDir(), `${name}.json`), "utf8")) as Json;
const KEY = 7;
const account: AccountConfig = {
  id: "100001", label: "Shop", enabled: true, agentId: "khong-co-agent-nay", allowlist: { mode: "all", userIds: [] },
  groupRequireMention: true, respondToGroups: true, groupPassiveListen: true, autoReactEnabled: false, autoReactIcon: "heart",
  typingIndicatorEnabled: false, disabledTools: [], ownerUserId: "1234567890123456789", autoKickFloodEnabled: false, tenantId: KEY,
  mode: "auto", officeHours: null, pauseOnManualReply: false, aiEnabled: true, status: "connected", zaloUid: "", draining: false,
};
const USAGE = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } };
const answer = (text: string): KetQuaGenerate => ({ content: [{ type: "text", text }], finishReason: "stop", usage: USAGE, warnings: [] }) as never;

let dataDir: string;
let web: typeof import("../web-turn.js");
let store: typeof import("../../brain-core/entitlement/store.js");
let schema: typeof import("../../brain-core/entitlement/schema.js");
let s81Body: typeof import("../../brain-core/s81-fixture.js").s81Body;

before(async () => {
  dataDir = setupTestEnv();
  web = await import("../web-turn.js");
  store = await import("../../brain-core/entitlement/store.js");
  schema = await import("../../brain-core/entitlement/schema.js");
  s81Body = (await import("../../brain-core/s81-fixture.js")).s81Body;
});
after(async () => {
  await (await import("../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

const put = async (capabilities: Json | undefined) => {
  await store.putSnapshot(
    schema.tenantSnapshotSchema.parse({ ...s81Body<Record<string, unknown>>("tenant-snapshot.put"), key_id: KEY, updated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString(), ...(capabilities ? { capabilities } : {}) }),
  );
  store.resetSnapshotCache();
};
const run = async (vertical: string) => {
  let modelCalls = 0;
  const frames: Json[] = [];
  const base = fx("turn.gpt").request.body; // customer
  const model = new MockLanguageModelV4({ doStream: async () => { modelCalls++; return thanhKetQuaStream(answer("Điều 5…")); } });
  const out = await web.runWebTurn(web.webTurnEnvelopeSchema.parse({ ...base, tenant: { key_id: KEY }, vertical }), account, (f) => frames.push(f), { resolveModel: () => model });
  return { out, frames, modelCalls };
};

describe("vertical plan gate (S89-B11)", () => {
  it("explicit allowed:false ⇒ vertical_not_in_plan, no model call, only that vertical", async () => {
    await put({ "vertical.law": { allowed: false, reason: "plan_excludes_tool" } });
    const r = await run("law");
    assert.equal(r.out.ok, false);
    assert.equal(r.frames.find((f) => f.type === "error")!.code, "vertical_not_in_plan");
    assert.equal(r.modelCalls, 0);
    const other = await run("tax");
    assert.ok(other.out.ok, "another vertical of the same tenant still runs");
  });

  it("allowed:true, or a snapshot that does not mention the key ⇒ runs as today", async () => {
    await put({ "vertical.law": { allowed: true } });
    assert.ok((await run("law")).out.ok);
    await put(undefined);
    assert.ok((await run("law")).out.ok);
  });
});
