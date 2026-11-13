/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-17 04:22 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-B1 — executor `document.file.capture`: có trong registry, đúng bậc, và lượt có file vào hộp thư ghi MỘT hàng sổ (R-EXEC-4)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { loadExecutorRegistry, registryRuleErrors } from "../executors/executor-registry.js";
import { DOCUMENT_FILE_CAPTURE } from "./owner-capture.js";

describe("PHASE-0.121 S121-B1 document.file.capture", () => {
  const { executors, errors } = loadExecutorRegistry();

  it("executor nạp được, khớp hằng của cell, bậc R1 draft, chỉ chủ/nhân sự, không theo lịch, không là tool", () => {
    assert.deepEqual(errors, []);
    const e = executors.find((x) => x.id === DOCUMENT_FILE_CAPTURE);
    assert.ok(e, "thiếu contracts/executors/document.file.capture.json");
    assert.deepEqual([e.risk, e.side_effect, e.confirm, e.schedulable, e.status], ["R1", "draft", "never", false, "coded"]);
    assert.deepEqual([...e.audience].sort(), ["owner", "staff"], "khách không bao giờ lưu vào Bộ não của chủ");
    assert.deepEqual(e.cell_tools, [], "lưu file chạy trước lượt agent, không phải tool model gọi");
    assert.deepEqual(registryRuleErrors([e]), []);
  });

  it("lượt Zalo ghi hàng sổ khi có file mới / lỗi, không ghi khi chỉ trùng (gửi lại)", () => {
    const src = readFileSync(fileURLToPath(new URL("../zalo/message-turn-processor.ts", import.meta.url)), "utf8");
    const at = src.indexOf("captureOwnerFilesDetailed({");
    const line = src.slice(at, src.indexOf("return { saved:", at));
    assert.match(line, /if \(r\.queued \+ r\.failed > 0\) recordMcpCall\(axis, \{ tool: DOCUMENT_FILE_CAPTURE,/);
    assert.match(line, /ok: r\.queued > 0/);
    assert.doesNotMatch(line, /r\.duplicate > 0\) recordMcpCall/);
  });
});
