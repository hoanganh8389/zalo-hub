// [2026-10-19 11:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W4 (B14/B15) — tổng hợp nhóm: trích có trích dẫn, mã cộng tiền, phiên bản theo nhóm, cập nhật chỉ đọc tin mới.
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import ExcelJS from "exceljs";
import type { HubMcpResult } from "../../brain-core/mcp/hub-mcp-client.js";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

const dataDir = setupTestEnv();
const { dataDir: envDataDir } = await import("../../config/env.js");
const c = await import("./group-compile.js");
const run = await import("./group-compile-run.js");
const { versionStoreFor } = await import("../../file-versions/version-record.js");

after(async () => {
  const { closeDatabase } = await import("../../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

const OWNER = "111111111";
const LAN = "222222222";
const GID = "900000001";
const ok = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { structuredContent: { success: true, data } } });
const item = (id: number, who: string, text: string) => ({ msg_ref: `482.${id}`, at: `2026-10-19 14:${String(id % 60).padStart(2, "0")}:00`, sender: { label: who, role: "member", key: "s1" }, type: "text", text });

describe("PHASE-0.124 W4 — group-compile (thuần)", () => {
  it("test chạy trên DB tạm", () => assert.equal(envDataDir, dataDir));

  it("parseMoney: chấp nhận dạng viết số, từ chối số mơ hồ; cộng BigInt không mất số", () => {
    assert.equal(c.parseMoney("12.500.000"), 12500000n);
    assert.equal(c.parseMoney("12,500,000 đ"), 12500000n);
    assert.equal(c.parseMoney("7500000"), 7500000n);
    assert.equal(c.parseMoney("12tr5"), null);
    assert.equal(c.parseMoney("khoảng 12 triệu"), null);
    const facts = [{ fields: { "Số tiền": "9.007.199.254.740.993" }, src: ["482.1"] }, { fields: { "Số tiền": "1" }, src: ["482.2"] }];
    assert.equal(c.totals(facts, ["Số tiền"]).sums["Số tiền"], 9007199254740994n, "vượt Number.MAX_SAFE_INTEGER vẫn đúng");
    assert.equal(c.fmtMoney(12500000n), "12.500.000");
  });

  it("parseFacts: bỏ dòng trỏ tin ngoài trang / không có nguồn / rỗng; cột lạ bị bỏ", () => {
    const raw = JSON.stringify({ facts: [
      { fields: { "Nội dung": "HĐ 0091", "Số tiền": "12.500.000", bịa: "x" }, src: ["482.10"] },
      { fields: { "Nội dung": "ngoài trang" }, src: ["999.1"] },
      { fields: { "Nội dung": "" }, src: ["482.10"] },
      { fields: { "Nội dung": "không nguồn" } },
    ] });
    const r = c.parseFacts(`Đây: ${raw}`, ["Nội dung", "Số tiền"], new Set(["482.10"]));
    assert.equal(r.facts.length, 1);
    assert.equal(r.dropped, 3);
    assert.deepEqual(r.facts[0]!.fields, { "Nội dung": "HĐ 0091", "Số tiền": "12.500.000" });
  });

  it("dedupe gộp nguồn; safeText chặn công thức chèn", () => {
    const d = c.dedupeFacts([{ fields: { a: "X" }, src: ["482.1"] }, { fields: { a: "x" }, src: ["482.2"] }], ["a"]);
    assert.equal(d.length, 1);
    assert.deepEqual(d[0]!.src, ["482.1", "482.2"]);
    assert.equal(c.safeText("=HYPERLINK(\"http://x\")"), "'=HYPERLINK(\"http://x\")");
    assert.equal(c.safeText("-5"), "'-5");
    assert.equal(c.safeText("bình thường"), "bình thường");
  });
});

describe("PHASE-0.124 W4 — runCompile (site / model / gửi file giả)", () => {
  const page1 = [item(100, "Anh Tùng ABC", "HĐ 0091 còn nợ 12.500.000"), item(101, "Chị Lan", "HĐ 0092 nợ 7.500.000, hẹn 25/10"), item(102, "Anh Tùng ABC", "=cmd|' /C calc'!A0")];
  const page2 = [item(110, "Anh Tùng ABC", "HĐ 0093 nợ 1.000.000")];
  const model = (prompt: string): string => {
    const facts = [] as { fields: Record<string, string>; src: string[] }[];
    if (prompt.includes("[482.100]")) facts.push({ fields: { "Hoá đơn": "0091", "Số tiền": "12.500.000" }, src: ["482.100"] });
    if (prompt.includes("[482.101]")) facts.push({ fields: { "Hoá đơn": "0092", "Số tiền": "7.500.000" }, src: ["482.101"] }, { fields: { "Hoá đơn": "0092", "Số tiền": "7.500.000" }, src: ["482.101"] });
    if (prompt.includes("[482.110]")) facts.push({ fields: { "Hoá đơn": "0093", "Số tiền": "1.000.000" }, src: ["482.110"] });
    return JSON.stringify({ facts });
  };

  function harness(sender: string, isGroup: boolean, pages: Record<string, unknown>[]) {
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    const sent: { thread: string; name: string; data: Buffer; caption?: string }[] = [];
    let p = 0;
    const site = async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      const r = name === "group.messages" ? ok(pages[p++] ?? { items: [], has_more: false }) : ok({ entry_id: 5 });
      return { r, o: (await import("../tools/mcp-result.js")).interpretMcpResult(r) };
    };
    const ctx = {
      account: { id: "acc-w4", tenantId: 0, ownerUserId: OWNER, ownerAgent: null } as never,
      message: { threadId: isGroup ? GID : "dm-1", threadType: isGroup ? 1 : 0, isGroup, senderId: sender, senderName: sender === OWNER ? "Chủ" : "Chị Lan (KT)", text: "" } as never,
      port: { surface: "zalo_personal", zalo: null } as never,
      ghiNhanDaGui: () => undefined,
    };
    const deps = { generate: async (prompt: string) => model(prompt), deliver: async (dctx: { message: { threadId: string } }, name: string, data: Buffer, caption?: string) => (sent.push({ thread: dctx.message.threadId, name, data, caption }), "ok"), now: () => new Date("2026-10-19T10:00:00Z") };
    return { calls, sent, site, ctx, deps };
  }
  const target = { groupRef: "NH-482", gid: GID, name: "Kế toán ABC" };
  const groupArgs = { thread_id: GID };

  it("người được giao trong nhóm: v1 gửi TRONG nhóm, tổng do mã cộng, trang Nguồn + Ghi chú, ghi dòng sổ sản phẩm", async () => {
    const h = harness(LAN, true, [{ name: "Kế toán ABC", items: page1, has_more: false, cursor: "482.102", order: "asc" }]);
    const r = await run.runCompile(h.ctx as never, { task: "bảng công nợ khách ABC tháng 10", columns: ["Hoá đơn", "Số tiền"], title: "Công nợ ABC T10" }, target, 2, h.site as never, groupArgs, { from: "2026-10-01", to: "2026-10-31" }, h.deps as never);
    assert.match(r as string, /GỬI vào cuộc trò chuyện này: Công nợ ABC T10\.xlsx \(bản v1\)/);
    assert.match(r as string, /tổng do MÃ cộng: Số tiền 20\.000\.000/);
    assert.equal(h.sent[0]!.thread, GID);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(h.sent[0]!.data as never);
    assert.deepEqual(wb.worksheets.map((s) => s.name), ["Tổng hợp", "Nguồn", "Ghi chú"]);
    const text = JSON.stringify(wb.worksheets.map((s) => s.getSheetValues()));
    assert.match(text, /0092/);
    assert.doesNotMatch(text, /"=cmd/, "câu bắt đầu bằng = không thành công thức");
    const rec = h.calls.find((x) => x.name === "group.product.record")!;
    assert.equal(rec.args.v, 1);
    assert.equal(rec.args.requested_by, "Chị Lan (KT)");
    const fam = versionStoreFor("acc-w4").findRoot(`acc-w4:grp:${GID}`, "Công nợ ABC T10", "xlsx", Date.now());
    assert.equal(fam?.group?.gid, GID, "FV-12: họ phiên bản thuộc nhóm");
    assert.equal(fam?.versions[0]?.workpack?.requested_by.tier, 2);
    assert.equal(fam?.versions[0]?.workpack?.facts, 2, "dòng trùng đã gộp");
  });

  it("chủ yêu cầu TRONG nhóm, cập nhật: v2 chỉ đọc tin SAU mốc v1, file về chat riêng của chủ, giữ dòng cũ", async () => {
    const h = harness(OWNER, true, [{ name: "Kế toán ABC", items: page2, has_more: false, cursor: "482.110", order: "asc" }]);
    const r = await run.runCompile(h.ctx as never, { task: "cập nhật bảng công nợ", title: "Công nợ ABC T10", update: true }, target, 1, h.site as never, groupArgs, { from: "2026-10-01", to: "2026-10-31" }, h.deps as never);
    assert.equal(h.calls[0]!.args.after_msg_ref, "482.102", "chỉ đọc sau mốc của bản trước");
    assert.equal(h.sent[0]!.thread, OWNER, "chủ ⇒ chat riêng (Q124-5)");
    assert.match(h.sent[0]!.name, /^Công nợ ABC T10 - v2 sửa \d{8}-\d{4}\.xlsx$/);
    assert.match(r as string, /bản v2, sửa từ v1/);
    assert.match(r as string, /Số tiền 21\.000\.000/);
    const fam = versionStoreFor("acc-w4").findRoot(`acc-w4:grp:${GID}`, "Công nợ ABC T10", "xlsx", Date.now());
    const v2 = fam!.versions[1]!;
    assert.equal(v2.parent_v, 1);
    assert.match(v2.kept, /giữ 2 dòng của v1/);
    assert.match(v2.added[0]!, /\+1 dòng từ tin mới 482\.110/);
    assert.equal(v2.workpack?.requested_by.tier, 1);
  });

  it("không có tin mới ⇒ không làm bản mới; thiếu việc ⇒ hỏi lại", async () => {
    const h = harness(OWNER, false, [{ items: [], has_more: false }]);
    const r = await run.runCompile(h.ctx as never, { task: "cập nhật", title: "Công nợ ABC T10", update: true }, target, 1, h.site as never, groupArgs, {}, h.deps as never);
    assert.match(r as string, /chưa có tin mới sau bản v2/);
    assert.equal(h.sent.length, 0);
    const q = await run.runCompile(h.ctx as never, { task: "x" }, target, 1, h.site as never, groupArgs, {}, h.deps as never);
    assert.equal(typeof q === "object" && (q as { ok: boolean }).ok, false);
  });

  it("chủ nhắn RIÊNG: không ghi dòng sổ qua MCP (bộ ghi tệp của lượt chủ làm), tiêu đề an toàn làm tên file", async () => {
    const h = harness(OWNER, false, [{ name: "Kế toán ABC", items: page1, has_more: true, cursor: "482.102", order: "latest" }]);
    await run.runCompile(h.ctx as never, { task: "danh sách hoá đơn", title: 'HĐ: "tháng 10" / ABC' }, target, 1, h.site as never, groupArgs, {}, h.deps as never);
    assert.equal(h.calls.some((x) => x.name === "group.product.record"), false);
    assert.equal(h.sent[0]!.name, "HĐ tháng 10 ABC.xlsx");
  });
});
