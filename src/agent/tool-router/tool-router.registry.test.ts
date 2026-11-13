import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadExecutorRegistry } from "../../executors/executor-registry.js";
import { buildToolIndex, rankTools } from "./tool-index.js";

// [2026-10-18 09:53 PM Johnny Chu - Chu Hoàng Anh] TOOL-ROUTER v1 — kiểm trên REGISTRY THẬT (contracts/executors): mỗi câu mẫu khai báo là một ca kiểm
const { executors, errors } = loadExecutorRegistry();
const tools: Record<string, { description: string }> = {};
// [2026-10-21 12:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 ACI (doc 96 F-6) — site tools (`site_tools`) rank like the cell's own
for (const e of executors) for (const k of [...e.cell_tools, ...(e.site_tools ?? [])]) tools[k] = { description: `${tools[k]?.description ?? ""} ${e.label}`.trim() };
const index = buildToolIndex(tools, executors);

describe("tool-router — registry thật", () => {
  it("R1 the registry still loads with the new optional `intents` field", () => {
    assert.deepEqual(errors, []);
    assert.ok(executors.filter((e) => e.intents).length >= 16);
  });

  it("R2 every declared example ranks one of ITS tools among the top candidates", () => {
    const misses: string[] = [];
    for (const e of executors) {
      for (const ex of e.intents?.examples ?? []) {
        const top = rankTools(ex, index).map((r) => r.key);
        if (![...e.cell_tools, ...(e.site_tools ?? [])].some((k) => top.includes(k))) misses.push(`${e.id}: «${ex}» → [${top.join(", ")}]`);
      }
    }
    assert.deepEqual(misses, []);
  });

  it("R3 the real 18/10 sentences find the right tool", () => {
    const cases: [string, string][] = [
      // ca thật 22:53: "lưu lại ý này" = GHI CHÚ (notebook_remember; v1.4: journal_note chỉ gắn thẻ tệp), không phải `meeting` (máy trạng thái mở / kết thúc / lưu biên bản)
      ["lưu lại ý này trong cuộc họp: chốt giá gói coach 2 triệu", "notebook_remember"],
      ["bắt đầu họp với team marketing", "meeting"],
      ["tạo file excel danh sách lớp học gồm tên và số điện thoại", "create_excel_file"],
      ["chút nữa đăng lên facebook nhé", "connected_apps_draft"],
      ["nhắc anh 8h sáng mai gọi chị Lan", "schedule_task"],
      ["tạo file excel danh sách lớp học", "create_excel_file"],
      // [2026-10-18 11:29 PM Johnny Chu - Chu Hoàng Anh] v1.3 — log thật 23:xx: "không ứng viên"
      ["tìm kiếm nghiên cứu về dinh dưỡng cho anh", "web_search"],
      ["tổng hợp nghiên cứu mới về giấc ngủ giúp anh", "web_search"],
      ["ok, tạo file excel nhé", "create_excel_file"],
      // 23:27 / 23:39: "lưu ghi chú" = notebook_remember (journal_note chỉ gắn thẻ một TỆP vừa gửi)
      ["lưu vào ghi chú cho anh nhé", "notebook_remember"],
      ["lưu ghi chú buổi họp cần phải Giống như đang làm với khách hàng thì mình phải cho khách thấy cái đẹp nhất", "notebook_remember"],
      // [2026-10-27 01:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 HOTFIX-VAULT-ROUTE — Zalo 27/10 00:38 turn 14443: candidates were read_document … send_site_media, no vault_move ⇒ "công cụ không khả dụng"
      ["lưu TL-7251 vào kho sản phẩm", "vault_move"],
      ["kho tri thức sản phẩm của em thế nào rồi, có gì rồi", "vault_list"],
    ];
    for (const [text, key] of cases) assert.ok(rankTools(text, index).some((r) => r.key === key), `${text} → ${JSON.stringify(rankTools(text, index))}`);
  });

  it("R5 v1.3 sibling tools of one executor are told apart by the tool's own name word: 'excel' ⇒ create_excel_file FIRST and dominant (≥ +3)", () => {
    for (const [text, key] of [["ok, tạo file excel nhé", "create_excel_file"], ["xuất file csv danh sách khách", "create_csv_file"], ["lưu lại ý này trong cuộc họp: chốt giá 2 triệu", "notebook_remember"]] as const) {
      const r = rankTools(text, index);
      assert.equal(r[0]?.key, key, `${text} → ${JSON.stringify(r)}`);
      assert.ok(r.length === 1 || r[0]!.score >= r[1]!.score + 3, `${text} không trội: ${JSON.stringify(r)}`);
    }
  });

  it("R6 doc 122 R-REGISTRY-V2: EVERY executor has a group; a tool that needs a file in the turn is marked (journal_note)", () => {
    assert.deepEqual(executors.filter((e) => !e.group).map((e) => e.id), []);
    const jn = index.find((e) => e.key === "journal_note");
    assert.deepEqual(jn?.requires, ["file_in_turn"]);
    assert.equal(index.find((e) => e.key === "notebook_remember")?.group, "notebook");
  });

  it("R4 small talk pulls no tool", () => {
    for (const t of ["chào em", "cảm ơn em nhé", "hôm nay trời đẹp quá", "ok em", "em khỏe không"]) assert.deepEqual(rankTools(t, index), [], t);
  });
});
