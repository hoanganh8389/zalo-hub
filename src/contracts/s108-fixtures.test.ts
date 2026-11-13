/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.108 S108-B2/B3 — fixture s108 (plan-floor@1, brain-standing@1, standing-rules cases): CHECKSUMS khớp, hình dạng đúng hợp đồng,
// công thức giá sàn trong fixture cho cùng số với công thức PHP của site (T108-26/27), không có dữ liệu thật. Site (PHP) và Hub đọc CÙNG các file này.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { computeChecksums, diffChecksums, listFixtureFiles, readChecksumManifest, s108Dir, S108_MANIFEST_CONTRACT } from "../../contracts/checksum.js";

type Json = Record<string, any>;
const load = (name: string): Json => JSON.parse(fs.readFileSync(path.join(s108Dir(), `${name}.json`), "utf8")) as Json;

/** Công thức của site (BizCity_Usage_Plan_Floor::floor_for) viết lại độc lập để fixture không thể trôi khỏi tài liệu 20 §5.1 */
function floorFor(months: number, allowance: number, f: { fee_per_number_month: number; vnd_per_mtok_billed: number; unlimited_reference_mtok: number }): number {
  if (months < 1) return 0;
  const mtok = allowance > 0 ? allowance / 1_000_000 : f.unlimited_reference_mtok;
  return Math.ceil(Math.round(months * (f.fee_per_number_month + mtok * f.vnd_per_mtok_billed) * 100) / 100 / 1000) * 1000;
}

describe("fixture s108", () => {
  // [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL2 (C-BM4) — + brain-standing.v2 (v1 đóng băng, giữ nguyên checksum)
  it("đủ bốn file, mỗi file có contract + name khớp tên file", () => {
    const files = listFixtureFiles(s108Dir()).map((f) => f.replace(/\.json$/, ""));
    assert.deepEqual(files, ["brain-standing.v1", "brain-standing.v2", "plan-floor.v1", "standing-rules.cases"]);
    for (const n of files) {
      const j = load(n);
      assert.equal(typeof j.contract, "string", n);
      assert.equal(j.name, n, n);
    }
  });
  it("CHECKSUMS.json khớp (cell, Hub và site chung một checksum)", () => {
    const manifest = readChecksumManifest(s108Dir());
    assert.ok(manifest, "thiếu CHECKSUMS.json - chạy pnpm contracts:checksum");
    assert.equal(manifest.contract, S108_MANIFEST_CONTRACT);
    assert.deepEqual(diffChecksums(computeChecksums(s108Dir()), manifest), [], "s108 lệch CHECKSUMS.json - tăng version hợp đồng rồi pnpm contracts:checksum");
  });
  it("plan-floor@1: thân gửi Hub đúng hình dạng; hai số tiền nguyên đồng; có đường đọc của site và trạng thái chưa đặt", () => {
    const f = load("plan-floor.v1");
    assert.equal(f.contract, "plan-floor@1");
    assert.equal(f.body.contract, "plan-floor@1");
    const floor = f.body.floor;
    assert.deepEqual(Object.keys(floor).sort(), ["currency", "effective_from", "fee_per_number_month", "unlimited_reference_mtok", "version", "vnd_per_mtok_billed"]);
    assert.equal(floor.currency, "VND");
    assert.ok(Number.isInteger(floor.fee_per_number_month) && Number.isInteger(floor.vnd_per_mtok_billed) && Number.isInteger(floor.version));
    assert.ok(floor.fee_per_number_month + floor.vnd_per_mtok_billed > 0);
    assert.deepEqual(Object.keys(f.responses).sort(), ["invalid", "stale", "stored", "unauthorized", "unchanged"]);
    assert.equal(f.site_read.response.body.floor.fee_per_number_month, floor.fee_per_number_month, "site đọc đúng số cell đã gửi");
    assert.equal(f.site_read.not_set.body.floor, null);
  });
  it("công thức giá sàn: mọi ca của fixture cho đúng số (site PHP chạy cùng các ca này)", () => {
    const f = load("plan-floor.v1");
    assert.ok(f.floor_cases.length >= 6);
    for (const c of f.floor_cases) {
      assert.equal(floorFor(c.months, c.allowance, f.body.floor), c.expected, c.name);
    }
  });
  it("brain-standing@1: mỗi tenant đúng bộ trường, nhãn luật đúng, không trường nhạy cảm", () => {
    const f = load("brain-standing.v1");
    assert.equal(f.body.contract, "brain-standing@1");
    for (const t of f.body.tenants) {
      assert.deepEqual(Object.keys(t).sort(), ["active_streak_days", "customer_turns_30d", "customers_30d", "first_active_day", "groups_active_30d", "key_id", "metric_rules", "numbers_active_7d", "numbers_total", "tenant_id", "tool_calls_ok_30d"]);
      assert.equal(t.metric_rules, "cap20_customer_only@1");
      assert.ok(t.numbers_active_7d <= t.numbers_total, "số chạy không thể nhiều hơn số đã tạo");
      assert.ok(t.customers_30d <= t.customer_turns_30d, "khách không thể nhiều hơn lượt");
    }
    assert.doesNotMatch(JSON.stringify(f.body), /contact_ref|phone|message|usd|vnd|revenue|price/i);
  });
  // [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL2 (doc 35 C-BM4) — @2 = đúng bộ trường @1 + 6 trường cộng thêm; số nguyên; id nhiệm vụ đúng mẫu; trần 60 / 3
  it("brain-standing@2: bộ trường @1 + reputation_365, form_30, praise_30d, complaints_30d, missions_done, next_missions", () => {
    const v1 = load("brain-standing.v1");
    const f = load("brain-standing.v2");
    assert.equal(f.contract, "brain-standing@2");
    assert.equal(f.body.contract, "brain-standing@2");
    assert.equal(f.request.path, v1.request.path, "cùng route với @1");
    const extra = ["complaints_30d", "form_30", "missions_done", "next_missions", "praise_30d", "reputation_365"];
    const MISSION = /^(?:connect_zalo|guru_bound|first_10_replies|case:B145-\d{2}|group:[A-D])$/;
    for (const t of f.body.tenants) {
      assert.deepEqual(Object.keys(t).sort(), [...Object.keys(v1.body.tenants[0]), ...extra].sort());
      for (const k of ["reputation_365", "form_30", "praise_30d", "complaints_30d"]) assert.ok(Number.isInteger(t[k]), k);
      assert.ok(t.praise_30d >= 0 && t.complaints_30d >= 0);
      assert.ok(Array.isArray(t.missions_done) && t.missions_done.length <= 60);
      assert.ok(Array.isArray(t.next_missions) && t.next_missions.length <= 3);
      for (const m of [...t.missions_done, ...t.next_missions]) assert.match(m, MISSION);
    }
    assert.doesNotMatch(JSON.stringify(f.body), /contact_ref|phone|message|usd|vnd|revenue|price/i);
  });
  it("standing-rules: có các ca bắt buộc (spam 100, đúng trần, trên trần, trần theo NGÀY, khách rỗng) và mỗi ca có expect", () => {
    const f = load("standing-rules.cases");
    assert.equal(f.rule, "cap20_customer_only@1");
    assert.equal(f.cap, 20);
    const names = f.cases.map((c: Json) => c.name).join(" | ");
    for (const must of ["100 turns", "exactly at the cap", "one over the cap", "PER DAY", "no contact"]) assert.match(names, new RegExp(must));
    for (const c of f.cases) assert.ok(c.expect && Number.isInteger(c.expect.turns) && Number.isInteger(c.expect.customers), c.name);
    assert.ok(f.streak_cases.length >= 5);
  });
  it("không có dữ liệu thật: không số điện thoại VN, không UID Zalo", () => {
    const text = ["plan-floor.v1", "brain-standing.v1", "brain-standing.v2", "standing-rules.cases"].map((n) => JSON.stringify(load(n))).join("\n");
    assert.doesNotMatch(text, /\b0[35789]\d{8}\b/);
    assert.doesNotMatch(text, /\+84\d{9}/);
  });
});
