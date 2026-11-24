/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-28 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL4 (doc 30 BM-9) — `/api/ops/guru-feedback/dict` GET / PUT / DELETE: chỉ phiên admin cell; GET = từ điển đang dùng
// + nguồn + số lần trúng 30 ngày; PUT kiểm chặt (từ chối, không ghi gì), ghi nguyên tử vào DATA_DIR tạm, xoá cache bộ đọc (áp dụng ngay), MỘT dòng audit guru.dict.updated
// chỉ mã + số; DELETE / {reset:true} về bản đóng gói.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

const PASSWORD = "mat-khau-dict-144";
let dataDir: string;
let app: Hono;
let cookie: string;
let database: typeof import("../../conversation/database.js");
let G: typeof import("../../ops/guru-feedback.js");
let D: typeof import("../../ops/guru-feedback-detect.js");
type Json = Record<string, any>;
const call = async (p: string, method = "GET", body?: unknown): Promise<{ status: number; body: Json }> => {
  const r = await app.request(p, { method, headers: { cookie, "content-type": "application/json" }, ...(body !== undefined ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}) });
  return { status: r.status, body: (await r.json()) as Json };
};
const URL_ = "/api/ops/guru-feedback/dict";
const dictAudit = async () => {
  const { getDb } = await import("../../db/index.js");
  return getDb().all<{ tenant_id: number; actor: string; detail: string }>("SELECT tenant_id, actor, detail FROM audit_log WHERE action = 'guru.dict.updated' ORDER BY id");
};

before(async () => {
  dataDir = setupTestEnv({ DASHBOARD_PASSWORD: PASSWORD, BOT_TIMEZONE: "UTC" });
  const { buildDashboardApp } = await import("../dashboard-server.js");
  app = buildDashboardApp();
  database = await import("../../conversation/database.js");
  G = await import("../../ops/guru-feedback.js");
  D = await import("../../ops/guru-feedback-detect.js");
  const login = await app.request("/api/auth/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }), headers: { "content-type": "application/json" } });
  cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const { getDb } = await import("../../db/index.js");
  const ins = (term: string, daysAgo: number) =>
    getDb().run("INSERT INTO audit_log (tenant_id, account_id, actor, action, detail, request_id, created_at) VALUES (77, 'a9', 'h:9a9a9a9a', 'guru.feedback', ?, '', ?)", [
      JSON.stringify({ v: 1, kind: term.startsWith("p_") ? "praise" : "complaint", term, guru_id: 5, account: "a9", turn_ref: "agent_turns:1", day: "2026-10-28" }),
      new Date(Date.now() - daysAgo * 86_400_000).toISOString(),
    ]);
  await ins("p_cam_on", 1);
  await ins("p_cam_on", 3);
  await ins("c_sai_roi", 10);
  await ins("c_sai_roi", 45); // ngoài 30 ngày ⇒ không đếm
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("PHASE-0.144 S144-CELL4 /api/ops/guru-feedback/dict", () => {
  it("cần phiên dashboard (GET / PUT / DELETE)", async () => {
    assert.equal((await app.request(URL_)).status, 401);
    assert.equal((await app.request(URL_, { method: "PUT", body: "{}" })).status, 401);
    assert.equal((await app.request(URL_, { method: "DELETE" })).status, 401);
  });

  it("GET: bản đóng gói, nguồn builtin, số lần trúng 30 ngày theo term", async () => {
    const r = await call(URL_);
    assert.equal(r.status, 200);
    assert.equal(r.body.contract, "guru-feedback-dict@1");
    assert.equal(r.body.source, "builtin");
    assert.equal(r.body.override_invalid, false);
    assert.equal(r.body.dict.terms.length, D.BUNDLED_DICT.terms.length);
    assert.deepEqual(r.body.hits, { p_cam_on: 2, c_sai_roi: 1 });
    assert.equal(r.body.hits_days, 30);
    assert.equal(r.body.limits.str_max, 40);
  });

  it("PUT sai ⇒ 400 kèm mã, không ghi tệp, không audit", async () => {
    const base = (await call(URL_)).body.dict as { terms: Json[] };
    const t = (x: Json) => ({ terms: [{ id: "p_x", kind: "praise", phrases: ["hay"] }, x] });
    const cases: [unknown, string][] = [
      [[1, 2], "not_object"],
      [{ terms: [] }, "no_terms"],
      [{ contract: "khac@9", terms: base.terms }, "bad_contract"],
      [t({ id: "Bad Id", kind: "praise", phrases: ["a b"] }), "bad_id"],
      [t({ id: "rft_redo", kind: "complaint", phrases: ["a b"] }), "bad_id"],
      [t({ id: "p_x", kind: "praise", phrases: ["a b"] }), "dup_id"],
      [t({ id: "p_y", kind: "meh", phrases: ["a b"] }), "bad_kind"],
      [t({ id: "p_y", kind: "praise", phrases: ["x".repeat(41)] }), "too_long"],
      [t({ id: "p_y", kind: "praise", phrases: ["a.*b"] }), "regex_char"],
      [t({ id: "p_y", kind: "praise", phrases: ["(?:x)|y"] }), "regex_char"],
      [t({ id: "p_y", kind: "praise", phrases: ["a\nb"] }), "control_char"],
      [t({ id: "p_y", kind: "praise", phrases: [3] }), "not_string"],
      [t({ id: "p_y", kind: "praise", phrases: "abc" }), "bad_list"],
      [t({ id: "p_y", kind: "praise", phrases: Array.from({ length: 81 }, (_, k) => `cum ${k}`) }), "list_too_long"],
      [t({ id: "p_y", kind: "praise", phrases: [], except: ["a"] }), "empty_term"],
      [t({ id: "p_y", kind: "praise", phrases: ["a b"], short_only: "yes" }), "bad_short_only"],
      [{ ...t({ id: "p_y", kind: "praise", phrases: ["a b"] }), max_chars: 5 }, "bad_max_chars"],
      [{ ...t({ id: "p_y", kind: "praise", phrases: ["a b"] }), negations: "khong" }, "bad_negations"],
      [{ terms: [0, 1, 2, 3].map((n) => ({ id: `p_k${n}`, kind: "praise", phrases: Array.from({ length: 80 }, (_, k) => `cum ${n} ${k}`) })) }, "kind_too_big"],
      [{ terms: Array.from({ length: 101 }, (_, k) => ({ id: `p_n${k}`, kind: "praise", phrases: ["a b"] })) }, "too_many_terms"],
    ];
    for (const [body, code] of cases) {
      const r = await call(URL_, "PUT", body);
      assert.equal(r.status, 400, `${code}: ${JSON.stringify(r.body)}`);
      assert.equal(r.body.code, code, JSON.stringify(r.body));
      assert.equal(typeof r.body.error, "string");
    }
    assert.equal((await call(URL_, "PUT", "{not json")).status, 400);
    assert.equal(fs.existsSync(path.join(dataDir, "guru-feedback-dict.json")), false);
    assert.equal((await dictAudit()).length, 0);
  });

  it("PUT đúng ⇒ ghi nguyên tử vào DATA_DIR, áp dụng NGAY (xoá cache bộ đọc), audit {v, by, added, removed}", async () => {
    // mồi cache 5 phút của bộ đọc bằng bản đóng gói
    assert.equal(D.detectGuruFeedback("tks", G.activeGuruDict())?.term, "p_thanks");
    assert.equal(D.detectGuruFeedback("đỉnh cao", G.activeGuruDict())?.term, "p_tuyet");
    const base = (await call(URL_)).body.dict as { terms: Json[]; negations: string[]; max_chars: number };
    const terms = base.terms.map((x) => (x.id === "p_thanks" ? { ...x, phrases: (x.phrases as string[]).filter((p) => p !== "tks") } : x));
    terms.unshift({ id: "p_them", kind: "praise", phrases: ["dinh cao", "5.0 diem", "  dinh   cao  "], short_only: true });
    const r = await call(URL_, "PUT", { ...base, terms });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.source, "data_dir");
    assert.equal(r.body.added, 4, "p_them: kind + short_only + 2 cụm (cụm trùng sau khi gộp khoảng trắng chỉ tính một)");
    assert.equal(r.body.removed, 1);
    assert.deepEqual(r.body.dict.terms[0], { id: "p_them", kind: "praise", phrases: ["dinh cao", "5.0 diem"], short_only: true });
    // tệp: đúng hợp đồng, bộ đọc chấp nhận nguyên vẹn, không sót tệp tạm
    const file = path.join(dataDir, "guru-feedback-dict.json");
    const saved = JSON.parse(fs.readFileSync(file, "utf8")) as Json;
    assert.equal(saved.contract, "guru-feedback-dict@1");
    assert.equal(D.sanitizeDict(saved)?.terms.length, base.terms.length + 1);
    assert.deepEqual(fs.readdirSync(dataDir).filter((f) => f.endsWith(".tmp")), []);
    // áp dụng ngay dù cache bộ đọc chưa hết 5 phút
    assert.equal(D.detectGuruFeedback("dinh cao", G.activeGuruDict())?.term, "p_them");
    assert.equal(D.detectGuruFeedback("tks", G.activeGuruDict()), null);
    // cụm là literal: "5.0" không khớp "510"
    assert.equal(D.detectGuruFeedback("5.0 điểm", G.activeGuruDict())?.term, "p_them");
    assert.equal(D.detectGuruFeedback("510 diem", G.activeGuruDict()), null);
    const rows = await dictAudit();
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.tenant_id, 0);
    assert.equal(rows[0]!.actor, "cell_admin");
    assert.deepEqual(JSON.parse(rows[0]!.detail), { v: 1, by: "cell_admin", added: 4, removed: 1 });
    // GET thấy bản sửa
    const g = await call(URL_);
    assert.equal(g.body.source, "data_dir");
    assert.equal(typeof g.body.updated_at, "string");
    // gửi {dict:{…}} cũng được; lưu lại y nguyên ⇒ 0 / 0
    const again = await call(URL_, "PUT", { dict: g.body.dict });
    assert.equal(again.status, 200);
    assert.deepEqual([again.body.added, again.body.removed], [0, 0]);
  });

  it("DELETE ⇒ về bản đóng gói ngay, audit reset; không còn bản sửa ⇒ không audit thêm", async () => {
    const before = (await dictAudit()).length;
    const r = await call(URL_, "DELETE");
    assert.equal(r.status, 200);
    assert.equal(r.body.source, "builtin");
    assert.equal(r.body.removed, 4);
    assert.equal(fs.existsSync(path.join(dataDir, "guru-feedback-dict.json")), false);
    assert.equal(D.detectGuruFeedback("tks", G.activeGuruDict())?.term, "p_thanks");
    assert.equal(D.detectGuruFeedback("dinh cao", G.activeGuruDict()), null);
    const rows = await dictAudit();
    assert.equal(rows.length, before + 1);
    assert.deepEqual(JSON.parse(rows.at(-1)!.detail), { v: 1, by: "cell_admin", added: 1, removed: 4, reset: true });
    const again = await call(URL_, "PUT", { reset: true });
    assert.equal(again.status, 200);
    assert.equal(again.body.source, "builtin");
    assert.equal((await dictAudit()).length, before + 1);
  });

  it("bản sửa hỏng trên đĩa ⇒ GET báo builtin + override_invalid", async () => {
    fs.writeFileSync(path.join(dataDir, "guru-feedback-dict.json"), "{hỏng");
    const r = await call(URL_);
    assert.equal(r.body.source, "builtin");
    assert.equal(r.body.override_invalid, true);
    fs.rmSync(path.join(dataDir, "guru-feedback-dict.json"));
  });
});
