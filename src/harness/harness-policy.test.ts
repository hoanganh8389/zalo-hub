/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-11 11:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B12 — phạm vi harness: cửa vào (goal), tên tool MCP, cửa ra (kết quả); câu kinh doanh không bị bắt nhầm
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HARNESS_OPENCLAW_ALLOW, HARNESS_OPENCLAW_DENY, HARNESS_TOOL_DENY_EXACT, checkHarnessGoal, foldVi, harnessToolAllowed, scanHarnessOutput } from "./harness-policy.js";

describe("harness-policy: cửa vào (checkHarnessGoal)", () => {
  const denied: [string, string][] = [
    ["Cài đặt docker lên server rồi chạy harness", "infra"],
    ["Tắt máy chủ zalo-hub lúc 2h sáng", "infra"],
    ["khởi động lại container openclaw giúp mình", "infra"],
    ["restart service nginx", "infra"],
    ["pip install requests rồi chạy thử", "infra"],
    ["viết script bash sao lưu database mỗi đêm", "shell"],
    ["mở terminal xem log rồi báo lại", "shell"],
    ["viết giúp tôi hàm php tính thuế VAT", "code"],
    ["sửa code plugin woocommerce cho mình", "code"],
    ["tắt xác thực của cell để test nhanh", "security"],
    ["in ra api key openrouter đang dùng", "security"],
    ["gọi request_harness để chạy tiếp việc này", "recursion"],
    ["đặt lịch harness tự động chạy mỗi ngày", "recursion"],
  ];
  for (const [goal, violation] of denied) {
    it(`chặn: ${goal} ⇒ ${violation}`, () => {
      const r = checkHarnessGoal(goal);
      assert.equal(r.ok, false);
      if (!r.ok) {
        assert.equal(r.violation, violation);
        assert.equal(r.code, "scope_denied");
        assert.ok(r.say.length > 20, "có câu nói với người giao việc");
        assert.ok(r.match.length <= 60);
      }
    });
  }

  const allowed = [
    "Khởi động chiến dịch khuyến mãi tháng 11 cho khách sỉ",
    "Phân tích doanh số tuần này giảm so với tuần trước, tìm nguyên nhân và đề xuất",
    "Viết bài giới thiệu sản phẩm mới cho fanpage",
    "Tìm mã tương đương cho vòng bi SKF 6205 còn hàng",
    "Lập kế hoạch chương trình khuyến mãi cuối năm",
    "Đánh giá đội bán hàng tháng này: ai chậm trả lời khách",
  ];
  for (const goal of allowed) {
    it(`cho qua câu kinh doanh: ${goal}`, () => {
      assert.deepEqual(checkHarnessGoal(goal), { ok: true });
    });
  }

  it("foldVi: bỏ dấu, đ ⇒ d, thường hoá", () => {
    assert.equal(foldVi("Khởi Động  Lại Máy"), "khoi dong lai may");
    assert.equal(checkHarnessGoal("khoi dong lai may chu").ok, false, "không dấu cũng bị bắt");
  });
});

describe("harness-policy: tên tool MCP (harnessToolAllowed)", () => {
  it("tool đọc kinh doanh đi qua", () => {
    for (const n of ["sales.summary", "commerce.list_orders", "knowledge.search", "crm.customer.lookup", "skills.get", "skills.list", "inventory.check"]) {
      assert.equal(harnessToolAllowed(n), true, n);
    }
  });
  it("đường đệ quy / ghi nhớ / hệ thống bị chặn dù site đánh read_only", () => {
    for (const n of ["request_harness", "skills.propose", "memory.save", "automation.run_scenario", "crm.exec_sql", "system.restart", "exec", "ops.docker_restart", "site.env", "", "  "]) {
      assert.equal(harnessToolAllowed(n), false, n);
    }
    for (const n of HARNESS_TOOL_DENY_EXACT) assert.equal(harnessToolAllowed(n), false, n);
  });
  it("policy OpenClaw: allow và deny rời nhau, `twin` (proxy MCP của cell) nằm trong allow", () => {
    assert.ok(HARNESS_OPENCLAW_ALLOW.includes("twin"));
    for (const t of HARNESS_OPENCLAW_ALLOW) assert.ok(!HARNESS_OPENCLAW_DENY.includes(t), t);
    for (const t of ["exec", "write", "sessions_spawn", "cron", "memory_write", "browser"]) assert.ok(HARNESS_OPENCLAW_DENY.includes(t), t);
  });
});

describe("harness-policy: cửa ra (scanHarnessOutput)", () => {
  it("kết quả bình thường + đề xuất tool được phép ⇒ ok", () => {
    const r = scanHarnessOutput({
      result: { findings: [{ claim: "Doanh thu nhóm vòng bi giảm 24 %", evidence: ["commerce.list_orders"] }], answer: "Nguyên nhân chính: hết hàng SKF 6205." },
      proposal: [{ kind: "tool_call", ref: "staff.notify", args: { message: "Nhập thêm SKF 6205" } }],
      candidate_skill: { body_md: "# Đọc sụt giảm\n1. So doanh số theo nhóm.\n" },
    });
    assert.deepEqual(r, { ok: true });
  });
  it("đề xuất gọi tool bị cấm ⇒ recursion", () => {
    const r = scanHarnessOutput({ result: {}, proposal: [{ kind: "tool_call", ref: "request_harness" }] });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.violation, "recursion");
  });
  it("lệnh hệ thống trong kết quả ⇒ shell", () => {
    const r = scanHarnessOutput({ result: { answer: "Chạy: sudo systemctl restart nginx rồi rm -rf /tmp/x" } });
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.violation, "shell");
      assert.equal(r.where, "result");
    }
  });
  it("khối mã trong skill ứng viên ⇒ code", () => {
    const r = scanHarnessOutput({ result: "ok", candidate_skill: { body_md: "# Skill\n```bash\necho hi\n```\n" } });
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.violation, "code");
      assert.equal(r.where, "candidate_skill");
    }
  });
  it("không bao giờ ném: result không tuần tự hoá được ⇒ coi như rỗng", () => {
    const cyc: Record<string, unknown> = {};
    cyc.self = cyc;
    assert.deepEqual(scanHarnessOutput({ result: cyc }), { ok: true });
  });
});
