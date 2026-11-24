// [2026-10-18 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2c — book_export: the spreadsheet is BUILT FROM the journal, only when asked (Google Sheet ⇒ link, Excel ⇒ file)
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../../shared/test-env-setup.js";
import type { TurnAxis } from "../../turn-axis.js";
import type { HubMcpResult } from "../../../brain-core/mcp/hub-mcp-client.js";

let dataDir: string;
let mod: typeof import("./book-export-tool.js");
before(async () => {
  dataDir = setupTestEnv();
  mod = await import("./book-export-tool.js");
});
after(async () => {
  await (await import("../../../conversation/database.js")).closeDatabase().catch(() => undefined);
  cleanupTestEnv(dataDir);
});

const U = "a".repeat(64);
const axisOf = (role: "owner" | "staff" | "customer", tools = ["journal.find"]): TurnAxis =>
  ({ surface: "zalo_personal", role, modes: ["notebook"], blocks: [], userHash: U, traceId: "t1", tenantId: 7, accountId: "100001", capture: { files: true, remember: true }, anchorMsgId: "m1", packsRead: [], captured: 0, rememberCalls: 0, siteTools: tools.map((name) => ({ name })) }) as unknown as TurnAxis;
const ok = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { structuredContent: { success: true, data } } }) as unknown as HubMcpResult;
const item = (i: number, type: string, amount: number) => ({ entry_id: i, kind: "fin.cash", source_ref: `cb_${String(i).padStart(16, "0")}`, doc_date: "2026-10-18", card: { type, amount, currency: "VND", counterparty: "Khách A" }, origin: { ref: "job_ABCDEFGHIJKLM" }, created_at: "2026-10-18 08:00:00" });

function harness(axis: TurnAxis, items: unknown[]) {
  const calls = { find: [] as Record<string, unknown>[], deliver: [] as { name: string; bytes: number; caption?: string }[], exported: [] as { family: string; rows: string[][] }[] };
  const t = mod.createBookExportTool({ axis, isolated: false, port: {} as never, account: { id: "acc1" } as never, message: { threadId: "u1", threadType: 0 } as never, ghiNhanDaGui: () => undefined }, {
    scopeOf: () => ({ keyId: 7 }) as never,
    callSite: async (_s, _n, args) => {
      calls.find.push(args);
      const off = Number(args.offset ?? 0);
      return ok({ items: items.slice(off, off + 20), total: items.length });
    },
    deliver: async (_c, name, data, caption) => {
      calls.deliver.push({ name, bytes: data.length, ...(caption ? { caption } : {}) });
      return `Đã gửi file ${name}.`;
    },
    sheetsExport: async (_t, _w, family, rowsFor) => {
      const rows = rowsFor(["record_id", "occurred_at", "type", "amount", "currency", "category", "description", "counterparty", "source", "source_ref", "job_id", "created_by", "created_at"], "cashbook_v1");
      calls.exported.push({ family, rows });
      return { ok: true, data: { link: "https://docs.google.com/spreadsheets/d/XYZ/edit", appended: rows.length, already: 0, created: true, tab: "Sheet1" } };
    },
  });
  return { calls, run: (input: unknown) => (t.execute as (i: unknown) => Promise<unknown>)(input).then((r) => (typeof r === "string" ? r : JSON.stringify(r))) };
}

describe("PHASE-0.117 book_export", () => {
  it("E1 excel: rows read from the journal (all pages), a real .xlsx sent into the chat, nothing written anywhere else", async () => {
    const items = Array.from({ length: 25 }, (_, i) => item(i + 1, i % 2 ? "expense" : "income", 1000 * (i + 1)));
    const h = harness(axisOf("owner"), items);
    const r = await h.run({ book: "cashbook", format: "excel" });
    assert.match(r, /^Đã gửi file cashbook-\d{4}-\d{2}-\d{2}\.xlsx\./);
    assert.match(r, /25 dòng/);
    assert.equal(h.calls.find.length, 2, "đọc đủ 2 trang");
    assert.equal(h.calls.find[0]!.kind, "fin.cash");
    assert.equal(h.calls.deliver.length, 1);
    assert.ok(h.calls.deliver[0]!.bytes > 1000, "file xlsx thật");
    assert.equal(h.calls.exported.length, 0, "excel không đụng Google");
  });

  it("E2 google_sheet: rows mapped to the BOUND template's columns, J = record id, the link comes back", async () => {
    const h = harness(axisOf("owner"), [item(1, "income", 5_000_000)]);
    const r = await h.run({ book: "cashbook", format: "google_sheet" });
    assert.match(r, /^Đã xuất sổ thu chi lên Google Sheet \(vừa tạo bảng tính/);
    assert.match(r, /Link: https:\/\/docs\.google\.com\/spreadsheets\/d\/XYZ\/edit/);
    const row = h.calls.exported[0]!.rows[0]!;
    assert.equal(row.length, 13);
    assert.equal(row[0], "cb_0000000000000001");
    assert.equal(row[2], "income");
    assert.equal(row[3], "5000000");
    assert.equal(row[8], "journal");
    assert.equal(row[9], "cb_0000000000000001", "cột J = mã dòng ⇒ xuất lại không trùng");
    assert.equal(h.calls.deliver.length, 0);
  });

  it("E3 an empty book ⇒ says so, creates nothing; no journal door ⇒ honest error; a customer cannot export", async () => {
    const h = harness(axisOf("owner"), []);
    assert.match(await h.run({ book: "debts", format: "google_sheet" }), /^Sổ công nợ chưa có dòng nào/);
    assert.equal(h.calls.exported.length, 0);
    assert.match(await harness(axisOf("owner", []), []).run({ book: "cashbook", format: "excel" }), /Website chưa mở sổ ghi chép/);
    assert.match(await harness(axisOf("customer"), [item(1, "income", 1)]).run({ book: "cashbook", format: "excel" }), /Chỉ chủ tài khoản hoặc nhân sự/);
  });

  it("E4 the date range is passed to the journal read", async () => {
    const h = harness(axisOf("staff"), [item(1, "income", 1)]);
    await h.run({ book: "cashbook", format: "excel", from: "2026-10-01", to: "2026-10-31" });
    assert.equal(h.calls.find[0]!.from, "2026-10-01");
    assert.equal(h.calls.find[0]!.to, "2026-10-31");
  });
});

// [2026-10-21 02:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.123 W4 (B15) — any Twin Sheet exports to Excel from the site's twinsheet.* tools
describe("PHASE-0.123 book_export for any Twin Sheet", () => {
  const FIELDS = [
    { key: "doc_date", label: "Ngày", type: "date" },
    { key: "bai_hoc", label: "Bài học", type: "text" },
    { key: "diem", label: "Điểm", type: "percent" },
    { key: "ket_qua", label: "Kết quả", type: "select", options: [{ v: "dat", label: "Đạt" }, { v: "chua", label: "Chưa đạt" }] },
    { key: "xong", label: "Xong", type: "boolean" },
    { key: "ghi_chu", label: "Ghi chú", type: "long_text", hidden: true },
    { key: "ref_code", label: "Mã", type: "ref_code" },
  ];
  const row = (i: number) => ({ ref_code: `DL-${i}`, values: { doc_date: "2026-10-18", bai_hoc: `Bài ${i}`, diem: 80 + (i % 10), ket_qua: i % 2 ? "dat" : "chua", xong: i % 2, ghi_chu: "ẩn" } });

  function sheetHarness(axis: TurnAxis, opts: { rows?: number; describeFails?: boolean } = {}) {
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    const deliver: { name: string; bytes: number }[] = [];
    const total = opts.rows ?? 130;
    const t = mod.createBookExportTool({ axis, isolated: false, port: {} as never, account: { id: "acc1" } as never, message: { threadId: "u1", threadType: 0 } as never, ghiNhanDaGui: () => undefined } as never, {
      scopeOf: () => ({ keyId: 7 }) as never,
      callSite: async (_s, name, args) => {
        calls.push({ name, args });
        if (name === "twinsheet.describe") return opts.describeFails ? ({ ok: false, error: "x" } as unknown as HubMcpResult) : ok({ display_name: "Sổ học tiếng Anh", fields: FIELDS });
        const off = Number(args.offset ?? 0);
        return ok({ rows: Array.from({ length: Math.max(0, Math.min(100, total - off)) }, (_, k) => row(off + k + 1)), total });
      },
      deliver: async (_c, name, data) => {
        deliver.push({ name, bytes: data.length });
        return `Đã gửi file ${name}.`;
      },
    });
    return { calls, deliver, run: (input: unknown) => (t.execute as (i: unknown) => Promise<unknown>)(input).then((r) => (typeof r === "string" ? r : JSON.stringify(r))) };
  }
  const ax = (tools = ["twinsheet.describe", "twinsheet.rows"]) => axisOf("owner", tools);

  it("S1 excel of a custom sheet: describe once, rows in pages of 100, one real .xlsx named after the sheet", async () => {
    const h = sheetHarness(ax());
    const r = await h.run({ sheet: "data.s123", format: "excel" });
    assert.match(r, /^Đã gửi file Sổ học tiếng Anh \d{4}-\d{2}-\d{2}\.xlsx\./);
    assert.match(r, /130 dòng/);
    assert.deepEqual(h.calls.map((c) => c.name), ["twinsheet.describe", "twinsheet.rows", "twinsheet.rows"]);
    assert.equal(h.calls[1]!.args.sheet, "data.s123");
    assert.equal(h.calls[2]!.args.offset, 100);
    assert.equal(h.deliver.length, 1);
    assert.ok(h.deliver[0]!.bytes > 1000);
  });

  it("S2 date range goes to the site; an empty sheet creates no file", async () => {
    const h = sheetHarness(ax(), { rows: 0 });
    const r = await h.run({ sheet: "data.s123", format: "excel", from: "2026-10-01", to: "2026-10-31" });
    assert.match(r, /^Sổ học tiếng Anh chưa có dòng nào trong khoảng này/);
    assert.equal(h.calls[1]!.args.from, "2026-10-01");
    assert.equal(h.calls[1]!.args.to, "2026-10-31");
    assert.equal(h.deliver.length, 0);
  });

  it("S3 Google Sheet for a free-column sheet is refused honestly (no half export); exactly one of book / sheet", async () => {
    const h = sheetHarness(ax());
    assert.match(await h.run({ sheet: "data.s123", format: "google_sheet" }), /Gương Google Sheet cho sổ này chưa có/);
    assert.equal(h.calls.length, 0, "nothing was read");
    assert.match(await h.run({ format: "excel" }), /đúng MỘT trong hai/);
    assert.match(await h.run({ book: "cashbook", sheet: "data.s123", format: "excel" }), /đúng MỘT trong hai/);
  });

  it("S4 no twinsheet door, a failing describe, a customer: honest errors, nothing delivered", async () => {
    const none = sheetHarness(ax(["journal.find"]));
    assert.match(await none.run({ sheet: "data.s123", format: "excel" }), /chưa mở công cụ đọc sổ/);
    assert.equal(none.calls.length, 0);
    const bad = sheetHarness(ax(), { describeFails: true });
    assert.match(await bad.run({ sheet: "data.s999", format: "excel" }), /Không đọc được cấu trúc/);
    assert.equal(bad.deliver.length, 0);
    const cust = sheetHarness(axisOf("customer", ["twinsheet.describe", "twinsheet.rows"]));
    assert.match(await cust.run({ sheet: "data.s123", format: "excel" }), /Chỉ chủ tài khoản hoặc nhân sự/);
    assert.equal(cust.calls.length, 0);
  });

  it("S5 the schema accepts only a sheet key shape, never a path or a free sentence", async () => {
    const t = mod.createBookExportTool({ axis: ax(), isolated: false, port: {} as never, account: { id: "a" } as never, message: {} as never, ghiNhanDaGui: () => undefined } as never) as unknown as { inputSchema: { safeParse: (v: unknown) => { success: boolean } } };
    for (const good of ["data.s123", "fin.cash", "task.todo"]) assert.equal(t.inputSchema.safeParse({ sheet: good, format: "excel" }).success, true, good);
    for (const bad of ["../etc/passwd", "DATA.S1", "data", "data.s1;drop", "một sổ nào đó", "x".repeat(60) + ".a"]) assert.equal(t.inputSchema.safeParse({ sheet: bad, format: "excel" }).success, false, bad);
  });

  it("S6 sheetCell / sheetColumns: numbers stay numbers, a choice shows its label, yes/no in words, hidden columns dropped, the code last", () => {
    const f = (type: string, extra: Record<string, unknown> = {}) => ({ key: "k", label: "K", type, ...extra }) as never;
    assert.equal(mod.sheetCell(f("money"), "250000"), 250000);
    assert.equal(mod.sheetCell(f("percent"), 80), 80);
    assert.equal(mod.sheetCell(f("money"), "abc"), "abc");
    assert.equal(mod.sheetCell(f("boolean"), 1), "Có");
    assert.equal(mod.sheetCell(f("boolean"), 0), "Không");
    assert.equal(mod.sheetCell(f("select", { options: [{ v: "a", label: "Đạt" }] }), "a"), "Đạt");
    assert.equal(mod.sheetCell(f("select", { options: [] }), "zz"), "zz");
    assert.equal(mod.sheetCell(f("text"), null), "");
    assert.equal(mod.sheetCell(f("text"), 0 as never), "0");
    assert.deepEqual(mod.sheetColumns(FIELDS as never).map((c) => c.key), ["doc_date", "bai_hoc", "diem", "ket_qua", "xong", "ref_code"]);
    assert.deepEqual(mod.sheetColumns([{ key: "a", label: "A", type: "text" }] as never).map((c) => c.key), ["a"]);
  });
});
