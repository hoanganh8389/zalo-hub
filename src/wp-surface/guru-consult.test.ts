/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G4b/F2b/B7 — profile Guru `consult` + `product_cat_ids` ⇒ GuruTurn (fixture consult/guru.profile.consult.json)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { consultDir } from "../../contracts/checksum.js";
import { CUSTOMER_TOOLS_ALLOWED, customerToolsOf } from "../brain-core/mcp/site-tools.js";
import { bizcityGuruConsultOf, bizcityProductCatIdsOf } from "./guru-context-client.js";

type Case = { name: string; raw: Record<string, unknown>; expect: { customer_tools: string[]; product_cat_ids: number[]; consult: { enabled: boolean; min_score: number } } };
const fx = JSON.parse(fs.readFileSync(path.join(consultDir(), "guru.profile.consult.json"), "utf8")) as { allowed: string[]; cases: Case[] };

describe("bizcityGuruConsultOf = fixture expect.consult (site gửi profile.consult {enabled, min_score})", () => {
  for (const c of fx.cases) {
    it(c.name, () => {
      // site lưu consult_enabled / consult_min_score; profile gửi cell dạng consult{enabled, min_score} chưa kẹp - cell kẹp lại
      const profileConsult = { ...(c.raw.consult_enabled !== undefined ? { enabled: c.raw.consult_enabled } : {}), ...(c.raw.consult_min_score !== undefined ? { min_score: c.raw.consult_min_score } : {}) };
      const t = bizcityGuruConsultOf(profileConsult);
      assert.deepEqual({ enabled: t.enabled, min_score: t.minScore }, c.expect.consult);
    });
  }
  it("thiếu khoá ⇒ {true, 60}; 30 ⇒ 40; 95 ⇒ 90; sai kiểu ⇒ mặc định", () => {
    assert.deepEqual(bizcityGuruConsultOf(undefined), { enabled: true, minScore: 60 });
    assert.deepEqual(bizcityGuruConsultOf({ min_score: 30 }), { enabled: true, minScore: 40 });
    assert.deepEqual(bizcityGuruConsultOf({ min_score: 95 }), { enabled: true, minScore: 90 });
    assert.deepEqual(bizcityGuruConsultOf({ enabled: "no", min_score: "x" }), { enabled: true, minScore: 60 });
    assert.deepEqual(bizcityGuruConsultOf({ enabled: false }), { enabled: false, minScore: 60 });
  });
});

describe("bizcityProductCatIdsOf + CUSTOMER_TOOLS_ALLOWED (B7)", () => {
  it("số nguyên dương, không trùng; sai kiểu ⇒ []", () => {
    assert.deepEqual(bizcityProductCatIdsOf([30, "31", 30, -1, 0, 2.5, "x"]), [30, 31]);
    assert.deepEqual(bizcityProductCatIdsOf("30"), []);
    assert.deepEqual(bizcityProductCatIdsOf(undefined), []);
  });
  it("danh sách cell = `allowed` của fixture, đúng thứ tự; customerToolsOf giữ thứ tự đó và bỏ tool lạ", () => {
    assert.deepEqual([...CUSTOMER_TOOLS_ALLOWED], fx.allowed);
    assert.deepEqual(customerToolsOf(["order.create", "automation.run_scenario", "commerce.search_products"]), ["commerce.search_products", "automation.run_scenario"]);
  });
});
