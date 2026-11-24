/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-16 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I4 — user-workspace@1: fixture dùng chung + luật + chọn kết nối mặc định (Q116-21)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { s116Dir } from "../../../contracts/checksum.js";
import { findPersonalKey, parseUserWorkspace, pickConnection, riskRank, type UserWorkspace } from "./user-workspace.js";

type Json = Record<string, unknown>;
const fixture = JSON.parse(fs.readFileSync(path.join(s116Dir(), "user-workspace.v1.json"), "utf8")) as { valid: Json; invalid: { why: string; patch: Record<string, unknown>; code: string }[] };
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** đặt giá trị theo đường dẫn chấm ("connections.0.access_token"); "a.b.c" trong khoá ghép sâu */
function setPath(obj: Json, dotted: string, value: unknown): void {
  const parts = dotted.split(".");
  let cur: Record<string, unknown> | unknown[] = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    const next = (cur as Record<string, unknown>)[p] as Record<string, unknown> | unknown[];
    cur = next;
  }
  (cur as Record<string, unknown>)[parts[parts.length - 1]] = value;
}

describe("PHASE-0.116 user-workspace@1", () => {
  it("W1 gói hợp lệ của fixture được nhận; Hub điền tenant_ref (site không gửi)", () => {
    const r = parseUserWorkspace(fixture.valid);
    assert.ok(r.ok, r.ok ? "" : r.message);
    const withTenant = parseUserWorkspace({ ...fixture.valid, tenant_ref: "k4476" });
    assert.ok(withTenant.ok);
  });

  for (const c of fixture.invalid) {
    it(`W2 từ chối: ${c.why}`, () => {
      const bad = clone(fixture.valid);
      for (const [k, v] of Object.entries(c.patch)) setPath(bad, k, v);
      const r = parseUserWorkspace(bad);
      assert.equal(r.ok, false);
      if (!r.ok) assert.equal(r.code, c.code, r.message);
    });
  }

  it("W3 findPersonalKey quét sâu cả mảng; chỉ bắt KHOÁ, không bắt giá trị", () => {
    assert.equal(findPersonalKey({ a: [{ b: { phone: "x" } }] }), "a[0].b.phone");
    assert.equal(findPersonalKey({ label: "phone", note: "email me" }), "");
    assert.equal(findPersonalKey(fixture.valid), "");
  });

  it("W4 bậc: R0 < R1 < R2 < R3", () => {
    assert.ok(riskRank("R0") < riskRank("R1") && riskRank("R2") < riskRank("R3"));
  });
});

describe("PHASE-0.116 pickConnection (Q116-21: hỏi lại, đề xuất kết nối mặc định)", () => {
  const ws = (parseUserWorkspace(fixture.valid) as { ok: true; value: UserWorkspace }).value;

  it("P1 một kết nối ⇒ dùng luôn, không hỏi", () => {
    const r = pickConnection(ws, "fb_composio", { interactive: true });
    assert.equal(r.kind, "use");
    if (r.kind === "use") assert.equal(r.connection.ref, "page:309638961896174");
  });

  it("P2 nhiều kết nối + lượt có người + câu không rõ ⇒ hỏi, ĐỀ XUẤT mặc định đứng đầu", () => {
    const r = pickConnection(ws, "gmail", { interactive: true });
    assert.equal(r.kind, "ask");
    if (r.kind === "ask") {
      assert.equal(r.default.ref, "composio:ca_A");
      assert.deepEqual(r.options.map((o) => o.ref), ["composio:ca_A", "composio:ca_B"]);
    }
  });

  it("P3 user nói rõ (theo nhãn hoặc ref, không phân biệt hoa thường) ⇒ dùng đúng cái đó; nói không khớp ⇒ hỏi lại", () => {
    const byLabel = pickConnection(ws, "gmail", { interactive: true, hint: "gmail SHOP" });
    assert.equal(byLabel.kind, "use");
    if (byLabel.kind === "use") assert.equal(byLabel.connection.ref, "composio:ca_B");
    const byRef = pickConnection(ws, "gmail", { interactive: true, hint: "composio:ca_B" });
    assert.equal(byRef.kind === "use" && byRef.connection.ref, "composio:ca_B");
    assert.equal(pickConnection(ws, "gmail", { interactive: true, hint: "hộp thư lạ" }).kind, "ask");
  });

  it("P4 việc nền (không có người) ⇒ dùng mặc định và ĐÁNH DẤU để kết quả ghi rõ đã dùng kết nối nào", () => {
    const r = pickConnection(ws, "gmail", { interactive: false });
    assert.equal(r.kind, "use");
    if (r.kind === "use") assert.deepEqual([r.connection.ref, r.noted], ["composio:ca_A", true]);
  });

  it("P5 connector chưa có kết nối ⇒ none; kết nối tạm dừng không được chọn", () => {
    assert.equal(pickConnection(ws, "drive", { interactive: true }).kind, "none");
    const paused = clone(ws);
    paused.connections.find((c) => c.ref === "composio:ca_B")!.status = "paused";
    const r = pickConnection(paused, "gmail", { interactive: true });
    assert.equal(r.kind, "use", "chỉ còn một kết nối hoạt động ⇒ không cần hỏi");
  });
});
