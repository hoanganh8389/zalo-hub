/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 09:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B15 (ca 14114→14115) — a file of the earlier turn still being built is told to the next turn: <PendingFiles> in the XML (format + age, never the request text), valid XML, and TCA-9.
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { markFilePending, resetPendingFiles } from "../pending-files.js";
import { scoreTurn, type TurnEvidence } from "./adherence.js";
import { renderPendingFiles } from "./xml.js";
import { validateXmlFragment } from "./validate.js";
import { TURN_CONTEXT_POLICY_VERSION, TURN_CONTEXT_CONTRACT, type TurnContextDiag } from "./types.js";

afterEach(() => resetPendingFiles());

const diag = (o: Partial<TurnContextDiag> = {}): TurnContextDiag => ({ contract: TURN_CONTEXT_CONTRACT, turn_id: "t", built_at: "2026-10-24T14:19:00.000Z", message_count: 4, truncated: false, job_count: 0, jobs_complete: true, ref_count: 0, refs: [], source_checks: [], token_estimate: 300, build_ms: 5, policy_version: TURN_CONTEXT_POLICY_VERSION, route: "chat", valid: true, ...o });
const ev = (reply: string, d: Partial<TurnContextDiag> = {}): TurnEvidence => ({ diag: diag(d), door: { open: false }, prevOpenAsk: false, userChars: 6, userCodes: [], tools: [], toolCodes: [], reply });

describe("<PendingFiles>", () => {
  it("renders format and age only, with the note; empty ⇒ nothing; the fragment parses", () => {
    const x = renderPendingFiles([{ format: "xlsx", since_s: 42 }]);
    assert.match(x, /<PendingFiles count="1" note="[^"]*KHÔNG đề nghị làm lại bằng chữ[^"]*">/);
    assert.match(x, /<File format="xlsx" since_s="42" \/>/);
    assert.equal(validateXmlFragment(x).valid, true);
  });
  it("the pending-files map feeds the same shape (label never leaves the map)", () => {
    markFilePending("100006", "7481", { format: "xlsx", startedAt: 1_000, label: "yêu cầu có số 0912345678" }, 1_000);
    const x = renderPendingFiles([{ format: "xlsx", since_s: 5 }]);
    assert.doesNotMatch(x, /0912345678/);
  });
});

describe("TCA-9", () => {
  it("a pending file and an answer that offers a text copy or denies the file ⇒ fail", () => {
    assert.equal(scoreTurn(ev("Đây chưa phải file Excel, em gửi nội dung để chép sang Excel.", { pending_files: 1 })).checks["TCA-9"], "fail");
    assert.equal(scoreTurn(ev("Em không có công cụ tạo file.", { pending_files: 1 })).fail_codes.some((c) => c.startsWith("TCA-9")), true);
  });
  it("a pending file and an answer that says it is coming ⇒ pass; no pending file ⇒ na", () => {
    assert.equal(scoreTurn(ev("Dạ file Excel đang được dựng, em gửi ngay.", { pending_files: 1 })).checks["TCA-9"], "pass");
    assert.equal(scoreTurn(ev("Đây chưa phải file Excel.", { pending_files: 0 })).checks["TCA-9"], "na");
  });
});
