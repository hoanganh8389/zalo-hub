/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.108 S108-B2 — giá sàn gói số Zalo (plan-floor@1): kiểm số chủ nhập, thân gửi Hub khớp fixture, KHÔNG gửi khi chưa đặt / chưa tới giờ,
// kết quả các trạng thái HTTP, gợi ý đơn giá, lưu tăng `version` và đọc lại.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, describe, it } from "node:test";
import { s108Dir } from "../../../contracts/checksum.js";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import type { PlanFloorConfig } from "./plan-floor.js";

// plan-floor.ts imports config/env.ts: the env MUST point at a throwaway data dir BEFORE it is imported, otherwise the DB test below writes into the developer's real
// data/zalo-agent.db (this happened once — see the cleanup note in 40-MASTER-CHECKLIST). Hence setupTestEnv() first, then a dynamic import.
const dataDir = setupTestEnv();
const {
  buildPlanFloorBody, lastPlanFloorPush, loadPlanFloor, parsePlanFloor, planFloorUrl, pushPlanFloor, resetPlanFloorPushState, savePlanFloor, suggestFloorPerMtok, validatePlanFloorInput,
  DEFAULT_UNLIMITED_REF_MTOK, PLAN_FLOOR_CONTRACT,
} = await import("./plan-floor.js");
const db = await import("../../db/index.js");
after(async () => {
  await db.closeDatabase();
  cleanupTestEnv(dataDir);
});

const fixture = JSON.parse(readFileSync(new URL("plan-floor.v1.json", `file:///${s108Dir().replace(/\\/g, "/")}/`), "utf8")) as { body: { contract: string; cell_id: string; floor: Record<string, unknown> } };

const NOW = "2026-10-14T01:00:00.000Z";
const cfg = (o: Partial<PlanFloorConfig> = {}): PlanFloorConfig => ({
  version: 3, fee_per_number_month: 20000, vnd_per_mtok_billed: 32000, unlimited_reference_mtok: 20, effective_from: "2026-10-14T00:00:00.000Z", updated_at: "2026-10-13T14:00:00.000Z", ...o,
});

describe("validatePlanFloorInput", () => {
  it("số đồng nguyên hợp lệ (cả chuỗi kiểu 20.000) ⇒ ok, mặc định 20 triệu token quy chiếu, hiệu lực từ bây giờ", () => {
    const r = validatePlanFloorInput({ fee_per_number_month: "20.000", vnd_per_mtok_billed: 32000 }, NOW);
    assert.equal(r.ok, true);
    if (r.ok) assert.deepEqual(r.value, { fee_per_number_month: 20000, vnd_per_mtok_billed: 32000, unlimited_reference_mtok: DEFAULT_UNLIMITED_REF_MTOK, effective_from: NOW });
  });
  it("hai số 0 = 'chưa đặt', không phải một mức sàn; một trong hai > 0 thì được", () => {
    assert.equal(validatePlanFloorInput({ fee_per_number_month: 0, vnd_per_mtok_billed: 0 }, NOW).ok, false);
    assert.equal(validatePlanFloorInput({ fee_per_number_month: 0, vnd_per_mtok_billed: 32000 }, NOW).ok, true);
    assert.equal(validatePlanFloorInput({ fee_per_number_month: 20000, vnd_per_mtok_billed: 0 }, NOW).ok, true);
  });
  it("từ chối số âm, số lẻ, chữ, quá 100 triệu, thiếu, và thân không phải object", () => {
    for (const bad of [-1, 1.5, "abc", 100_000_001, undefined, null, {}]) {
      assert.equal(validatePlanFloorInput({ fee_per_number_month: bad as never, vnd_per_mtok_billed: 32000 }, NOW).ok, false, `fee=${JSON.stringify(bad)}`);
    }
    assert.equal(validatePlanFloorInput(null, NOW).ok, false);
    assert.equal(validatePlanFloorInput(undefined, NOW).ok, false);
  });
  it("số triệu token quy chiếu: 0..100.000; effective_from phải là ngày giờ thật và được chuẩn hoá về ISO UTC", () => {
    assert.equal(validatePlanFloorInput({ fee_per_number_month: 1, vnd_per_mtok_billed: 1, unlimited_reference_mtok: -1 }, NOW).ok, false);
    assert.equal(validatePlanFloorInput({ fee_per_number_month: 1, vnd_per_mtok_billed: 1, unlimited_reference_mtok: 100_001 }, NOW).ok, false);
    assert.equal(validatePlanFloorInput({ fee_per_number_month: 1, vnd_per_mtok_billed: 1, effective_from: "ngày mai" }, NOW).ok, false);
    const r = validatePlanFloorInput({ fee_per_number_month: 1, vnd_per_mtok_billed: 1, unlimited_reference_mtok: 30, effective_from: "2026-10-20T07:00:00+07:00" }, NOW);
    assert.equal(r.ok && r.value.effective_from, "2026-10-20T00:00:00.000Z");
    assert.equal(r.ok && r.value.unlimited_reference_mtok, 30);
  });
});

describe("parsePlanFloor", () => {
  it("JSON đã lưu hợp lệ ⇒ cấu hình; hỏng / thiếu / sai kiểu ⇒ null, không ném", () => {
    assert.deepEqual(parsePlanFloor(JSON.stringify(cfg())), cfg());
    for (const bad of [undefined, null, "", "{", "[]", "null", JSON.stringify({ ...cfg(), version: 0 }), JSON.stringify({ ...cfg(), version: 1.5 }), JSON.stringify({ ...cfg(), fee_per_number_month: 0, vnd_per_mtok_billed: 0 }), JSON.stringify({ ...cfg(), effective_from: "x" }), JSON.stringify({ ...cfg(), fee_per_number_month: "20000" })]) {
      assert.equal(parsePlanFloor(bad as never), null, String(bad));
    }
  });
  it("thiếu số quy chiếu / updated_at ⇒ điền mặc định", () => {
    const j = parsePlanFloor(JSON.stringify({ version: 1, fee_per_number_month: 1, vnd_per_mtok_billed: 0, effective_from: "2026-10-14T00:00:00.000Z" }));
    assert.equal(j?.unlimited_reference_mtok, DEFAULT_UNLIMITED_REF_MTOK);
    assert.equal(j?.updated_at, "2026-10-14T00:00:00.000Z");
  });
});

describe("buildPlanFloorBody", () => {
  it("đang có hiệu lực ⇒ đúng thân của fixture s108/plan-floor.v1.json", () => {
    const b = buildPlanFloorBody(cfg(), NOW, "zh-hn-1");
    assert.deepEqual(b, fixture.body);
    assert.equal(b?.contract, PLAN_FLOOR_CONTRACT);
    assert.equal(typeof b?.floor.fee_per_number_month, "number");
    assert.equal(b?.floor.currency, "VND");
  });
  it("chưa đặt ⇒ null (không gửi số 0)", () => {
    assert.equal(buildPlanFloorBody(null, NOW), null);
  });
  it("hiệu lực ở tương lai ⇒ CHƯA gửi (Hub giữ bản cũ); tới giờ thì gửi", () => {
    const c = cfg({ effective_from: "2026-10-20T00:00:00.000Z" });
    assert.equal(buildPlanFloorBody(c, NOW), null);
    assert.equal(buildPlanFloorBody(c, "2026-10-20T00:00:01.000Z")?.floor.version, 3);
  });
  it("thân không chứa gì về giá bán / site / khách (cell không biết)", () => {
    const text = JSON.stringify(buildPlanFloorBody(cfg(), NOW));
    assert.doesNotMatch(text, /price|sale|domain|tenant|site|customer|order/i);
  });
});

describe("suggestFloorPerMtok", () => {
  it("giá vốn tham chiếu 1,20 USD × tỷ giá, làm tròn 1.000 ₫", () => {
    assert.equal(suggestFloorPerMtok(26500), 32000); // 31.800 → 32.000
    assert.equal(suggestFloorPerMtok(25000), 30000);
    assert.equal(suggestFloorPerMtok(26500, 1.21), 32000);
  });
  it("chưa có tỷ giá / số không hợp lệ ⇒ null", () => {
    assert.equal(suggestFloorPerMtok(null), null);
    assert.equal(suggestFloorPerMtok(0), null);
    assert.equal(suggestFloorPerMtok(-5), null);
    assert.equal(suggestFloorPerMtok(26500, 0), null);
  });
});

describe("pushPlanFloor", () => {
  const mk = (status: number, calls: Array<{ url: string; init: RequestInit }>): typeof fetch =>
    (async (url: string | URL | Request, init?: RequestInit) => { calls.push({ url: String(url), init: init ?? {} }); return new Response("{}", { status }); }) as typeof fetch;
  const base = { baseUrl: "https://hub.test/wp-json/bizcity/v1", cellSecret: "s3cret", now: () => new Date(NOW), config: cfg() };

  it("POST đúng URL, Bearer cell secret, thân fixture; ghi lại lần đẩy gần nhất", async () => {
    resetPlanFloorPushState();
    assert.equal(lastPlanFloorPush(), null);
    const calls: Array<{ url: string; init: RequestInit }> = [];
    assert.equal(await pushPlanFloor({ ...base, fetch: mk(200, calls) }), "sent");
    assert.equal(calls[0].url, "https://hub.test/wp-json/bizcity/v1/zalo-hub/plan-floor");
    assert.equal(planFloorUrl("https://hub.test/wp-json/bizcity/v1/"), calls[0].url);
    assert.equal((calls[0].init.headers as Record<string, string>).authorization, "Bearer s3cret");
    assert.equal(JSON.parse(String(calls[0].init.body)).floor.version, 3);
    assert.deepEqual(lastPlanFloorPush(), { at: NOW, result: "sent" });
  });
  it("không có CELL_SECRET ⇒ no_hub; chưa đặt ⇒ not_set; chưa tới giờ ⇒ not_yet — đều KHÔNG gọi mạng", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    assert.equal(await pushPlanFloor({ ...base, cellSecret: "", fetch: mk(200, calls) }), "no_hub");
    assert.equal(await pushPlanFloor({ ...base, config: null, fetch: mk(200, calls) }), "not_set");
    assert.equal(await pushPlanFloor({ ...base, config: cfg({ effective_from: "2026-12-01T00:00:00.000Z" }), fetch: mk(200, calls) }), "not_yet");
    assert.equal(calls.length, 0);
  });
  it("404 (cell lên trước Hub) / 5xx ⇒ failed (nhịp sau thử lại); 400/401 ⇒ rejected; lỗi mạng ⇒ failed, không ném", async () => {
    assert.equal(await pushPlanFloor({ ...base, fetch: mk(404, []) }), "failed");
    assert.equal(await pushPlanFloor({ ...base, fetch: mk(503, []) }), "failed");
    assert.equal(await pushPlanFloor({ ...base, fetch: mk(400, []) }), "rejected");
    assert.equal(await pushPlanFloor({ ...base, fetch: mk(401, []) }), "rejected");
    assert.equal(await pushPlanFloor({ ...base, fetch: (async () => { throw new Error("ECONNRESET"); }) as typeof fetch }), "failed");
    assert.equal(lastPlanFloorPush()?.result, "failed");
  });
});

describe("savePlanFloor / loadPlanFloor (DB tạm của test, không phải DB dev)", () => {
  it("DATA_DIR của test là thư mục tạm, không phải ./data của máy dev", async () => {
    const { dataDir: used } = await import("../../config/env.js");
    assert.equal(used, dataDir);
    assert.notEqual(path.basename(used), "data");
  });
  it("chưa đặt ⇒ null; lưu lần đầu ⇒ version 1, đọc lại đúng; lưu lần hai ⇒ version 2, ghi đè (không nhân đôi)", async () => {
    assert.equal(loadPlanFloor(), null);
    const v = { fee_per_number_month: 20000, vnd_per_mtok_billed: 32000, unlimited_reference_mtok: 20, effective_from: "2026-10-14T00:00:00.000Z" };
    const a = await savePlanFloor(v, "2026-10-13T10:00:00.000Z");
    assert.equal(a.version, 1);
    assert.deepEqual(loadPlanFloor(), a);
    const b = await savePlanFloor({ ...v, vnd_per_mtok_billed: 35000 }, "2026-10-13T11:00:00.000Z");
    assert.equal(b.version, 2);
    assert.equal(loadPlanFloor()?.vnd_per_mtok_billed, 35000);
    const rows = await db.getDb().all<{ key: string }>("SELECT `key` FROM runtime_settings WHERE `key` = ?", ["plan_floor"]);
    assert.equal(rows.length, 1);
  });
});
