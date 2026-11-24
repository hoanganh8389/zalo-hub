/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G6 — khối khoảng trống trong báo cáo khách buổi sáng
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bizcityConsultGapsBrief, bizcityIsCustomerReportInstruction } from "./consult-gaps.js";
import { bizcityJobDueUserText } from "../scheduler/job-due-turn.js";

describe("khoảng trống tư vấn trong báo cáo khách (S95-G6)", () => {
  it("nhận ra chỉ dẫn báo cáo khách, có dấu hay không dấu", () => {
    assert.ok(bizcityIsCustomerReportInstruction("Tổng hợp khách hàng NGÀY HÔM QUA cho chủ shop: (1) …"));
    assert.ok(bizcityIsCustomerReportInstruction("tong hop khach hang hom qua"));
    assert.ok(!bizcityIsCustomerReportInstruction("Báo cáo doanh số NGÀY HÔM QUA"));
  });

  it("rỗng ⇒ chuỗi rỗng; có khoảng trống ⇒ ≤ 4 dòng, nhãn nhóm, không người", () => {
    assert.equal(bizcityConsultGapsBrief({ no_match: [], missing_ask: [], declined: [] }), "");
    const t = bizcityConsultGapsBrief(
      {
        no_match: [{ group_ref: "33", need_keys: ["goals", "for_whom"], count: 12 }],
        missing_ask: [{ group_ref: "31", ask: "dị ứng đạm sữa bò", count: 9 }],
        declined: [{ ref: "product:587", suggested: 20, chosen: 2, declined_rate: 0.9 }],
      },
      (g) => ({ "31": "Sữa bột trẻ em", "33": "Sữa hạt" })[g] ?? g,
    );
    const lines = t.split("\n");
    assert.equal(lines.length, 4);
    assert.match(t, /12 lượt khách tìm ở nhóm «Sữa hạt»/);
    assert.match(t, /«dị ứng đạm sữa bò» ở nhóm «Sữa bột trẻ em»/);
    assert.match(t, /product:587 được gợi ý 20 lần, khách chọn 2/);
  });

  it("tin của lượt job_due nối khối thêm vào cuối, không có thì giữ nguyên", () => {
    const job = { instruction: "Tổng hợp khách hàng hôm qua", publish_scenario: null } as unknown as Parameters<typeof bizcityJobDueUserText>[0];
    const plain = bizcityJobDueUserText(job);
    assert.equal(bizcityJobDueUserText(job, "  "), plain);
    assert.ok(bizcityJobDueUserText(job, "Khoảng trống tư vấn 7 ngày: x").endsWith("Khoảng trống tư vấn 7 ngày: x"));
  });
});
