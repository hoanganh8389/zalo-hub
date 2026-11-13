// [2026-11-13 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-14 B6 — mô hình trang Tools theo phạm vi
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyChanges, isOff, normalizeTab, riskyTurnOn, rowMatches, sectionsOf, type MatrixTool } from "./tools-matrix-model";

const sc = (domain: string) => ({ domain, domainLabel: domain, flows: [], surfaces: [], skills: [] });
const T: MatrixTool[] = [
  { key: "web_search", label: "Tra web", available: true, scope: sc("research"), contexts: { "zalo.owner": "ok", "zalo.customer": "ok", "zalo.group": "ok", "channel.customer": "ok" }, risk: "R0" },
  { key: "kick_member", label: "Kick", available: true, scope: sc("zalo_group"), contexts: { "zalo.owner": "ok", "zalo.customer": "na", "zalo.group": "ok", "channel.customer": "na" }, risk: "R2" },
  { key: "group_brief", label: "Tóm tắt nhóm", available: true, scope: sc("zalo_group"), contexts: { "zalo.owner": "ok", "zalo.customer": "na", "zalo.group": "ok", "channel.customer": "na" }, risk: "R0" },
  { key: "notebook_remember", label: "Ghi nhớ", available: true, scope: sc("brain"), contexts: { "zalo.owner": "ok", "zalo.customer": "owner_only", "zalo.group": "na", "channel.customer": "owner_only" }, risk: "R1" },
  { key: "place_order", label: "Đặt hàng", available: true, scope: sc("commerce"), contexts: { "zalo.owner": "na", "zalo.customer": "na", "zalo.group": "na", "channel.customer": "ok" }, risk: "R3" },
];
const fold = (s: string) => s.toLowerCase();

describe("tools-matrix-model", () => {
  it("tab: Zalo không có place_order, Kênh khác không có quản lý nhóm; Quản lý nhóm + Trợ lý nhóm tách riêng", () => {
    const z = sectionsOf(T, "zalo", null);
    assert.ok(!z.flatMap((s) => s.items).some((t) => t.key === "place_order"));
    assert.deepEqual(z.find((s) => s.id === "__group_admin")?.items.map((t) => t.key), ["kick_member"]);
    assert.deepEqual(z.find((s) => s.id === "__group_assist")?.items.map((t) => t.key), ["group_brief"]);
    const o = sectionsOf(T, "other", null).flatMap((s) => s.items.map((t) => t.key));
    assert.ok(o.includes("place_order") && !o.includes("kick_member"));
    assert.equal(normalizeTab("other"), "other");
    assert.equal(normalizeTab("x"), "zalo");
  });

  it("tắt một ngữ cảnh ⇒ mục có tiền tố; tắt hết ngữ cảnh ⇒ gom về mục trần", () => {
    let l = applyChanges([], new Map([["web_search|zalo.customer", false]]), T);
    assert.deepEqual(l, ["zalo.customer:web_search"]);
    assert.ok(isOff(l, "web_search", "zalo.customer") && !isOff(l, "web_search", "zalo.owner"));
    l = applyChanges(l, new Map([["web_search|zalo.owner", false], ["web_search|zalo.group", false], ["web_search|channel.customer", false]]), T);
    assert.deepEqual(l, ["web_search"]);
  });

  it("bật một cột của tool đang tắt trần ⇒ bỏ mục trần, các cột khác vẫn tắt (Q001-14b)", () => {
    const l = applyChanges(["kick_member"], new Map([["kick_member|zalo.group", true]]), T);
    assert.deepEqual(l, ["zalo.owner:kick_member"]);
  });

  it("mục lạ trong DB bị bỏ khi lưu; R2/R3 bật ⇒ cảnh báo", () => {
    assert.deepEqual(applyChanges(["khong_co", "zalo.xx:web_search", "rename_group"], new Map(), T), []);
    assert.equal(riskyTurnOn(new Map([["kick_member|zalo.group", true]]), T), true);
    assert.equal(riskyTurnOn(new Map([["kick_member|zalo.group", false]]), T), false);
  });

  it("lọc: Đã tắt / Khoá / tìm theo tên", () => {
    const l = ["zalo.customer:web_search"];
    assert.equal(rowMatches(T[0]!, "zalo", l, "", new Set(["off"]), fold), true);
    assert.equal(rowMatches(T[3]!, "zalo", l, "", new Set(["locked"]), fold), true);
    assert.equal(rowMatches(T[2]!, "zalo", l, "", new Set(["off"]), fold), false);
    assert.equal(rowMatches(T[0]!, "zalo", l, "tra", new Set(), fold), true);
  });
});
