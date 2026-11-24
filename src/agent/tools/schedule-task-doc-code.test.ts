// [2026-10-18 02:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A3-2 (W3) — a reminder about ONE document of the register
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import type { TurnAxis } from "../turn-axis.js";

let dataDir: string;
let actions: typeof import("./schedule-task-actions.js");
let schema: typeof import("./schedule-task-tool-schema.js");
let mirror: typeof import("../../scheduler/scheduled-job-mirror.js");
let store: typeof import("../../brain-core/packs/store.js");

const HASH = "c".repeat(64);
before(async () => {
  dataDir = setupTestEnv();
  actions = await import("./schedule-task-actions.js");
  schema = await import("./schedule-task-tool-schema.js");
  mirror = await import("../../scheduler/scheduled-job-mirror.js");
  store = await import("../../brain-core/packs/store.js");
  await store.replacePack(9, "acc9", { kind: "doc_index", userHash: HASH, version: "v1", asOf: "2026-10-18", items: [{ row: "doc", code: "TL-123", entry_id: 45, kind: "biz.contract", title: "Hợp đồng thuê nhà", doc_date: "2026-01-01", state: "verified", key: { end_date: "2026-12-31" } }] });
});
after(async () => {
  await (await import("../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

const axis = (role: "owner" | "customer" = "owner"): TurnAxis => ({ role, modes: ["notebook"], userHash: HASH, tenantId: 9, accountId: "acc9" }) as unknown as TurnAxis;
const ctxOf = (role: "owner" | "customer" = "owner", isGroup = false) => ({ axis: axis(role), message: { isGroup } }) as never;

describe("PHASE-0.121 A3-2 schedule_task doc_code", () => {
  it("schema keeps a well-formed code on create (any kind), normalises case, drops a malformed one", () => {
    const base = { action: "create", name: "Nhắc gia hạn", kind: "message", payload: "Hợp đồng thuê nhà sắp hết hạn", schedule: { kind: "once", date: "2026-12-01", time: "09:00" } };
    const ok = schema.scheduleTaskInputSchema.parse({ ...base, doc_code: "tl-123" }) as { doc_code?: string };
    assert.equal(ok.doc_code, "TL-123");
    const bad = schema.scheduleTaskInputSchema.safeParse({ ...base, doc_code: "hợp đồng" });
    assert.ok(!bad.success || !(bad.data as { doc_code?: string }).doc_code, "a bad code is never kept");
  });

  it("refusal: code must be in the asker's own register; group / customer refused", async () => {
    assert.equal(await actions.bizcityDocReminderRefusal(ctxOf(), "TL-123"), "");
    assert.match(await actions.bizcityDocReminderRefusal(ctxOf(), "TL-999"), /Không có TL-999 trong sổ/);
    assert.match(await actions.bizcityDocReminderRefusal(ctxOf("owner", true), "TL-123"), /chat 1-1/);
    assert.match(await actions.bizcityDocReminderRefusal(ctxOf("customer"), "TL-123"), /Chỉ chủ\/nhân sự/);
  });

  it("the calendar mirror carries the code as source_ref (read from the name), nothing when the name has none", () => {
    assert.equal(mirror.jobSourceRef("Nhắc gia hạn hợp đồng (TL-123)"), "TL-123");
    assert.equal(mirror.jobSourceRef("Nhắc uống nước"), "");
    const job = { id: "j1", name: "Nhắc gia hạn (TL-123)", kind: "message", scheduleKind: "once", nextRunAt: null, lastRunAt: null, lastStatus: null, runCount: 0, accountId: "acc9" } as never;
    assert.equal(mirror.mirrorArgs(job, "active").source_ref, "TL-123");
    const plain = { ...(job as object), name: "Nhắc uống nước" } as never;
    assert.ok(!("source_ref" in mirror.mirrorArgs(plain, "active")));
  });
});
