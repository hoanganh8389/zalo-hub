import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bootWpTest, hdr, type WpTestContext } from "../wp-surface/wp-test-harness.js";
import { readFileSync } from "node:fs";
import { CASHBOOK_COLUMNS } from "../sheets/sheet-ledger.js";

/**
 * PHASE-0.117 T117-S* — the cash book on Google Sheets, route level against a FAKE Composio + a FAKE spreadsheet.
 * Draft (rows normalised by the cell) → approve → dedupe by SOURCE → append → READ BACK → report added up by code.
 */
// [2026-10-16 10:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S2/S3

const REF_A = "a".repeat(64);
const REF_B = "b".repeat(64);
const SHEET = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
const owners = new Map<string, { uid: string; toolkit: string }>();
const sheets = new Map<string, string[][]>(); // `${id}|${tab}` -> rows (row 1 = header)
const calls: { slug: string; ca: string }[] = [];
let seq = 0;
let breakReadBack = false;
// [2026-10-17 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S7
let creates = 0;
let failCreate = false;
let dropHeaderOnce = false;
// [2026-10-17 03:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-W1
let addTabs = 0;

const reply = (status: number, body: unknown) => ({ status, text: async () => JSON.stringify(body) });
const colIdx = (c: string): number => c.charCodeAt(0) - 65;

function readRange(id: string, range: string): string[][] {
  const m = /^'?([^'!]+)'?!([A-Z])(\d+):([A-Z])(\d+)$/.exec(range);
  if (!m) return [];
  const rows = sheets.get(`${id}|${m[1]}`) ?? [];
  const [c1, r1, c2, r2] = [colIdx(m[2] as string), Number(m[3]), colIdx(m[4] as string), Number(m[5])];
  const out: string[][] = [];
  for (let r = r1; r <= Math.min(r2, rows.length); r++) out.push((rows[r - 1] ?? []).slice(c1, c2 + 1));
  return out;
}

async function fakeComposio(url: string, init: { method: string; headers: Record<string, string>; body?: string }) {
  const u = new URL(url);
  const path = u.pathname.replace(/^\/api\/v3\.1/, "");
  const body = init.body ? (JSON.parse(init.body) as Record<string, any>) : {};
  if (path === "/auth_configs" && init.method === "GET") return reply(200, { items: [] });
  if (path === "/auth_configs" && init.method === "POST") return reply(201, { toolkit: body.toolkit, auth_config: { id: `ac_${(body.toolkit as { slug: string }).slug}` } });
  if (path === "/connected_accounts/link") {
    const id = `ca_sheet${++seq}xyz`;
    owners.set(id, { uid: String(body.user_id), toolkit: String(body.auth_config_id ?? "").replace("ac_", "") });
    return reply(201, { link_token: "lt", redirect_url: `https://connect.composio.dev/link/${id}`, expires_at: "2026-10-17T00:00:00Z", connected_account_id: id });
  }
  if (path === "/connected_accounts" && init.method === "GET") {
    const id = u.searchParams.get("connected_account_ids") ?? "";
    const items = owners.get(id)?.uid === u.searchParams.get("user_ids") ? [{ id, status: "ACTIVE", is_disabled: false, status_reason: null, toolkit: { slug: owners.get(id)?.toolkit } }] : [];
    return reply(200, { items, total_items: items.length, total_pages: 1, current_page: 1 });
  }
  if (path.startsWith("/connected_accounts/") && init.method === "DELETE") return reply(200, { success: true });
  if (path.startsWith("/tools/execute/")) {
    const slug = path.slice("/tools/execute/".length);
    const ca = String(body.connected_account_id);
    if (owners.get(ca)?.uid !== body.user_id) return reply(403, { error: { message: "not owned", code: 403, slug: "forbidden", status: 403 } });
    calls.push({ slug, ca });
    const a = body.arguments as Record<string, any>;
    if (slug === "GOOGLESHEETS_BATCH_GET") return reply(200, { data: { response_data: { valueRanges: [{ values: breakReadBack && /^ThuChi!A\d+:[A-Z]\d+$/.test(a.ranges[0]) && Number(/A(\d+)/.exec(a.ranges[0])?.[1]) > 1 ? [] : readRange(String(a.spreadsheet_id), String(a.ranges[0])) }] } }, error: null, successful: true });
    if (slug === "GOOGLESHEETS_GET_SPREADSHEET_INFO") {
      const tabs = [...sheets.keys()].filter((k) => k.startsWith(a.spreadsheet_id + "|")).map((k) => k.slice(String(a.spreadsheet_id).length + 1));
      return reply(200, { data: { response_data: { spreadsheetId: a.spreadsheet_id, sheets: tabs.map((title) => ({ properties: { title } })) } }, error: null, successful: true });
    }
    if (slug === "GOOGLESHEETS_ADD_SHEET") {
      addTabs++;
      sheets.set(a.spreadsheet_id + "|" + a.properties.title, []);
      return reply(200, { data: { response_data: { replies: [{ addSheet: { properties: { title: a.properties.title } } }] } }, error: null, successful: true });
    }
    if (slug === "GOOGLESHEETS_CREATE_GOOGLE_SHEET1") {
      if (failCreate) return reply(403, { error: { message: "insufficient scope", code: 403, slug: "forbidden", status: 403 } });
      creates++;
      const nid = `NEWBOOK${String(creates).padStart(3, "0")}abcdefghijklmnopq`;
      sheets.set(`${nid}|Sheet1`, []);
      return reply(200, { data: { response_data: { spreadsheetId: nid, sheets: [{ properties: { title: "Sheet1" } }] } }, error: null, successful: true });
    }
    if (slug === "GOOGLESHEETS_SPREADSHEETS_VALUES_APPEND") {
      if (dropHeaderOnce && Array.isArray(a.values) && a.values[0]?.[0] === "record_id") {
        dropHeaderOnce = false; // the call "succeeds" but the header never lands: the read-back must catch it
        return reply(200, { data: { updates: { updatedRange: "Sheet1!A1:O1" } }, error: null, successful: true });
      }
      const tab = String(a.range).replace(/!A1$/, "").replace(/^'|'$/g, "");
      const key = `${a.spreadsheet_id}|${tab}`;
      const rows = sheets.get(key) ?? [];
      const start = rows.length + 1;
      for (const r of a.values as string[][]) rows.push(r);
      sheets.set(key, rows);
      return reply(200, { data: { updates: { updatedRange: `${tab}!A${start}:${String.fromCharCode(64 + ((a.values as string[][])[0]?.length ?? 15))}${rows.length}` } }, error: null, successful: true });
    }
    return reply(200, { data: {}, error: null, successful: true });
  }
  return reply(404, { error: { message: "no route", code: 404, slug: "nf", status: 404 } });
}

async function call(keyId: number, method: string, path: string, body?: unknown, ref?: string) {
  const res = await ctx.app.request(`/wp/composio${path}`, { method, headers: hdr(keyId, ref ? { "x-bizcity-user-ref": ref } : {}), ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await res.text();
  return { status: res.status, text, json: JSON.parse(text) as Record<string, any> };
}

let ctx: WpTestContext;
let revSeq = 0;
// [2026-10-16 10:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S1 — the person's bundle (as the site would push it) carrying the sheet they bound
async function bind(keyId: number, ref: string, sheet: { spreadsheet_id: string; tab: string; template: string } | null) {
  const fx = (JSON.parse(readFileSync(new URL("../../contracts/fixtures/s116/user-workspace.v1.json", import.meta.url), "utf8")) as { valid: Record<string, unknown> }).valid;
  const bundle = { ...fx, user_ref: ref, rev: 1000 + ++revSeq, ...(sheet ? { bindings: { sheets: [{ ...sheet, bound_at: "2026-10-16T15:00:00Z" }] } } : {}) };
  const res = await ctx.app.request("/wp/user-workspace", { method: "PUT", headers: hdr(keyId), body: JSON.stringify(bundle) });
  assert.ok(res.status === 201 || res.status === 200, await res.text());
}
async function connectSheets(keyId: number, ref: string): Promise<string> {
  const r = await call(keyId, "POST", "/connect", { toolkit: "googlesheets", callback_url: "https://shop.example.vn/wp-admin/" }, ref);
  assert.equal(r.status, 201, r.text);
  const id = String(r.json.connected_account_id);
  assert.equal((await call(keyId, "POST", "/refresh", { connected_account_id: id }, ref)).json.status, "ACTIVE");
  return id;
}

const draftBody = (extra: Record<string, unknown> = {}) => ({
  kind: "sheets.append",
  input: {
    source_ref: "chat:test1",
    entries: [
      { type: "income", amount: "5 triệu", occurred_at: "2026-10-16", category: "tiền hàng", counterparty: "Khách A" },
      { type: "expense", amount: "800 nghìn", occurred_at: "2026-10-16", category: "vận chuyển" },
    ],
    ...extra,
  },
});

before(async () => {
  ctx = await bootWpTest({ COMPOSIO_API_KEY: "test-composio-key" });
  const { bizcitySetComposioFetch } = await import("./composio-client.js");
  bizcitySetComposioFetch(fakeComposio);
});
after(async () => {
  const { bizcitySetComposioFetch } = await import("./composio-client.js");
  bizcitySetComposioFetch(null);
  await ctx.close();
});

describe("PHASE-0.117 cash book on Sheets (cell, fake Composio)", () => {
  it("S-1 the cell normalises amounts at DRAFT time; nothing is written until approval", async () => {
    await connectSheets(101, REF_A);
    await bind(101, REF_A, { spreadsheet_id: SHEET, tab: "ThuChi", template: "cashbook_v1" });
    sheets.set(`${SHEET}|ThuChi`, [[...CASHBOOK_COLUMNS.cashbook_v1]]);
    calls.length = 0;
    const d = await call(101, "POST", "/actions", draftBody(), REF_A);
    assert.equal(d.status, 201, d.text);
    assert.match(String(d.json.action.text), /THU 5\.000\.000/);
    assert.match(String(d.json.action.text), /CHI 800\.000/);
    assert.equal(calls.filter((c) => c.slug.includes("APPEND")).length, 0);
    assert.equal((sheets.get(`${SHEET}|ThuChi`) ?? []).length, 1);
  });

  it("S-2 an uncertain amount is refused (the assistant must ask again), never guessed", async () => {
    await connectSheets(102, REF_A);
    await bind(102, REF_A, { spreadsheet_id: SHEET, tab: "ThuChi", template: "cashbook_v1" });
    const bad = draftBody();
    (bad.input.entries as { amount: string }[])[0]!.amount = "5 củ";
    const d = await call(102, "POST", "/actions", bad, REF_A);
    assert.equal(d.status, 400);
    assert.match(d.text, /hỏi lại/);
  });

  it("S-3 approve ⇒ rows appended and READ BACK; a second approval of the same words writes nothing", async () => {
    await connectSheets(103, REF_A);
    await bind(103, REF_A, { spreadsheet_id: SHEET, tab: "ThuChi", template: "cashbook_v1" });
    sheets.set(`${SHEET}|ThuChi`, [[...CASHBOOK_COLUMNS.cashbook_v1]]);
    const d1 = await call(103, "POST", "/actions", draftBody({ source_ref: "chat:same" }), REF_A);
    const ok = await call(103, "POST", `/actions/${d1.json.action.id}/approve`, {}, REF_A);
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.json.action.status, "sent");
    const rows = sheets.get(`${SHEET}|ThuChi`) ?? [];
    assert.equal(rows.length, 3);
    assert.equal(rows[1]?.[3], "5000000");
    assert.equal(rows[2]?.[2], "expense");
    // same words again (retry / second job): a NEW draft, same record ids ⇒ the approval finds the source and writes nothing
    const d2 = await call(103, "POST", "/actions", draftBody({ source_ref: "chat:same" }), REF_A);
    const again = await call(103, "POST", `/actions/${d2.json.action.id}/approve`, {}, REF_A);
    assert.equal(again.status, 200, again.text);
    assert.equal(again.json.action.result_ref, "already_recorded");
    assert.equal((sheets.get(`${SHEET}|ThuChi`) ?? []).length, 3, "không có dòng thứ hai");
  });

  it("S-4 a read-back that cannot prove the rows ⇒ failed loudly (and a retry cannot duplicate)", async () => {
    await connectSheets(104, REF_A);
    await bind(104, REF_A, { spreadsheet_id: SHEET, tab: "ThuChi", template: "cashbook_v1" });
    sheets.set(`${SHEET}|ThuChi`, [[...CASHBOOK_COLUMNS.cashbook_v1]]);
    const d = await call(104, "POST", "/actions", draftBody({ source_ref: "chat:rb" }), REF_A);
    breakReadBack = true;
    const r = await call(104, "POST", `/actions/${d.json.action.id}/approve`, {}, REF_A);
    breakReadBack = false;
    assert.equal(r.status, 502, r.text);
    assert.match(r.text, /read_back_mismatch/);
    const retry = await call(104, "POST", "/actions", draftBody({ source_ref: "chat:rb" }), REF_A);
    const ok = await call(104, "POST", `/actions/${retry.json.action.id}/approve`, {}, REF_A);
    assert.equal(ok.json.action.result_ref, "already_recorded");
    assert.equal((sheets.get(`${SHEET}|ThuChi`) ?? []).length, 3);
  });

  it("S-5 the draft belongs to its writer: another person cannot see or approve it; structured rows cannot be retyped", async () => {
    await connectSheets(105, REF_A);
    await bind(105, REF_A, { spreadsheet_id: SHEET, tab: "ThuChi", template: "cashbook_v1" });
    const d = await call(105, "POST", "/actions", draftBody({ source_ref: "chat:own" }), REF_A);
    assert.equal((await call(105, "POST", `/actions/${d.json.action.id}/approve`, {}, REF_B)).status, 404);
    const edit = await call(105, "POST", `/actions/${d.json.action.id}/approve`, { text: "đổi số" }, REF_A);
    assert.equal(edit.status, 400);
    assert.match(edit.text, /not_editable/);
  });

  it("S-6 the report is ADDED UP BY CODE from the book; a damaged row is listed, never dropped silently", async () => {
    await connectSheets(106, REF_A);
    await bind(106, REF_A, { spreadsheet_id: SHEET, tab: "ThuChi", template: "cashbook_v1" });
    const book = [[...CASHBOOK_COLUMNS.cashbook_v1]];
    const row = (id: string, day: string, type: string, amount: string, cat: string) => [id, day, type, amount, "VND", cat, "", "", "chat", `chat:${id}`, "", "aaaaaaaa", "2026-10-16T00:00:00Z"];
    book.push(row("cb_1", "2026-10-15", "income", "5000000", "tiền hàng"), row("cb_2", "2026-10-15", "expense", "800000", "vận chuyển"), row("cb_3", "2026-10-16", "income", "năm triệu", "x"));
    sheets.set(`${SHEET}|ThuChi`, book);
    const r = await call(106, "POST", "/read", { op: "sheets.report", input: { from: "2026-10-01", to: "2026-10-31" } }, REF_A);
    assert.equal(r.status, 200, r.text);
    const s = r.json.data;
    assert.equal(s.income, 5_000_000);
    assert.equal(s.expense, 800_000);
    assert.equal(s.net, 4_200_000);
    assert.deepEqual(s.bad_rows, [4]);
  });

  it("S-7 a tab without the template header is not summed; another person's login cannot read this sheet", async () => {
    await connectSheets(107, REF_A);
    await bind(107, REF_A, { spreadsheet_id: SHEET, tab: "ThuChi", template: "cashbook_v1" });
    sheets.set(`${SHEET}|Lung`, [["a", "b"], ["1", "2"]]);
    await bind(107, REF_A, { spreadsheet_id: SHEET, tab: "Lung", template: "cashbook_v1" });
    const r = await call(107, "POST", "/read", { op: "sheets.report", input: {} }, REF_A);
    assert.equal(r.status, 422, r.text);
    assert.match(r.text, /template_mismatch/);
    const other = await call(107, "POST", "/read", { op: "sheets.report", input: {} }, REF_B);
    assert.equal(other.status, 424, "B không có Sheets của mình ⇒ không đọc được sổ của A");
  });

  it("S-8 no bound sheet ⇒ no draft and no report (424 no_sheet_binding); the model cannot name another sheet", async () => {
    await connectSheets(101, REF_B);
    assert.equal((await call(101, "POST", "/actions", draftBody({ source_ref: "chat:nb" }), REF_B)).status, 424);
    assert.match((await call(101, "POST", "/read", { op: "sheets.report", input: {} }, REF_B)).text, /no_sheet_binding/);
    await bind(101, REF_B, { spreadsheet_id: SHEET, tab: "ThuChi", template: "cashbook_v1" });
    sheets.set(`${SHEET}|ThuChi`, [[...CASHBOOK_COLUMNS.cashbook_v1]]);
    const d = await call(101, "POST", "/actions", draftBody({ source_ref: "chat:other", spreadsheet_id: "ZZZZZZZZZZZZZZZZZZZZZZZZZZ", tab: "Khac" }), REF_B);
    assert.equal(d.status, 201, d.text);
    await call(101, "POST", `/actions/${d.json.action.id}/approve`, {}, REF_B);
    assert.equal((sheets.get(`${SHEET}|ThuChi`) ?? []).length, 3, "ghi vào sổ đã liên kết");
    assert.equal(sheets.has("ZZZZZZZZZZZZZZZZZZZZZZZZZZ|Khac"), false);
  });

  it("S-9 bind-check: matching header ok · empty tab reported · wrong header lists what is missing · cell never edits the tab", async () => {
    await connectSheets(108, REF_A);
    sheets.set(`${SHEET}|Dung`, [[...CASHBOOK_COLUMNS.cashbook_v1]]);
    sheets.set(`${SHEET}|Sai`, [["ngay", "tien"]]);
    const chk = (tab: string) => call(108, "POST", "/sheets/bind-check", { spreadsheet_id: SHEET, tab, template: "cashbook_v1" }, REF_A);
    const ok = await chk("Dung");
    assert.equal(ok.json.match, true, ok.text);
    const empty = await chk("Trong");
    assert.equal(empty.json.empty, true);
    assert.equal(empty.json.match, false);
    const bad = await chk("Sai");
    assert.equal(bad.json.match, false);
    assert.ok((bad.json.missing as string[]).includes("record_id"));
    assert.deepEqual(sheets.get(`${SHEET}|Sai`), [["ngay", "tien"]]);
  });
});

// [2026-10-17 02:11 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J2 — ghi sổ chạy như một JOB: sổ việc chứng minh bằng dải ô + mã dòng + băm
describe("PHASE-0.117 cash book as a Job (four roles end to end)", () => {
  const who = (tenantId: number, ref: string) => ({ tenantId, userRef: ref, admin: false, interactive: true });
  const input = (sourceRef: string) => ({ source_ref: sourceRef, entries: [{ type: "income", amount: "5 triệu", occurred_at: "2026-10-16", category: "tiền hàng" }, { type: "expense", amount: "800 nghìn", occurred_at: "2026-10-16", category: "vận chuyển" }] });
  const readJob = async (keyId: number, jobId: string, ref: string) => {
    const r = await ctx.app.request(`/wp/jobs/${jobId}`, { method: "GET", headers: hdr(keyId, { "x-bizcity-user-ref": ref }) });
    return { status: r.status, json: (await r.json()) as Record<string, any> };
  };

  it("J10 words → Job (waiting approval) → approve → rows written + READ BACK → completed_verified with evidence; only the owner reads it", async () => {
    await connectSheets(109, REF_A);
    await bind(109, REF_A, { spreadsheet_id: SHEET, tab: "ThuChi", template: "cashbook_v1" });
    sheets.set(`${SHEET}|ThuChi`, [[...CASHBOOK_COLUMNS.cashbook_v1]]);
    const { bizcityStartLedgerJob } = await import("../jobs/ledger-job.js");
    const j = await bizcityStartLedgerJob(109, who(109, REF_A), input("chat:job1"), { surface: "zalo_1_1" }, "agent:owner");
    assert.ok(j.ok, JSON.stringify(j));
    if (!j.ok || !j.action) return;
    assert.equal(j.status, "waiting_approval");
    assert.equal((await readJob(109, j.job_id, REF_A)).json.result.status, "waiting_approval");
    const ok = await call(109, "POST", `/actions/${j.action.id}/approve`, {}, REF_A);
    assert.equal(ok.status, 200, ok.text);
    const r = await readJob(109, j.job_id, REF_A);
    assert.equal(r.status, 200);
    assert.equal(r.json.result.status, "completed_verified");
    const ev = r.json.result.evidence[0];
    assert.equal(ev.kind, "sheet_row_readback");
    assert.equal(ev.method, "read_back");
    assert.match(ev.ref, /ThuChi!A2:/);
    assert.equal(ev.record_ids.length, 2);
    assert.match(ev.hash, /^sha256:[0-9a-f]{64}$/);
    assert.equal(r.json.result.steps[0].approved_by, REF_A);
    assert.equal((await readJob(109, j.job_id, REF_B)).status, 404, "người khác không thấy Job");
  });

  it("J11 the same words again ⇒ the same Job, no second draft, no second row", async () => {
    await connectSheets(110, REF_A);
    await bind(110, REF_A, { spreadsheet_id: SHEET, tab: "ThuChi", template: "cashbook_v1" });
    sheets.set(`${SHEET}|ThuChi`, [[...CASHBOOK_COLUMNS.cashbook_v1]]);
    const { bizcityStartLedgerJob } = await import("../jobs/ledger-job.js");
    const a = await bizcityStartLedgerJob(110, who(110, REF_A), input("chat:same-words"), { surface: "zalo_1_1" }, "agent:owner");
    const b = await bizcityStartLedgerJob(110, who(110, REF_A), input("chat:same-words"), { surface: "zalo_1_1" }, "agent:owner");
    assert.ok(a.ok && b.ok);
    if (a.ok && b.ok) {
      assert.equal(b.job_id, a.job_id);
      assert.equal(b.reused, true);
      assert.equal(b.action?.id, a.action?.id);
    }
  });

  it("J12 read-back cannot prove the rows ⇒ completed_partial (a write may have landed: never a blind retry)", async () => {
    await connectSheets(111, REF_A);
    await bind(111, REF_A, { spreadsheet_id: SHEET, tab: "ThuChi", template: "cashbook_v1" });
    sheets.set(`${SHEET}|ThuChi`, [[...CASHBOOK_COLUMNS.cashbook_v1]]);
    const { bizcityStartLedgerJob } = await import("../jobs/ledger-job.js");
    const j = await bizcityStartLedgerJob(111, who(111, REF_A), input("chat:rb-job"), { surface: "zalo_1_1" }, "agent:owner");
    assert.ok(j.ok && j.action);
    if (!j.ok || !j.action) return;
    breakReadBack = true;
    await call(111, "POST", `/actions/${j.action.id}/approve`, {}, REF_A);
    breakReadBack = false;
    const r = await readJob(111, j.job_id, REF_A);
    assert.equal(r.json.result.status, "completed_partial");
    assert.equal(r.json.result.steps[0].status, "submitted_unverified");
  });

  it("J13 the owner rejects ⇒ the Job is cancelled, nothing written", async () => {
    await connectSheets(112, REF_A);
    await bind(112, REF_A, { spreadsheet_id: SHEET, tab: "ThuChi", template: "cashbook_v1" });
    sheets.set(`${SHEET}|ThuChi`, [[...CASHBOOK_COLUMNS.cashbook_v1]]);
    const { bizcityStartLedgerJob } = await import("../jobs/ledger-job.js");
    const j = await bizcityStartLedgerJob(112, who(112, REF_A), input("chat:reject-me"), { surface: "zalo_1_1" }, "agent:owner");
    assert.ok(j.ok && j.action);
    if (!j.ok || !j.action) return;
    await call(112, "POST", `/actions/${j.action.id}/reject`, {}, REF_A);
    assert.equal((await readJob(112, j.job_id, REF_A)).json.result.status, "cancelled");
    assert.equal((sheets.get(`${SHEET}|ThuChi`) ?? []).length, 1);
  });

  it("J14 no Google Sheets connection at all ⇒ the Job stops at blocked_permission with the reason (connect, then say it again)", async () => {
    const { bizcityStartLedgerJob } = await import("../jobs/ledger-job.js");
    const j = await bizcityStartLedgerJob(113, who(113, REF_B), input("chat:nobind"), { surface: "zalo_1_1" }, "agent:owner");
    assert.equal(j.ok, false);
    if (j.ok || !j.job_id) return;
    assert.equal(j.code, "not_connected");
    assert.equal((await readJob(113, j.job_id, REF_B)).json.result.status, "blocked_permission");
    // connected now ⇒ the SAME words start again (a blocked Job is not a dead end)
    await connectSheets(113, REF_B);
    const again = await bizcityStartLedgerJob(113, who(113, REF_B), input("chat:nobind"), { surface: "zalo_1_1" }, "agent:owner");
    assert.ok(again.ok && !again.reused, "cùng lời nói sau khi đã nối ⇒ Job mới, không kẹt ở Job bị chặn");
  });
});

// [2026-10-17 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S7 — no cash book yet: the assistant creates one (ONE approval), proves the header, binds it, writes the first rows
describe("PHASE-0.117 cash book setup (create + header + bind + first rows)", () => {
  const who = (tenantId: number, ref: string) => ({ tenantId, userRef: ref, admin: false, interactive: true });
  const words = (src: string) => ({ source_ref: src, entries: [{ type: "income", amount: "5 triệu", occurred_at: "2026-10-16", category: "tiền hàng", counterparty: "Khách A" }] });
  const readJob = async (keyId: number, jobId: string, ref: string) => {
    const r = await ctx.app.request(`/wp/jobs/${jobId}`, { method: "GET", headers: hdr(keyId, { "x-bizcity-user-ref": ref }) });
    return { status: r.status, json: (await r.json()) as Record<string, any> };
  };
  const idOf = (job: Record<string, any>): string => /^sheet:(NEWBOOK\d+\w*)!/.exec(String(job.result.evidence.find((e: any) => e.kind === "sheet_created")?.ref ?? ""))?.[1] ?? "";

  it("SU1 connected but NO book ⇒ ONE draft that creates it and carries the first entry; nothing is created before approval", async () => {
    await connectSheets(120, REF_A);
    const before = creates;
    const { bizcityStartLedgerJob } = await import("../jobs/ledger-job.js");
    const j = await bizcityStartLedgerJob(120, who(120, REF_A), words("chat:su1"), { surface: "zalo_1_1" }, "agent:owner");
    assert.ok(j.ok && j.setup, JSON.stringify(j));
    if (!j.ok || !j.action) return;
    assert.equal(j.status, "waiting_approval");
    assert.equal(j.action.kind, "sheets.create_book");
    assert.match(j.action.text, /TẠO bảng tính/);
    assert.match(j.action.text, /THU 5\.000\.000/);
    assert.equal(creates, before, "chưa duyệt thì chưa tạo gì");
  });

  it("SU2 approve ⇒ book created, header read back, bound, first row written and read back ⇒ completed_verified; the NEXT entry is a plain record", async () => {
    await connectSheets(121, REF_A);
    const { bizcityStartLedgerJob } = await import("../jobs/ledger-job.js");
    const { bizcitySheetBinding } = await import("./composio-service.js");
    const j = await bizcityStartLedgerJob(121, who(121, REF_A), words("chat:su2"), { surface: "zalo_1_1" }, "agent:owner");
    assert.ok(j.ok && j.action);
    if (!j.ok || !j.action) return;
    const ok = await call(121, "POST", `/actions/${j.action.id}/approve`, {}, REF_A);
    assert.equal(ok.status, 200, ok.text);
    assert.match(String(ok.json.action.link), /^https:\/\/docs\.google\.com\/spreadsheets\/d\/NEWBOOK\d+\w*\/edit$/, "tạo xong ⇒ có link bảng tính để gửi người dùng");
    const r = await readJob(121, j.job_id, REF_A);
    assert.equal(r.json.result.status, "completed_verified");
    assert.deepEqual(r.json.result.evidence.map((e: any) => e.kind).sort(), ["sheet_created", "sheet_row_readback"]);
    const id = idOf(r.json);
    assert.ok(id !== "", "ref của sheet_created mang mã bảng tính đầy đủ để site liên kết");
    const rows = sheets.get(`${id}|Sheet1`) ?? [];
    assert.deepEqual(rows[0], [...CASHBOOK_COLUMNS.cashbook_v2], "dòng 1 = tiêu đề mẫu v2");
    assert.equal(rows.length, 2, "tiêu đề + 1 dòng");
    const bound = await bizcitySheetBinding(121, who(121, REF_A));
    assert.deepEqual(bound && { id: bound.spreadsheet_id, tab: bound.tab, template: bound.template }, { id, tab: "Sheet1", template: "cashbook_v2" });
    // next time: no setup, plain record into the same book
    const next = await bizcityStartLedgerJob(121, who(121, REF_A), { source_ref: "chat:su2-next", entries: [{ type: "expense", amount: "800 nghìn", occurred_at: "2026-10-16", category: "vận chuyển" }] }, { surface: "zalo_1_1" }, "agent:owner");
    assert.ok(next.ok && !next.setup && next.action?.kind === "sheets.append");
    if (next.ok && next.action) {
      assert.equal((await call(121, "POST", `/actions/${next.action.id}/approve`, {}, REF_A)).status, 200);
      assert.equal((sheets.get(`${id}|Sheet1`) ?? []).length, 3);
    }
  });

  it("SU3 header cannot be proven ⇒ retryable; saying it again REUSES the same file (never a second spreadsheet)", async () => {
    await connectSheets(122, REF_A);
    const { bizcityStartLedgerJob } = await import("../jobs/ledger-job.js");
    const j = await bizcityStartLedgerJob(122, who(122, REF_A), words("chat:su3"), { surface: "zalo_1_1" }, "agent:owner");
    assert.ok(j.ok && j.action);
    if (!j.ok || !j.action) return;
    const made = creates;
    dropHeaderOnce = true;
    const bad = await call(122, "POST", `/actions/${j.action.id}/approve`, {}, REF_A);
    assert.equal(bad.status, 502, bad.text);
    assert.equal(creates, made + 1);
    assert.equal((await readJob(122, j.job_id, REF_A)).json.result.status, "retryable_failed");
    const again = await bizcityStartLedgerJob(122, who(122, REF_A), words("chat:su3"), { surface: "zalo_1_1" }, "agent:owner");
    assert.ok(again.ok && !again.reused && again.job_id !== j.job_id, "Job mới cho lần thử lại");
    if (!again.ok || !again.action) return;
    const ok = await call(122, "POST", `/actions/${again.action.id}/approve`, {}, REF_A);
    assert.equal(ok.status, 200, ok.text);
    assert.equal(creates, made + 1, "dùng lại file cũ, không tạo file thứ hai");
    assert.equal((await readJob(122, again.job_id, REF_A)).json.result.status, "completed_verified");
  });

  it("SU4 Google refuses to create ⇒ the Job fails with a code and a way out; no half-binding; saying it again after the fix works", async () => {
    await connectSheets(123, REF_A);
    const { bizcityStartLedgerJob } = await import("../jobs/ledger-job.js");
    const { getCellBinding } = await import("../sheets/book-setup.js");
    const j = await bizcityStartLedgerJob(123, who(123, REF_A), words("chat:su4"), { surface: "zalo_1_1" }, "agent:owner");
    assert.ok(j.ok && j.action);
    if (!j.ok || !j.action) return;
    failCreate = true;
    const bad = await call(123, "POST", `/actions/${j.action.id}/approve`, {}, REF_A);
    failCreate = false;
    assert.ok(bad.status >= 400, bad.text);
    assert.match(bad.text, /bảng tính trống|Google/);
    assert.equal(await getCellBinding(123, REF_A), null, "không để lại liên kết nửa vời");
    assert.equal((await readJob(123, j.job_id, REF_A)).json.result.status, "failed");
    const again = await bizcityStartLedgerJob(123, who(123, REF_A), words("chat:su4"), { surface: "zalo_1_1" }, "agent:owner");
    assert.ok(again.ok && !again.reused);
  });

  it("SU5 a person who already has a book is never offered a second one", async () => {
    await connectSheets(124, REF_A);
    await bind(124, REF_A, { spreadsheet_id: SHEET, tab: "ThuChi", template: "cashbook_v1" });
    const d = await call(124, "POST", "/actions", { kind: "sheets.create_book", input: words("chat:su5") }, REF_A);
    assert.equal(d.status, 409, d.text);
    assert.match(d.text, /book_exists/);
  });

  it("SU6 once the SITE carries the binding the cell stops using its own copy: a later unbind on the site wins", async () => {
    await connectSheets(125, REF_A);
    const { bizcityStartLedgerJob } = await import("../jobs/ledger-job.js");
    const { bizcitySheetBinding } = await import("./composio-service.js");
    const j = await bizcityStartLedgerJob(125, who(125, REF_A), words("chat:su6"), { surface: "zalo_1_1" }, "agent:owner");
    assert.ok(j.ok && j.action);
    if (!j.ok || !j.action) return;
    await call(125, "POST", `/actions/${j.action.id}/approve`, {}, REF_A);
    const id = idOf((await readJob(125, j.job_id, REF_A)).json);
    assert.ok(await bizcitySheetBinding(125, who(125, REF_A)), "trước khi site nhận: cell dùng bản của nó");
    await bind(125, REF_A, { spreadsheet_id: id, tab: "Sheet1", template: "cashbook_v2" }); // the site adopts it
    assert.ok(await bizcitySheetBinding(125, who(125, REF_A)), "site đã giữ liên kết");
    await bind(125, REF_A, null); // the person unbinds on the site
    assert.equal(await bizcitySheetBinding(125, who(125, REF_A)), null, "bỏ liên kết ở site thì cell KHÔNG tự sống lại liên kết cũ");
  });
});

// [2026-10-17 03:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-W1 — the debt book: same flow, a new TAB of the workbook the person already has
describe("PHASE-0.117 debts book (tab of the same workbook)", () => {
  const who = (tenantId: number, ref: string) => ({ tenantId, userRef: ref, admin: false, interactive: true });
  const debtWords = (src: string, extra: Record<string, unknown> = {}) => ({ book: "debts", source_ref: src, entries: [{ kind: "open", direction: "receivable", party: "Khách A", amount: "5 triệu", occurred_at: "2026-10-01", due_date: "2026-10-20", ...extra }] });
  const readJob = async (keyId: number, jobId: string, ref: string) => {
    const r = await ctx.app.request(`/wp/jobs/${jobId}`, { method: "GET", headers: hdr(keyId, { "x-bizcity-user-ref": ref }) });
    return { status: r.status, json: (await r.json()) as Record<string, any> };
  };
  const book = (id: string) => `${id}|ThuChi`;
  const withCashbook = async (keyId: number, id: string) => {
    await connectSheets(keyId, REF_A);
    sheets.set(book(id), [[...CASHBOOK_COLUMNS.cashbook_v1]]);
    await bind(keyId, REF_A, { spreadsheet_id: id, tab: "ThuChi", template: "cashbook_v1" });
  };

  it("DS1 a person with a cash book asks for debts ⇒ ONE draft that adds a TAB to the SAME workbook; nothing is added before approval", async () => {
    const id = "DSBOOK1abcdefghijklmnopqrstuvwxyz0001";
    await withCashbook(130, id);
    const { bizcityStartLedgerJob } = await import("../jobs/ledger-job.js");
    const before = addTabs;
    const j = await bizcityStartLedgerJob(130, who(130, REF_A), debtWords("chat:ds1"), { surface: "zalo_1_1" }, "agent:owner");
    assert.ok(j.ok && j.setup && j.book === "debts", JSON.stringify(j));
    if (!j.ok || !j.action) return;
    assert.equal(j.action.kind, "sheets.create_book");
    assert.match(j.action.text, /THÊM tab/);
    assert.match(j.action.text, /Khách A NỢ mình 5\.000\.000/);
    assert.equal(addTabs, before);
    assert.equal(sheets.has(`${id}|CongNo`), false);
  });

  it("DS2 approve ⇒ tab added, header read back, debts bound to the SAME spreadsheet, first row written ⇒ completed_verified; the cash book binding is untouched", async () => {
    const id = "DSBOOK2abcdefghijklmnopqrstuvwxyz0002";
    await withCashbook(131, id);
    const { bizcityStartLedgerJob } = await import("../jobs/ledger-job.js");
    const { bizcitySheetBinding } = await import("./composio-service.js");
    const j = await bizcityStartLedgerJob(131, who(131, REF_A), debtWords("chat:ds2"), { surface: "zalo_1_1" }, "agent:owner");
    assert.ok(j.ok && j.action);
    if (!j.ok || !j.action) return;
    const ok = await call(131, "POST", `/actions/${j.action.id}/approve`, {}, REF_A);
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.json.action.link, `https://docs.google.com/spreadsheets/d/${id}/edit`, "thêm tab ⇒ link tới CÙNG bảng tính");
    assert.equal((await readJob(131, j.job_id, REF_A)).json.result.status, "completed_verified");
    const rows = sheets.get(`${id}|CongNo`) ?? [];
    assert.equal(rows[0]?.length, 16);
    assert.equal(rows[0]?.[2], "type");
    assert.equal(rows.length, 2);
    const d = await bizcitySheetBinding(131, who(131, REF_A), "debts");
    assert.deepEqual(d && { id: d.spreadsheet_id, tab: d.tab, template: d.template }, { id, tab: "CongNo", template: "debts_v1" });
    const c = await bizcitySheetBinding(131, who(131, REF_A), "cashbook");
    assert.equal(c?.tab, "ThuChi");
    // next debt entry: plain record into the same tab
    const next = await bizcityStartLedgerJob(131, who(131, REF_A), { book: "debts", source_ref: "chat:ds2-next", entries: [{ kind: "settle", direction: "receivable", party: "khach a", amount: "2 triệu", occurred_at: "2026-10-05" }] }, { surface: "zalo_1_1" }, "agent:owner");
    assert.ok(next.ok && !next.setup && next.action?.kind === "sheets.append", JSON.stringify(next));
    if (next.ok && next.action) {
      assert.equal((await call(131, "POST", `/actions/${next.action.id}/approve`, {}, REF_A)).status, 200);
      assert.equal((sheets.get(`${id}|CongNo`) ?? []).length, 3);
    }
  });

  it("DS3 the debt report is added up by CODE (FIFO, accent-insensitive) and never mixes with the cash book", async () => {
    const id = "DSBOOK3abcdefghijklmnopqrstuvwxyz0003";
    await withCashbook(132, id);
    const { bizcityStartLedgerJob } = await import("../jobs/ledger-job.js");
    const first = await bizcityStartLedgerJob(132, who(132, REF_A), debtWords("chat:ds3a"), { surface: "zalo_1_1" }, "agent:owner");
    if (first.ok && first.action) await call(132, "POST", `/actions/${first.action.id}/approve`, {}, REF_A);
    const pay = await bizcityStartLedgerJob(132, who(132, REF_A), { book: "debts", source_ref: "chat:ds3b", entries: [{ kind: "settle", direction: "receivable", party: "KHACH a", amount: "2 triệu", occurred_at: "2026-10-05" }] }, { surface: "zalo_1_1" }, "agent:owner");
    if (pay.ok && pay.action) await call(132, "POST", `/actions/${pay.action.id}/approve`, {}, REF_A);
    const r = await call(132, "POST", "/read", { op: "sheets.report", input: { book: "debts" } }, REF_A);
    assert.equal(r.status, 200, r.text);
    const sum = r.json.data.data ?? r.json.data;
    assert.equal(sum.contract, "debts-summary@1");
    assert.equal(sum.receivable.outstanding, 3_000_000);
    assert.equal(sum.by_party.length, 1);
    const cash = await call(132, "POST", "/read", { op: "sheets.report", input: {} }, REF_A);
    assert.notEqual((cash.json.data.data ?? cash.json.data).contract, "debts-summary@1");
  });

  it("DS4 a tab with that name that is NOT ours is the person's own data: refused, nothing written, nothing overwritten", async () => {
    const id = "DSBOOK4abcdefghijklmnopqrstuvwxyz0004";
    await withCashbook(133, id);
    sheets.set(`${id}|CongNo`, [["tên", "số tiền"], ["An", "100"]]);
    const { bizcityStartLedgerJob } = await import("../jobs/ledger-job.js");
    const before = addTabs;
    const j = await bizcityStartLedgerJob(133, who(133, REF_A), debtWords("chat:ds4"), { surface: "zalo_1_1" }, "agent:owner");
    assert.ok(j.ok && j.action);
    if (!j.ok || !j.action) return;
    const bad = await call(133, "POST", `/actions/${j.action.id}/approve`, {}, REF_A);
    assert.ok(bad.status >= 400, bad.text);
    assert.match(bad.text, /CongNo/);
    assert.deepEqual(sheets.get(`${id}|CongNo`), [["tên", "số tiền"], ["An", "100"]]);
    assert.equal(addTabs, before);
    assert.equal((await readJob(133, j.job_id, REF_A)).json.result.status, "failed");
  });

  it("DS5 an unsure amount or a due date before the debt is refused at DRAFT time (the assistant asks again) — no Job step is left waiting", async () => {
    const id = "DSBOOK5abcdefghijklmnopqrstuvwxyz0005";
    await withCashbook(134, id);
    const { bizcityStartLedgerJob } = await import("../jobs/ledger-job.js");
    const a = await bizcityStartLedgerJob(134, who(134, REF_A), debtWords("chat:ds5a", { amount: "năm củ" }), { surface: "zalo_1_1" }, "agent:owner");
    assert.equal(a.ok, false);
    const b = await bizcityStartLedgerJob(134, who(134, REF_A), debtWords("chat:ds5b", { due_date: "2026-09-01" }), { surface: "zalo_1_1" }, "agent:owner");
    assert.equal(b.ok, false);
    assert.equal(sheets.has(`${id}|CongNo`), false);
  });

  it("DS6 a person who already has the debt book is never offered a second one; an unknown book name is refused", async () => {
    const id = "DSBOOK6abcdefghijklmnopqrstuvwxyz0006";
    await withCashbook(135, id);
    await bind(135, REF_A, null);
    sheets.set(`${id}|CongNo`, []);
    const fx = (JSON.parse(readFileSync(new URL("../../contracts/fixtures/s116/user-workspace.v1.json", import.meta.url), "utf8")) as { valid: Record<string, unknown> }).valid;
    const res = await ctx.app.request("/wp/user-workspace", { method: "PUT", headers: hdr(135), body: JSON.stringify({ ...fx, user_ref: REF_A, rev: 5000 + ++revSeq, bindings: { sheets: [{ spreadsheet_id: id, tab: "ThuChi", template: "cashbook_v1", bound_at: "2026-10-16T15:00:00Z" }, { spreadsheet_id: id, tab: "CongNo", template: "debts_v1", bound_at: "2026-10-16T15:00:00Z" }] } }) });
    assert.ok(res.status === 200 || res.status === 201, await res.text());
    const d = await call(135, "POST", "/actions", { kind: "sheets.create_book", input: { book: "debts", source_ref: "chat:ds6" } }, REF_A);
    assert.equal(d.status, 409, d.text);
    const x = await call(135, "POST", "/actions", { kind: "sheets.append", input: { book: "xyz", source_ref: "chat:ds6x", entries: [{ type: "income", amount: 1000 }] } }, REF_A);
    assert.equal(x.status, 400, x.text);
  });
});

// [2026-10-17 03:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-P1 — the progress log: a third tab of the same workbook, latest row per subject
describe("PHASE-0.117 progress book (third tab)", () => {
  const who = (tenantId: number, ref: string) => ({ tenantId, userRef: ref, admin: false, interactive: true });
  it("PS1 progress asked by a person with a cash book ⇒ TienDo tab on the SAME spreadsheet; reports add up by code", async () => {
    const id = "PSBOOK1abcdefghijklmnopqrstuvwxyz0001";
    await connectSheets(140, REF_A);
    sheets.set(`${id}|ThuChi`, [[...CASHBOOK_COLUMNS.cashbook_v1]]);
    await bind(140, REF_A, { spreadsheet_id: id, tab: "ThuChi", template: "cashbook_v1" });
    const { bizcityStartLedgerJob } = await import("../jobs/ledger-job.js");
    const j = await bizcityStartLedgerJob(140, who(140, REF_A), { book: "progress", source_ref: "chat:ps1", entries: [{ subject: "Làm website", percent: "30%", due_date: "2026-10-10", occurred_at: "2026-10-01" }] }, { surface: "zalo_1_1" }, "agent:owner");
    assert.ok(j.ok && j.setup && j.book === "progress" && j.action, JSON.stringify(j));
    if (!j.ok || !j.action) return;
    assert.match(j.action.text, /THÊM tab/);
    assert.equal((await call(140, "POST", `/actions/${j.action.id}/approve`, {}, REF_A)).status, 200);
    assert.equal((sheets.get(`${id}|TienDo`) ?? []).length, 2);
    const next = await bizcityStartLedgerJob(140, who(140, REF_A), { book: "progress", source_ref: "chat:ps1b", entries: [{ subject: "lam website", percent: 70, occurred_at: "2026-10-12" }] }, { surface: "zalo_1_1" }, "agent:owner");
    assert.ok(next.ok && !next.setup && next.action?.kind === "sheets.append");
    if (next.ok && next.action) await call(140, "POST", `/actions/${next.action.id}/approve`, {}, REF_A);
    const r = await call(140, "POST", "/read", { op: "sheets.report", input: { book: "progress" } }, REF_A);
    assert.equal(r.status, 200, r.text);
    const sum = r.json.data.data ?? r.json.data;
    assert.equal(sum.contract, "progress-summary@1");
    assert.equal(sum.subjects.length, 1);
    assert.equal(sum.subjects[0].percent, 70);
    assert.equal(sum.subjects[0].reports, 2);
  });
});

// [2026-10-17 03:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-C1 — checklist: add items, read the list, edit in place with the version the editor saw
describe("PHASE-0.117 checklist book (edit in place)", () => {
  const who = (tenantId: number, ref: string) => ({ tenantId, userRef: ref, admin: false, interactive: true });
  it("CL1 add item (tab created) ⇒ report gives id+version ⇒ update marks done (version 2) ⇒ a stale edit is refused and the row is untouched", async () => {
    const id = "CLBOOK1abcdefghijklmnopqrstuvwxyz0001";
    await connectSheets(150, REF_A);
    sheets.set(`${id}|ThuChi`, [[...CASHBOOK_COLUMNS.cashbook_v1]]);
    await bind(150, REF_A, { spreadsheet_id: id, tab: "ThuChi", template: "cashbook_v1" });
    const { bizcityStartLedgerJob, bizcityStartUpdateJob } = await import("../jobs/ledger-job.js");
    const j = await bizcityStartLedgerJob(150, who(150, REF_A), { book: "checklist", source_ref: "chat:cl1", entries: [{ title: "Gọi khách A", due_date: "2026-10-10" }] }, { surface: "zalo_1_1" }, "agent:owner");
    assert.ok(j.ok && j.setup && j.book === "checklist" && j.action, JSON.stringify(j));
    if (!j.ok || !j.action) return;
    const ap = await call(150, "POST", `/actions/${j.action.id}/approve`, {}, REF_A);
    assert.equal(ap.status, 200, ap.text);
    const rep = await call(150, "POST", "/read", { op: "sheets.report", input: { book: "checklist" } }, REF_A);
    assert.equal(rep.status, 200, rep.text);
    const sum = rep.json.data.data ?? rep.json.data;
    assert.equal(sum.contract, "checklist-summary@1");
    assert.equal(sum.open.length, 1);
    assert.equal(sum.open[0].version, 1);
    const rid = sum.open[0].record_id as string;
    const u = await bizcityStartUpdateJob(150, who(150, REF_A), { source_ref: "chat:cl1u", items: [{ record_id: rid, expected_version: 1, changes: { done: true } }] }, { surface: "zalo_1_1" }, "agent:owner");
    assert.ok(u.ok && u.action?.kind === "sheets.update_items", JSON.stringify(u));
    if (!u.ok || !u.action) return;
    assert.match(u.action.text, /XONG/);
    assert.equal((sheets.get(`${id}|CongViec`) ?? [])[1]?.[3], "0", "chưa duyệt thì chưa sửa");
    const ap2 = await call(150, "POST", `/actions/${u.action.id}/approve`, {}, REF_A);
    assert.equal(ap2.status, 200, ap2.text);
    const tab = sheets.get(`${id}|CongViec`) ?? [];
    assert.equal(tab.length, 3, "đổi việc = NỐI một dòng mới (R-JN-15), không sửa ô");
    assert.equal(tab[1]![3], "0", "dòng cũ giữ nguyên");
    assert.equal(tab[1]![14], "1");
    const row = tab[2]!;
    assert.equal(row[0], tab[1]![0]);
    assert.equal(row[3], "1");
    assert.equal(row[14], "2");
    const rep2 = await call(150, "POST", "/read", { op: "sheets.report", input: { book: "checklist" } }, REF_A);
    const sum2 = rep2.json.data.data ?? rep2.json.data;
    assert.equal(sum2.counts.done, 1, "báo cáo lấy phiên bản MỚI NHẤT của việc");
    assert.equal(sum2.counts.open, 0);
    assert.equal(sum2.superseded, 1);
    const jr = await ctx.app.request(`/wp/jobs/${u.job_id}`, { method: "GET", headers: hdr(150, { "x-bizcity-user-ref": REF_A }) });
    assert.equal(((await jr.json()) as Record<string, any>).result.status, "completed_verified");
    // a second editor still holding version 1 is refused
    const stale = await bizcityStartUpdateJob(150, who(150, REF_A), { source_ref: "chat:cl1s", items: [{ record_id: rid, expected_version: 1, changes: { title: "Đổi tên" } }] }, { surface: "zalo_1_1" }, "agent:owner");
    assert.ok(stale.ok && stale.action);
    if (!stale.ok || !stale.action) return;
    const bad = await call(150, "POST", `/actions/${stale.action.id}/approve`, {}, REF_A);
    assert.ok(bad.status >= 400, bad.text);
    assert.match(bad.text, /đã được sửa/);
    assert.equal((sheets.get(`${id}|CongViec`) ?? [])[1]?.[4], "Gọi khách A");
  });

  it("CL2 editing without a checklist is refused with a way out; a person without the book cannot name another sheet", async () => {
    await connectSheets(151, REF_A);
    const { bizcityStartUpdateJob } = await import("../jobs/ledger-job.js");
    const u = await bizcityStartUpdateJob(151, who(151, REF_A), { source_ref: "chat:cl2", items: [{ record_id: "task_0123456789abcdef", expected_version: 1, changes: { done: true } }] }, { surface: "zalo_1_1" }, "agent:owner");
    assert.equal(u.ok, false);
    if (!u.ok) assert.equal(u.code, "no_sheet_binding");
  });
});

// [2026-10-17 04:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K1 — the plan: a tab of the same workbook; actuals are read from the person's cash book by code
describe("PHASE-0.117 plan book (plan vs actual)", () => {
  const who = (tenantId: number, ref: string) => ({ tenantId, userRef: ref, admin: false, interactive: true });
  const thisMonth = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 7);
  const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

  it("PL1 plan added as a tab ⇒ report shows the target next to the ACTUAL income the cell added up from the cash book", async () => {
    const id = "PLBOOK1abcdefghijklmnopqrstuvwxyz0001";
    await connectSheets(160, REF_A);
    const cash = [[...CASHBOOK_COLUMNS.cashbook_v1]];
    sheets.set(`${id}|ThuChi`, cash);
    await bind(160, REF_A, { spreadsheet_id: id, tab: "ThuChi", template: "cashbook_v1" });
    const { bizcityStartLedgerJob } = await import("../jobs/ledger-job.js");
    // two real cash-book entries through the normal path (income 5.000.000 + 3.000.000 this month)
    for (const [n, amt] of [["a", "5 triệu"], ["b", "3 triệu"]] as const) {
      const j = await bizcityStartLedgerJob(160, who(160, REF_A), { source_ref: `chat:pl1${n}`, entries: [{ type: "income", amount: amt, occurred_at: today, category: "bán hàng" }] }, { surface: "zalo_1_1" }, "agent:owner");
      if (j.ok && j.action) await call(160, "POST", `/actions/${j.action.id}/approve`, {}, REF_A);
    }
    const p = await bizcityStartLedgerJob(160, who(160, REF_A), { book: "plan", source_ref: "chat:pl1p", entries: [{ name: "Doanh thu tháng", metric: "income", target: "20 triệu", month: thisMonth }] }, { surface: "zalo_1_1" }, "agent:owner");
    assert.ok(p.ok && p.setup && p.book === "plan" && p.action, JSON.stringify(p));
    if (!p.ok || !p.action) return;
    assert.match(p.action.text, /Kế hoạch “Doanh thu tháng”: THU 20\.000\.000/);
    const ap = await call(160, "POST", `/actions/${p.action.id}/approve`, {}, REF_A);
    assert.equal(ap.status, 200, ap.text);
    assert.equal((sheets.get(`${id}|KeHoach`) ?? []).length, 2);
    const r = await call(160, "POST", "/read", { op: "sheets.report", input: { book: "plan" } }, REF_A);
    assert.equal(r.status, 200, r.text);
    const sum = r.json.data.data ?? r.json.data;
    assert.equal(sum.contract, "plan-summary@1");
    assert.equal(sum.plans.length, 1);
    assert.equal(sum.plans[0].actual, 8_000_000);
    assert.equal(sum.plans[0].percent, 40);
    assert.equal(sum.plans[0].target, 20_000_000);
  });

  it("PL2 a plan without a cash book is reported as unknown with the reason — no number is invented", async () => {
    const id = "PLBOOK2abcdefghijklmnopqrstuvwxyz0002";
    await connectSheets(161, REF_A);
    sheets.set(`${id}|KeHoach`, [["record_id", "created_at", "type", "target", "metric", "name", "period_start", "period_end", "source", "source_ref", "note", "job_id", "created_by", "status"], ["plan_0123456789abcdef", today, "plan", "9000000", "income", "KH", `${thisMonth}-01`, `${thisMonth}-28`, "chat", "chat:x", "", "", "aaaaaaaa", "active"]]);
    await bind(161, REF_A, { spreadsheet_id: id, tab: "KeHoach", template: "plan_v1" });
    const r = await call(161, "POST", "/read", { op: "sheets.report", input: { book: "plan" } }, REF_A);
    assert.equal(r.status, 200, r.text);
    const sum = r.json.data.data ?? r.json.data;
    assert.equal(sum.missing_book, true);
    assert.equal(sum.plans[0].actual, null);
    assert.equal(sum.plans[0].status, "unknown");
  });
});

// [2026-10-17 08:13 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K1b (R-JN-15, doc 66) — the cash book is journal-first: journal.record BEFORE the Sheet, journal.mirror AFTER
describe("PHASE-0.117 cash book journal-first (door to the site faked)", () => {
  const who = (tenantId: number, ref: string) => ({ tenantId, userRef: ref, admin: false, interactive: true });
  type Seen = { tool: string; args: Record<string, any>; composioCallsBefore: number };
  let seen: Seen[] = [];
  let offers = true;
  let recordFails = false;
  let mirrorFails = false;
  const fakeDeps = () => ({
    list: async () => ({ ok: true, cached: false, tools: offers ? [{ name: "journal.record" }, { name: "journal.mirror" }] : [{ name: "journal.find" }] }) as never,
    peek: () => null,
    call: async (_scope: unknown, tool: string, args: Record<string, any>) => {
      seen.push({ tool, args, composioCallsBefore: calls.length });
      if ((tool === "journal.record" && recordFails) || (tool === "journal.mirror" && mirrorFails)) return { ok: false, kind: "site", status: 500, code: "boom", message: "x" } as never;
      const entries = tool === "journal.record" ? (args.entries as unknown[]).map((e: any, i: number) => ({ idempotency_key: e.idempotency_key, entry_id: i + 1, status: "created" })) : undefined;
      return { ok: true, result: { structuredContent: { data: tool === "journal.record" ? { entries } : { updated: (args.idempotency_keys as unknown[]).length } } } } as never;
    },
  });
  const origin = { surface: "zalo_1_1" as const, account_id: "100001" };
  const income = (src: string) => ({ source_ref: src, entries: [{ type: "income", amount: "5 triệu", occurred_at: "2026-10-16", category: "tiền hàng", counterparty: "Xuân Huy" }] });
  const setup = async (keyId: number, id: string) => {
    await connectSheets(keyId, REF_A);
    sheets.set(`${id}|ThuChi`, [[...CASHBOOK_COLUMNS.cashbook_v1]]);
    await bind(keyId, REF_A, { spreadsheet_id: id, tab: "ThuChi", template: "cashbook_v1" });
  };
  const jobStatus = async (keyId: number, jobId: string) => (((await (await ctx.app.request(`/wp/jobs/${jobId}`, { method: "GET", headers: hdr(keyId, { "x-bizcity-user-ref": REF_A }) })).json()) as Record<string, any>).result.status as string);
  const withDeps = async (flags: { offers: boolean; recordFails?: boolean; mirrorFails?: boolean }, fn: () => Promise<void>) => {
    const { bizcitySetJournalDeps } = await import("../jobs/journal-first.js");
    bizcitySetJournalDeps(fakeDeps());
    seen = [];
    offers = flags.offers;
    recordFails = flags.recordFails ?? false;
    mirrorFails = flags.mirrorFails ?? false;
    try {
      await fn();
    } finally {
      breakReadBack = false;
      bizcitySetJournalDeps(null);
    }
  };

  it("JF1 the site offers the door ⇒ journal.record BEFORE the first Sheet write, journal.mirror ok AFTER with the range; keys are job:<record id>", async () => {
    await withDeps({ offers: true }, async () => {
      const { bizcityStartLedgerJob } = await import("../jobs/ledger-job.js");
      const id = "JFBOOK1abcdefghijklmnopqrstuvwxyz0001";
      await setup(170, id);
      const mark = calls.length;
      const j = await bizcityStartLedgerJob(170, who(170, REF_A), income("chat:jf1"), origin, "agent:owner");
      if (!j.ok || !j.action) return assert.fail(JSON.stringify(j));
      const ap = await call(170, "POST", `/actions/${j.action.id}/approve`, {}, REF_A);
      assert.equal(ap.status, 200, ap.text);
      assert.deepEqual(seen.map((s) => s.tool), ["journal.record", "journal.mirror"]);
      const rec = seen[0]!;
      assert.equal(calls.slice(mark, rec.composioCallsBefore).some((c) => c.slug === "GOOGLESHEETS_SPREADSHEETS_VALUES_APPEND"), false, "chưa có lệnh ghi Sheet nào trước journal.record");
      assert.equal(calls.slice(rec.composioCallsBefore).some((c) => c.slug === "GOOGLESHEETS_SPREADSHEETS_VALUES_APPEND"), true, "lệnh ghi Sheet đến SAU");
      assert.equal(rec.args.entries.length, 1);
      assert.equal(rec.args.entries[0].kind, "fin.cash");
      assert.match(rec.args.entries[0].idempotency_key, /^job:cb_[0-9a-f]{16}$/);
      assert.match(rec.args.entries[0].title, /^Thu 5\.000\.000 ₫ — Xuân Huy$/);
      assert.equal("state" in rec.args.entries[0] || "mirror" in rec.args.entries[0] || "contract" in rec.args.entries[0], false, "site tự đặt state / mirror");
      const mir = seen[1]!;
      assert.equal(mir.args.sheet, "ok");
      assert.match(mir.args.row_ref, /^ThuChi!A2:/);
      assert.deepEqual(mir.args.idempotency_keys, [rec.args.entries[0].idempotency_key]);
      assert.equal((sheets.get(`${id}|ThuChi`) ?? []).length, 2);
    });
  });

  it("JF2 the site does NOT offer journal.record (older site) ⇒ the old path: Sheet written, no journal call", async () => {
    await withDeps({ offers: false }, async () => {
      const { bizcityStartLedgerJob } = await import("../jobs/ledger-job.js");
      const id = "JFBOOK2abcdefghijklmnopqrstuvwxyz0002";
      await setup(171, id);
      const j = await bizcityStartLedgerJob(171, who(171, REF_A), income("chat:jf2"), origin, "agent:owner");
      if (!j.ok || !j.action) return assert.fail(JSON.stringify(j));
      assert.equal((await call(171, "POST", `/actions/${j.action.id}/approve`, {}, REF_A)).status, 200);
      assert.equal(seen.length, 0);
      assert.equal((sheets.get(`${id}|ThuChi`) ?? []).length, 2);
    });
  });

  it("JF3 the site offers it but journal.record FAILS ⇒ NO Sheet write, action failed journal_failed; after the site recovers the same words work and write ONCE", async () => {
    await withDeps({ offers: true, recordFails: true }, async () => {
      const { bizcityStartLedgerJob } = await import("../jobs/ledger-job.js");
      const id = "JFBOOK3abcdefghijklmnopqrstuvwxyz0003";
      await setup(172, id);
      const j = await bizcityStartLedgerJob(172, who(172, REF_A), income("chat:jf3"), origin, "agent:owner");
      if (!j.ok || !j.action) return assert.fail(JSON.stringify(j));
      const bad = await call(172, "POST", `/actions/${j.action.id}/approve`, {}, REF_A);
      assert.equal(bad.status, 502, bad.text);
      assert.match(bad.text, /journal_failed/);
      assert.equal((sheets.get(`${id}|ThuChi`) ?? []).length, 1, "sổ ghi trước: journal lỗi thì Sheet không bị ghi");
      assert.equal(seen.filter((s) => s.tool === "journal.mirror").length, 0, "chưa có dòng journal thì không có gì để báo gương");
      assert.equal(await jobStatus(172, j.job_id), "failed");
      recordFails = false; // the site recovers: the same words start a NEW Job; the record id is the same ⇒ the site never makes a second row
      const again = await bizcityStartLedgerJob(172, who(172, REF_A), income("chat:jf3"), origin, "agent:owner");
      if (!again.ok || !again.action) return assert.fail(JSON.stringify(again));
      assert.equal((await call(172, "POST", `/actions/${again.action.id}/approve`, {}, REF_A)).status, 200);
      assert.equal((sheets.get(`${id}|ThuChi`) ?? []).length, 2);
      const keys = seen.filter((s) => s.tool === "journal.record").map((s) => s.args.entries[0].idempotency_key);
      assert.equal(new Set(keys).size, 1, "hai lần thử cùng một khoá dòng sổ");
    });
  });

  it("JF4 journal.mirror fails ⇒ the write still succeeds (the row stays pending, the site reconciles)", async () => {
    await withDeps({ offers: true, mirrorFails: true }, async () => {
      const { bizcityStartLedgerJob } = await import("../jobs/ledger-job.js");
      const id = "JFBOOK4abcdefghijklmnopqrstuvwxyz0004";
      await setup(173, id);
      const j = await bizcityStartLedgerJob(173, who(173, REF_A), income("chat:jf4"), origin, "agent:owner");
      if (!j.ok || !j.action) return assert.fail(JSON.stringify(j));
      assert.equal((await call(173, "POST", `/actions/${j.action.id}/approve`, {}, REF_A)).status, 200);
      assert.deepEqual(seen.map((s) => s.tool), ["journal.record", "journal.mirror"]);
      assert.equal(await jobStatus(173, j.job_id), "completed_verified");
    });
  });

  it("JF5 the Sheet cannot be read back ⇒ the mirror is reported FAILED with the code (the journal row is still the truth)", async () => {
    await withDeps({ offers: true }, async () => {
      const { bizcityStartLedgerJob } = await import("../jobs/ledger-job.js");
      const id = "JFBOOK5abcdefghijklmnopqrstuvwxyz0005";
      await setup(174, id);
      const j = await bizcityStartLedgerJob(174, who(174, REF_A), income("chat:jf5"), origin, "agent:owner");
      if (!j.ok || !j.action) return assert.fail(JSON.stringify(j));
      breakReadBack = true;
      const bad = await call(174, "POST", `/actions/${j.action.id}/approve`, {}, REF_A);
      breakReadBack = false;
      assert.equal(bad.status, 502, bad.text);
      const mir = seen.find((s) => s.tool === "journal.mirror");
      assert.equal(mir?.args.sheet, "failed");
      assert.equal(mir?.args.error_code, "read_back_mismatch");
    });
  });

  it("JF6 the other four books are journal-first too (K1d): the right kind, key and title for debts / progress / plan, journal BEFORE the Sheet, mirror AFTER", async () => {
    await withDeps({ offers: true }, async () => {
      const { bizcityStartLedgerJob } = await import("../jobs/ledger-job.js");
      const id = "JFBOOK6abcdefghijklmnopqrstuvwxyz0006";
      await setup(175, id);
      const cases: [Record<string, unknown>, string, RegExp, RegExp][] = [
        [{ book: "debts", source_ref: "chat:jf6a", entries: [{ kind: "open", direction: "receivable", party: "Lan", amount: "3 triệu", occurred_at: "2026-10-01" }] }, "fin.debt", /^job:debt_[0-9a-f]{16}$/, /^Lan NỢ mình 3\.000\.000 ₫$/],
        [{ book: "progress", source_ref: "chat:jf6b", entries: [{ subject: "Làm website", percent: 60, occurred_at: "2026-10-12" }] }, "task.progress", /^job:prog_[0-9a-f]{16}$/, /^Làm website: 60% \(đang làm\)$/],
        [{ book: "plan", source_ref: "chat:jf6c", entries: [{ name: "Doanh thu", metric: "income", target: "20 triệu", month: "2026-10" }] }, "fin.plan", /^job:plan_[0-9a-f]{16}$/, /^Kế hoạch “Doanh thu”: THU 20\.000\.000 ₫/],
      ];
      for (const [input, kind, keyRe, titleRe] of cases) {
        seen = [];
        const j = await bizcityStartLedgerJob(175, who(175, REF_A), input, origin, "agent:owner");
        if (!j.ok || !j.action) return assert.fail(JSON.stringify(j));
        const mark = calls.length;
        const ap = await call(175, "POST", `/actions/${j.action.id}/approve`, {}, REF_A);
        assert.equal(ap.status, 200, ap.text);
        assert.deepEqual(seen.map((x) => x.tool), ["journal.record", "journal.mirror"], kind);
        const e = seen[0]!.args.entries[0];
        assert.equal(e.kind, kind);
        assert.match(e.idempotency_key, keyRe);
        assert.match(e.title, titleRe);
        assert.equal(calls.slice(mark, seen[0]!.composioCallsBefore).some((c) => c.slug === "GOOGLESHEETS_SPREADSHEETS_VALUES_APPEND"), false, kind + ": journal trước Sheet");
        assert.equal(seen[1]!.args.sheet, "ok");
      }
    });
  });

  it("JF7 checklist: a new task AND every later version are journal rows (key job:<task>.v<n>); a journal failure on a revision stops the append", async () => {
    await withDeps({ offers: true }, async () => {
      const { bizcityStartLedgerJob, bizcityStartUpdateJob } = await import("../jobs/ledger-job.js");
      const id = "JFBOOK7abcdefghijklmnopqrstuvwxyz0007";
      await setup(176, id);
      const j = await bizcityStartLedgerJob(176, who(176, REF_A), { book: "checklist", source_ref: "chat:jf7a", entries: [{ title: "Gọi khách Lan", due_date: "2026-10-30" }] }, origin, "agent:owner");
      if (!j.ok || !j.action) return assert.fail(JSON.stringify(j));
      assert.equal((await call(176, "POST", `/actions/${j.action.id}/approve`, {}, REF_A)).status, 200);
      const created = seen.find((x) => x.tool === "journal.record")!.args.entries[0];
      assert.equal(created.kind, "task.todo");
      assert.match(created.idempotency_key, /^job:task_[0-9a-f]{16}\.v1$/);
      assert.equal(created.title, "☐ Gọi khách Lan");
      const taskId = (created.idempotency_key as string).slice(4, -3);
      // revision 1 → 2 (journal fails first: nothing appended; then the site recovers)
      const rowsBefore = (sheets.get(`${id}|CongViec`) ?? []).length;
      seen = [];
      recordFails = true;
      const u1 = await bizcityStartUpdateJob(176, who(176, REF_A), { source_ref: "chat:jf7b", items: [{ record_id: taskId, expected_version: 1, changes: { done: true } }] }, origin, "agent:owner");
      if (!u1.ok || !u1.action) return assert.fail(JSON.stringify(u1));
      const bad = await call(176, "POST", `/actions/${u1.action.id}/approve`, {}, REF_A);
      assert.equal(bad.status, 502, bad.text);
      assert.match(bad.text, /journal_failed/);
      assert.equal((sheets.get(`${id}|CongViec`) ?? []).length, rowsBefore, "journal lỗi ⇒ không nối dòng mới vào Sheet");
      recordFails = false;
      seen = [];
      const u2 = await bizcityStartUpdateJob(176, who(176, REF_A), { source_ref: "chat:jf7b", items: [{ record_id: taskId, expected_version: 1, changes: { done: true } }] }, origin, "agent:owner");
      if (!u2.ok || !u2.action) return assert.fail(JSON.stringify(u2));
      assert.equal((await call(176, "POST", `/actions/${u2.action.id}/approve`, {}, REF_A)).status, 200);
      assert.deepEqual(seen.map((x) => x.tool), ["journal.record", "journal.mirror"]);
      const rev = seen[0]!.args.entries[0];
      assert.equal(rev.idempotency_key, `job:${taskId}.v2`);
      assert.equal(rev.title, "☑ Gọi khách Lan");
      assert.equal(rev.card.version, 2);
      assert.equal((sheets.get(`${id}|CongViec`) ?? []).length, rowsBefore + 1);
      assert.equal(seen[1]!.args.sheet, "ok");
    });
  });
});

// [2026-10-18 03:11 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K1c (R-JN-16) — the cash report is answered from the JOURNAL first (same adding-up function), the Sheet answers when the journal cannot
describe("PHASE-0.117 cash report from the journal (door to the site faked)", () => {
  const who = (tenantId: number, ref: string) => ({ tenantId, userRef: ref, admin: false, interactive: true });
  const origin = { surface: "zalo_1_1" as const, account_id: "100001" };
  type Item = { source_ref: string; doc_date: string; kind: string; card: Record<string, unknown>; origin: { ref: string }; created_at: string };
  let store: Item[] = [];
  let offers = true;
  let findFails = false;
  let findCalls = 0;
  const fakeDeps = () => ({
    list: async () => ({ ok: true, cached: false, tools: offers ? [{ name: "journal.record" }, { name: "journal.mirror" }, { name: "journal.find" }] : [{ name: "journal.record" }, { name: "journal.mirror" }] }) as never,
    peek: () => null,
    call: async (_s: unknown, tool: string, args: Record<string, any>) => {
      const okRes = (data: unknown) => ({ ok: true, result: { structuredContent: { data } } }) as never;
      if (tool === "journal.record") {
        for (const e of args.entries as any[]) if (!store.some((x) => x.source_ref === e.source_ref)) store.push({ source_ref: e.source_ref, doc_date: e.doc_date, kind: e.kind, card: e.card, origin: e.origin, created_at: "2026-10-18T08:00:00Z" });
        return okRes({ entries: (args.entries as any[]).map((e, i) => ({ idempotency_key: e.idempotency_key, entry_id: i + 1, status: "created" })) });
      }
      if (tool === "journal.mirror") return okRes({ updated: 1 });
      if (tool === "journal.find") {
        findCalls++;
        if (findFails) return { ok: false, kind: "site", status: 500, code: "boom", message: "x" } as never;
        const hit = store.filter((x) => x.kind === args.kind && (!args.from || x.doc_date >= args.from) && (!args.to || x.doc_date <= args.to));
        const off = Number(args.offset ?? 0);
        return okRes({ items: hit.slice(off, off + Number(args.limit ?? 20)), total: hit.length });
      }
      return okRes({});
    },
  });
  const withDeps = async (fn: () => Promise<void>) => {
    const { bizcitySetJournalDeps } = await import("../jobs/journal-first.js");
    bizcitySetJournalDeps(fakeDeps());
    store = [];
    offers = true;
    findFails = false;
    findCalls = 0;
    try {
      await fn();
    } finally {
      bizcitySetJournalDeps(null);
    }
  };
  const writeEntry = async (keyId: number, src: string, type: "income" | "expense", amount: string, day: string, category: string) => {
    const { bizcityStartLedgerJob } = await import("../jobs/ledger-job.js");
    const j = await bizcityStartLedgerJob(keyId, who(keyId, REF_A), { source_ref: src, entries: [{ type, amount, occurred_at: day, category }] }, origin, "agent:owner");
    if (!j.ok || !j.action) return assert.fail(JSON.stringify(j));
    assert.equal((await call(keyId, "POST", `/actions/${j.action.id}/approve`, {}, REF_A)).status, 200);
  };
  const book = async (keyId: number, id: string) => {
    await connectSheets(keyId, REF_A);
    sheets.set(`${id}|ThuChi`, [[...CASHBOOK_COLUMNS.cashbook_v1]]);
    await bind(keyId, REF_A, { spreadsheet_id: id, tab: "ThuChi", template: "cashbook_v1" });
  };
  const report = async (keyId: number, accountId: string | null) => {
    const { bizcityComposioRead } = await import("./composio-service.js");
    const r = await bizcityComposioRead(keyId, "sheets.report", { from: "2026-10-01", to: "2026-10-31" }, accountId, who(keyId, REF_A));
    assert.ok(r.ok, JSON.stringify(r));
    return (r.ok ? r.data.data : {}) as Record<string, any>;
  };

  it("JR1 a complete journal answers the report: source journal, numbers = the Sheet's, by category and by day included", async () => {
    await withDeps(async () => {
      const id = "JRBOOK1abcdefghijklmnopqrstuvwxyz0001";
      await book(180, id);
      await writeEntry(180, "chat:jr1a", "income", "5 triệu", "2026-10-16", "bán hàng");
      await writeEntry(180, "chat:jr1b", "expense", "800 nghìn", "2026-10-16", "vận chuyển");
      await writeEntry(180, "chat:jr1c", "income", "3 triệu", "2026-10-17", "bán hàng");
      const jr = await report(180, "100001");
      assert.equal(jr.source, "journal");
      assert.equal(jr.journal_rows, 3);
      const sheet = await report(180, null); // no Zalo number (web route) ⇒ the Sheet answers
      assert.equal(sheet.source, undefined);
      for (const k of ["income", "expense", "net", "rows_used"]) assert.equal(jr[k], sheet[k], k);
      assert.deepEqual(jr.by_category, sheet.by_category);
      assert.deepEqual(jr.by_day, sheet.by_day);
      assert.equal(jr.income, 8_000_000);
      assert.equal(jr.net, 7_200_000);
    });
  });

  it("JR2 rows that only exist in the Sheet (written before journal-first) ⇒ the journal is NOT complete ⇒ the Sheet answers, so the numbers are never short", async () => {
    await withDeps(async () => {
      const id = "JRBOOK2abcdefghijklmnopqrstuvwxyz0002";
      await book(181, id);
      await writeEntry(181, "chat:jr2a", "income", "5 triệu", "2026-10-16", "bán hàng");
      (sheets.get(`${id}|ThuChi`) ?? []).push(["cb_aaaaaaaaaaaaaaaa", "2026-10-15", "income", "2000000", "VND", "cũ", "", "", "chat", "chat:old", "", "aaaaaaaa", "2026-10-15T00:00:00Z"]);
      const r = await report(181, "100001");
      assert.equal(r.source, undefined);
      assert.equal(r.income, 7_000_000, "cả dòng cũ chỉ có trong Sheet");
    });
  });

  it("JR3 the site does not offer journal.find, or it fails ⇒ the Sheet answers (never an error for the person)", async () => {
    await withDeps(async () => {
      const id = "JRBOOK3abcdefghijklmnopqrstuvwxyz0003";
      await book(182, id);
      await writeEntry(182, "chat:jr3a", "income", "5 triệu", "2026-10-16", "bán hàng");
      offers = false;
      const a = await report(182, "100001");
      assert.equal(a.source, undefined);
      assert.equal(a.income, 5_000_000);
      offers = true;
      findFails = true;
      const b = await report(182, "100001");
      assert.equal(b.source, undefined);
      assert.equal(b.income, 5_000_000);
    });
  });
});

// [2026-10-18 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2c (R-JN-23) — "gửi google sheet cho anh": the Sheet is an EXPORT of journal rows, made at once in the person's own Drive
describe("PHASE-0.117 export to Google Sheet (bizcitySheetsExport)", () => {
  const who = (tenantId: number, ref: string) => ({ tenantId, userRef: ref, admin: false, interactive: true });
  const cashRow = (i: number, amount: number) => [`cb_${String(i).padStart(16, "0")}`, "2026-10-18", "income", String(amount), "VND", "", "", "Khách A", "journal", `cb_${String(i).padStart(16, "0")}`, "job_x", "", "2026-10-18 08:00:00"];
  const rowsFor = (n: number) => (cols: readonly string[]) => Array.from({ length: n }, (_, i) => { const r = cashRow(i + 1, 1000 * (i + 1)); return cols.length === 15 ? [...r, "", "active"] : r; });

  it("X1 no book yet ⇒ the spreadsheet is CREATED in the person's Drive, header written, rows appended + read back, the LINK returned", async () => {
    await connectSheets(190, REF_A);
    const { bizcitySheetsExport } = await import("./composio-service.js");
    const before = creates;
    const r = await bizcitySheetsExport(190, who(190, REF_A), "cashbook", rowsFor(2));
    assert.ok(r.ok, JSON.stringify(r));
    if (!r.ok) return;
    assert.equal(creates, before + 1);
    assert.equal(r.data.created, true);
    assert.equal(r.data.appended, 2);
    assert.match(r.data.link, /^https:\/\/docs\.google\.com\/spreadsheets\/d\/NEWBOOK\d+\w*\/edit$/);
    const id = /\/d\/([^/]+)\//.exec(r.data.link)![1]!;
    const tab = sheets.get(`${id}|${r.data.tab}`) ?? [];
    assert.equal(tab[0]?.[0], "record_id");
    assert.equal(tab.length, 3);
  });

  it("X2 exporting again appends only what the sheet does not have (column J = record id): no double rows", async () => {
    await connectSheets(191, REF_A);
    const { bizcitySheetsExport } = await import("./composio-service.js");
    const first = await bizcitySheetsExport(191, who(191, REF_A), "cashbook", rowsFor(2));
    assert.ok(first.ok);
    const again = await bizcitySheetsExport(191, who(191, REF_A), "cashbook", rowsFor(3));
    assert.ok(again.ok && again.data.appended === 1 && again.data.already === 2 && again.data.created === false, JSON.stringify(again));
    const same = await bizcitySheetsExport(191, who(191, REF_A), "cashbook", rowsFor(3));
    assert.ok(same.ok && same.data.appended === 0 && same.data.already === 3);
  });

  it("X3 a person who already bound a cash book ⇒ rows go to THAT tab (template layout respected), no new file", async () => {
    await connectSheets(192, REF_A);
    const id = "XPBOOK3abcdefghijklmnopqrstuvwxyz0003";
    sheets.set(`${id}|ThuChi`, [[...CASHBOOK_COLUMNS.cashbook_v1]]);
    await bind(192, REF_A, { spreadsheet_id: id, tab: "ThuChi", template: "cashbook_v1" });
    const { bizcitySheetsExport } = await import("./composio-service.js");
    const before = creates;
    const r = await bizcitySheetsExport(192, who(192, REF_A), "cashbook", rowsFor(1));
    assert.ok(r.ok && r.data.created === false && r.data.tab === "ThuChi", JSON.stringify(r));
    assert.equal(creates, before);
    assert.equal((sheets.get(`${id}|ThuChi`) ?? []).length, 2);
    assert.equal((sheets.get(`${id}|ThuChi`) ?? [])[1]!.length, 13);
  });

  it("X4 not connected to Google ⇒ a clean refusal (no file, nothing written)", async () => {
    const { bizcitySheetsExport } = await import("./composio-service.js");
    const r = await bizcitySheetsExport(193, who(193, REF_B), "cashbook", rowsFor(1));
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.code, "not_connected");
  });
});
