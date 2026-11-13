/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-08 11:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C9 — nhãn/thanh/chip của trang Client & MCP
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clientMatchesChip, fmtBytes, inputSourceLabel, logFileName, packStatus, pctOf, wouldLabel, wouldTone, WOULD_LABEL } from "./client-mcp-labels";

describe("client-mcp-labels", () => {
  it("mọi `would` của doc 50 §5 có nhãn tiếng Việt; mã lạ giữ nguyên", () => {
    for (const w of ["run", "ask_inputs", "confirm_then_run", "explain_not_configured", "ask_channel", "confirm_channel", "no_channel_scenario", "no_match_chat"]) {
      assert.ok(WOULD_LABEL[w], w);
      assert.notEqual(wouldLabel(w), w);
    }
    assert.equal(wouldLabel("la_ma"), "la_ma");
    assert.equal(wouldTone("explain_not_configured"), "amber");
    assert.equal(wouldTone("run"), "green");
  });

  it("chip lọc: Cần xem = có lý do bất kỳ; Lệch bản = site_newer; Lỗi MCP = mcp_error", () => {
    assert.equal(clientMatchesChip([], ""), true);
    assert.equal(clientMatchesChip([], "attention"), false);
    assert.equal(clientMatchesChip(["capped"], "attention"), true);
    assert.equal(clientMatchesChip(["capped"], "drift"), false);
    assert.equal(clientMatchesChip(["site_newer"], "drift"), true);
    assert.equal(clientMatchesChip(["mcp_error"], "mcp"), true);
  });

  it("dung lượng, phần trăm kẹp, nguồn input, trạng thái gói, tên file tải", () => {
    assert.equal(fmtBytes(512), "512 B");
    assert.match(fmtBytes(1536), /^1,5 KB$/);
    assert.match(fmtBytes(8 * 1024 * 1024), /^8 MB$/);
    assert.equal(pctOf(5, 0), 0);
    assert.equal(pctOf(200, 100), 100);
    assert.equal(pctOf(1, 3), 33.3);
    assert.equal(inputSourceLabel("cell_tool:compose"), "Trợ lý tự làm (compose)");
    assert.equal(inputSourceLabel("ask_user"), "Hỏi người nhắn");
    assert.equal(packStatus("capped").tone, "red");
    assert.equal(packStatus("xyz").label, "xyz");
    assert.equal(logFileName(7, new Date(2026, 9, 8, 9, 5)), "client-mcp-log-k7-20261008-0905.json");
  });
});
