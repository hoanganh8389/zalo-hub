import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
before(() => {
  dataDir = setupTestEnv();
});
after(async () => {
  const { closeDatabase } = await import("../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("brain-core index (A1.1)", () => {
  it("import được, export đủ bề mặt công khai", async () => {
    const bc = await import("./index.js");
    for (const k of ["tenantOfTurn", "evaluate", "chooseModel", "tenantLanguageModel", "putPlatformConfig", "providersHealth", "resolveTenantPersona", "sumUsage", "recordLlmUsage", "startSpans", "saveTurnMeta", "retrieveKnowledge", "syncTenantKnowledge", "resolveTurnContext", "startBrainCore"]) {
      assert.equal(typeof (bc as Record<string, unknown>)[k], "function", k);
    }
  });
});
