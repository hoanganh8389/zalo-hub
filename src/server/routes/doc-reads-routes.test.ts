/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-C1/C3 — `/api/doc-reads/*` chạy đúng các phép kiểm của tools/PHASE-0.140-doc-reads-selfcheck.js trên app.request,
// cộng cửa đọc lại (POST :id/reread) với hàng đợi giả.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { Hono } from "hono";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

const PASSWORD = "mat-khau-doc-reads-123";
let dataDir: string;
let app: Hono;
let cookie: string;
let database: typeof import("../../conversation/database.js");
let L: typeof import("../../documents/doc-read-log.js");
let R: typeof import("./doc-reads-routes.js");
const ids: Record<string, number> = {};

type Json = Record<string, any>;
const get = async (p: string, withCookie = true): Promise<{ status: number; body: Json; raw: string }> => {
  const r = await app.request(p, { headers: withCookie ? { cookie } : {} });
  const raw = await r.text();
  let body: Json = {};
  try {
    body = JSON.parse(raw) as Json;
  } catch {
    /* không phải JSON */
  }
  return { status: r.status, body, raw };
};

before(async () => {
  dataDir = setupTestEnv({ DASHBOARD_PASSWORD: PASSWORD });
  const { buildDashboardApp } = await import("../dashboard-server.js");
  app = buildDashboardApp();
  database = await import("../../conversation/database.js");
  L = await import("../../documents/doc-read-log.js");
  R = await import("./doc-reads-routes.js");
  const login = await app.request("/api/auth/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }), headers: { "content-type": "application/json" } });
  cookie = login.headers.get("set-cookie")!.split(";")[0]!;

  ids.full = await L.bizcityLogDocRead({ tenantId: 41, accountId: "7012345678901234", threadId: "th-1", subjectRef: "TL-501", journalRef: "TL-501", media: "pdf", method: "text_layer", status: "full", docType: "contract", docTypeConf: 0.9, units: {}, ms: 900 });
  ids.partial = await L.bizcityLogDocRead({ tenantId: 41, accountId: "7012345678901234", threadId: "th-1", subjectRef: "TL-502", journalRef: "TL-502", media: "image", method: "ocr", status: "partial", pagesTotal: 3, pagesRead: 2, pagesFailed: [2], units: { ocr_page: 2 }, docType: "invoice", docTypeConf: 0.85, bookState: "offered", bookIntent: { contract: "book-intent@1" }, ms: 2100 });
  ids.noref = await L.bizcityLogDocRead({ tenantId: 41, accountId: "7012345678901234", subjectRef: "file:m-1", media: "audio", method: "stt", status: "failed", reason: "stt_timeout", units: { stt_minute: 1 } });
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("/api/doc-reads/* (selfcheck doc-reads)", () => {
  it("sau cookie dashboard: không cookie ⇒ 401", async () => {
    assert.equal((await get("/api/doc-reads/daily", false)).status, 401);
  });

  it("daily: 200, đủ khối ①–⑤ + ⑦, Σ by_status = totals.files, doc type ∈ DOC-TYPES-v1 + unknown", async () => {
    const day = L.docReadsToday();
    const d = await get(`/api/doc-reads/daily?day=${day}`);
    assert.equal(d.status, 200);
    for (const k of ["files", "ocr_page", "stt_minute", "video_minute", "median_ms"]) assert.ok(k in d.body.totals, k);
    for (const k of ["by_media", "by_doc_type", "by_status", "by_book_state", "gate_fail", "last7"]) assert.ok(k in d.body, k);
    assert.equal(d.body.totals.files, 3);
    assert.equal(Object.values(d.body.by_status as Record<string, number>).reduce((a, b) => a + b, 0), d.body.totals.files);
    const allowed = [...L.DOC_TYPE_KEYS, "unknown"] as string[];
    assert.ok(Object.keys(d.body.by_doc_type).every((k) => allowed.includes(k)));
    assert.equal(d.body.by_book_state.offered, 1);
    assert.equal((await get(`/api/doc-reads/daily?day=${day}&tenant=999`)).body.totals.files, 0);
    assert.equal((await get("/api/doc-reads/daily?day=25-10-2026")).status, 400);
  });

  it("list: 200, mỗi hàng có journal_ref/media/status/units, partial có pages_failed, lọc + phân trang", async () => {
    const day = L.docReadsToday();
    const l = await get(`/api/doc-reads?day=${day}&limit=20`);
    assert.equal(l.status, 200);
    const rows = l.body.items as Json[];
    assert.equal(rows.length, 3);
    assert.ok(rows.every((r) => r.journal_ref !== undefined && r.media && r.status && r.units));
    assert.ok(rows.filter((r) => r.status === "partial").every((r) => Array.isArray(r.pages_failed) && r.pages_failed.length > 0));
    assert.ok(rows.every((r) => typeof r.client === "string" && r.client.includes("k-41")));
    assert.equal((await get(`/api/doc-reads?status=partial`)).body.items.length, 1);
    assert.equal((await get(`/api/doc-reads?book_state=offered`)).body.items[0]?.subject_ref, "TL-502");
    assert.equal((await get(`/api/doc-reads?doc_type=contract`)).body.items.length, 1);
    const p1 = await get(`/api/doc-reads?limit=2`);
    assert.equal(p1.body.items.length, 2);
    const p2 = await get(`/api/doc-reads?limit=2&cursor=${p1.body.next_cursor}`);
    assert.equal(p2.body.items.length, 1);
    assert.equal(p2.body.next_cursor, null);
  });

  it("riêng tư: không chữ đã đọc, không thẻ book-intent, không hash 64 hex, không số điện thoại VN, số Zalo đã che", async () => {
    const all = (await get(`/api/doc-reads/daily`)).raw + (await get(`/api/doc-reads?limit=50`)).raw;
    assert.ok(!/"(text|ocr_text|body_md|book_intent)"\s*:/.test(all));
    assert.ok(!/\b[a-f0-9]{64}\b/i.test(all));
    assert.ok(!/\b(\+?84|0)(3|5|7|8|9)\d{8}\b/.test(all));
    assert.ok(!all.includes("7012345678901234"));
    assert.ok(all.includes("•••1234"));
  });

  // [2026-10-26 12:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 — owner: a token column per file (+ the day's total) for the Hub, tenants shown with their domain; the model is NOT shown
  it("tokens theo tệp + tổng ngày; /tenants có domain; không có model trong bảng", async () => {
    const sub = new Hono().route(
      "/api/doc-reads",
      R.bizcityDocReadsRoutes({
        subjectTokens: async (rows) => new Map(rows.map((r) => [`${r.tenantId}|${r.subjectRef}`, { real: 8098, billed: 9000, calls: 4 }])),
        dayTokens: async (q) => ({ real: 12345, billed: 13000, calls: q.tenantId === 41 ? 9 : 10 }),
        tenants: async () => [41, 40],
      }),
    );
    const list = (await (await sub.request("/api/doc-reads?limit=5")).json()) as Json;
    assert.ok(list.items.length > 0);
    for (const i of list.items) assert.deepEqual(i.tokens, { real: 8098, billed: 9000, calls: 4 });
    const daily = (await (await sub.request("/api/doc-reads/daily?tenant=41")).json()) as Json;
    assert.deepEqual(daily.tokens, { real: 12345, billed: 13000, calls: 9 });
    const t = (await (await sub.request("/api/doc-reads/tenants")).json()) as Json;
    assert.deepEqual(t.tenants.map((x: Json) => x.tenant_id), [41, 40]);
    for (const x of t.tenants) assert.match(String(x.label), /k-4[01]$/);
  });

  it("reread: xếp lại qua cửa entry-meta với khoá riêng (rereadAt), số owner-agent của tenant; không TL- ⇒ 409; không có ⇒ 404", async () => {
    const calls: Json[] = [];
    const at = new Date("2026-10-25T15:00:00.000Z");
    const sub = new Hono().route(
      "/api/doc-reads",
      R.bizcityDocReadsRoutes({
        accounts: async () => [
          { id: "other", tenantId: 40, ownerUserId: "1", ownerAgent: { principal: { userHash: "h40" } } } as never,
          { id: "7012345678901234", tenantId: 41, ownerUserId: "9", ownerAgent: { principal: { userHash: "h41" } } } as never,
        ],
        queue: (scope, it, who, rereadAt) => {
          calls.push({ scope, it, who, rereadAt });
          return "queued";
        },
        now: () => at,
      }),
    );
    const ok = await sub.request(`/api/doc-reads/${ids.partial}/reread`, { method: "POST" });
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { queued: "queued" });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.scope.keyId, 41);
    assert.equal(calls[0]!.scope.principalHash, "h41");
    assert.deepEqual(calls[0]!.it, { ref: "TL-502", title: "", kind: "image" });
    assert.deepEqual(calls[0]!.who, { accountId: "7012345678901234", threadId: "th-1" });
    assert.equal(calls[0]!.rereadAt, at.toISOString());
    assert.equal((await sub.request(`/api/doc-reads/${ids.noref}/reread`, { method: "POST" })).status, 409);
    assert.equal((await sub.request(`/api/doc-reads/999999/reread`, { method: "POST" })).status, 404);
    const none = new Hono().route("/api/doc-reads", R.bizcityDocReadsRoutes({ accounts: async () => [], queue: () => "queued" }));
    const r = await none.request(`/api/doc-reads/${ids.full}/reread`, { method: "POST" });
    assert.equal(r.status, 409);
    assert.equal(((await r.json()) as Json).code, "no_owner_agent");
  });

  it("reread qua app thật (sau cookie): cell chưa nối Hub ⇒ 200 nhưng queued = off hoặc 409 không có số chủ", async () => {
    const r = await app.request(`/api/doc-reads/${ids.full}/reread`, { method: "POST", headers: { cookie } });
    assert.ok(r.status === 200 || r.status === 409, `HTTP ${r.status}`);
    assert.equal((await app.request(`/api/doc-reads/${ids.full}/reread`, { method: "POST" })).status, 401);
  });
});
