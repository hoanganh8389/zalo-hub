// [2026-12-07 10:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q7 — a nudge makes the tenant due now; the doc-reads line says it in words
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { entryMetaKickPending, kickEntryMetaTenant, resetEntryMetaSweepStatus, startEntryMetaSweep, stopEntryMetaSweep, sweepEntryMeta } from "./entry-meta-sweep.js";
import { readerStatusText } from "../../web/src/reader-status.js";

const listed = (items: unknown[]) => ({ ok: true as const, result: { content: [{ type: "text", text: JSON.stringify({ ok: true, data: { items, total: items.length } }) }], structuredContent: { ok: true, data: { items, total: items.length } } } });
const webHome = [{ id: "web-77", tenantId: 77, enabled: false, ownerUserId: "", ownerAgent: { enabled: true, principal: { userHash: "b".repeat(64) } } }] as never;

describe("kho nudge (S153-Q7)", () => {
  afterEach(() => {
    stopEntryMetaSweep();
    resetEntryMetaSweepStatus();
  });

  it("không có nhịp quét ⇒ not_running, vẫn ghi nhận lần báo", async () => {
    assert.equal(kickEntryMetaTenant(77), "not_running");
    const calls: string[] = [];
    await sweepEntryMeta({ accounts: async () => webHome, call: (async (_s: unknown, tool: string) => { calls.push(tool); return listed([]); }) as never, planClosed: async () => "", queue: () => "queued" });
    const { entryMetaSweepStatus } = await import("./entry-meta-sweep.js");
    const st = entryMetaSweepStatus().tenants.find((t) => t.tenant_id === 77);
    assert.ok(st?.nudged_at, "the sweep line carries the nudge time");
  });

  it("lượt quét vừa chạy, báo tệp mới ⇒ chờ đọc quét lại ngay (không chờ 5 phút)", async () => {
    let finds = 0;
    const deps = { accounts: async () => webHome, call: (async () => { finds++; return listed([]); }) as never, planClosed: async () => "", queue: () => "queued" as never };
    await sweepEntryMeta(deps);
    const after1 = finds;
    await sweepEntryMeta(deps); // nothing due: the beat already ran
    assert.equal(finds, after1);
    kickEntryMetaTenant(77);
    await sweepEntryMeta(deps);
    assert.ok(finds > after1, "the nudged tenant is scanned again at once");
  });

  it("nhịp quét đang chạy ⇒ scheduled, một lượt chung cho nhiều lần báo", () => {
    startEntryMetaSweep({ accounts: async () => [] });
    assert.equal(kickEntryMetaTenant(77), "scheduled");
    assert.equal(kickEntryMetaTenant(77), "scheduled");
    assert.equal(entryMetaKickPending(), true);
  });

  it("dòng trạng thái: gói chưa tới máy đọc ⇒ đỏ, nói rõ mã", () => {
    const r = readerStatusText({ tenant_id: 77, at: new Date().toISOString(), pending_total: 6, none_total: 0, failed_total: 0, queued: 0, via: "web_home", plan_closed: "snapshot_missing" }, 5);
    assert.equal(r.tone, "bad");
    assert.match(r.text, /snapshot_missing/);
    assert.match(r.text, /Hub chưa gửi quyền gói/);
    assert.equal(readerStatusText(null, 5).tone, "warn");
  });
});
