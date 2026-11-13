import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createMoreToolsTool, unavailableWords } from "./more-tools-tool.js";

// [2026-10-24 12:17 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W3-1 (AC-19) — more_tools names what the group cannot do now and why; absent dep = old answer.

type Exec = (i: { group: string }, o: { toolCallId: string; messages: never[] }) => Promise<Record<string, unknown>>;
const run = (t: ReturnType<typeof createMoreToolsTool>, group: string) => (t as unknown as { execute: Exec }).execute({ group }, { toolCallId: "t", messages: [] });

describe("PHASE-0.130 W3-1 — more_tools with unavailable capabilities", () => {
  it("adds the group's tools and lists what is not usable with words + where to fix", async () => {
    const added: string[] = [];
    const t = createMoreToolsTool({ list: () => ["connected_apps_read"], label: (k) => k, add: (ks) => added.push(...ks), unavailable: async () => [{ label: "Gửi thư Gmail", ...unavailableWords("not_connected", "panel:connect") }] });
    const r = await run(t, "apps");
    assert.deepEqual(added, ["connected_apps_read"]);
    assert.equal(r.ok, true);
    assert.deepEqual(r.unavailable, [{ label: "Gửi thư Gmail", why: "chưa kết nối", fix: "mở Bảng nhanh để kết nối" }]);
    assert.match(String(r.note_unavailable), /KHÔNG làm được/);
  });

  it("a group with no usable tool still says why (instead of only 'no tools')", async () => {
    const t = createMoreToolsTool({ list: () => [], label: (k) => k, add: () => {}, unavailable: async () => [{ label: "Đọc ô Google Sheets", ...unavailableWords("disabled", "cell:/tools#connected_apps_read") }] });
    const r = await run(t, "apps");
    assert.equal(r.ok, false);
    assert.deepEqual(r.unavailable, [{ label: "Đọc ô Google Sheets", why: "đang tắt", fix: "bật ở trang Công cụ của số" }]);
  });

  it("no unavailable dep, or it throws ⇒ the old answer (no unavailable key)", async () => {
    const t1 = createMoreToolsTool({ list: () => ["web_search"], label: (k) => k, add: () => {} });
    assert.equal("unavailable" in (await run(t1, "research")), false);
    const t2 = createMoreToolsTool({ list: () => ["web_search"], label: (k) => k, add: () => {}, unavailable: async () => { throw new Error("db"); } });
    assert.equal("unavailable" in (await run(t2, "research")), false);
  });

  it("words for every state", () => {
    assert.equal(unavailableWords("no_permission", "site:bot-studio:modes").fix, "cấp quyền ở Bot Studio");
    assert.equal(unavailableWords("degraded", "ops:/ops?view=registry").why, "đang tạm hỏng");
    assert.equal(unavailableWords("not_connected", "cell:env:COMPOSIO").fix, "quản trị cell cần bật kết nối ứng dụng");
  });
});
