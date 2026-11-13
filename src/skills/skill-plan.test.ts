/**
 * PHASE-0.101 S102-B9/B2/B3 — `skill-plan@1` thuần: luật cứng đọc lời dặn tự nhiên, gộp + kiểm catalog, lời thường cho chủ, K1 khớp, K2 khối ghim,
 * trần bước Q102-3. Mẫu dùng ĐÚNG lời dặn mẫu 🔎 của SPA (core/skills/app SKILL_TEMPLATES "research").
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B9 — test.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  extractSkillRules,
  fitPlan,
  matchSkillPlans,
  mergeSkillPlan,
  parseSkillCompileReply,
  skillBodyHash,
  skillPinnedSection,
  skillPlanSummaryVi,
  skillStepCap,
  SKILL_PLAN_MAX_BYTES,
  type SkillPlan,
} from "./skill-plan.js";

const RESEARCH = `---
name: nghien-cuu-facebook
description: "Dùng khi tôi yêu cầu tìm kiếm, nghiên cứu về Nghiên cứu Facebook: tìm ở các trang tôi đã chọn rồi trả file Excel."
---

# Nghiên cứu Facebook

Nếu tôi yêu cầu tìm kiếm hoặc nghiên cứu về **[chủ đề — ví dụ: quảng cáo Facebook]**, thì hãy:

1. Vào các trang này để tìm (chỉ dùng các trang này):
   - https://www.facebook.com/business/news
   - https://www.socialmediatoday.com
   - [thêm trang bạn tin dùng…]
2. Chỉ lấy thông tin trong **[6 tháng]** gần đây.
3. Mỗi kết quả ghi lại: tiêu đề, ngày, trang nguồn, ý chính (1–2 câu), link.
4. Gửi tôi **file Excel** với các cột: STT · Tiêu đề · Ngày · Nguồn · Ý chính · Link.
5. Trong tin nhắn, tóm tắt 3 điều đáng chú ý nhất.

Lưu ý:
- Không tìm thấy thì nói thẳng là không tìm thấy, đừng tự bịa.
- Viết tiếng Việt, ngắn gọn, dễ hiểu.
`;

const NUTRI = `Nếu tôi nhờ tìm nghiên cứu về dinh dưỡng, thì hãy tìm ở who.int, nih.gov và viendinhduong.vn trong 5 năm gần đây.
Trả file Excel, các cột: STT, Tiêu đề, Năm, Nguồn, Kết luận, Link.
Đừng lấy blog bán hàng.`;

const CATALOG = ["web_search", "web_fetch", "create_excel_file", "create_csv_file", "knowledge.search", "skills.get"];

describe("① luật cứng đọc lời dặn tự nhiên", () => {
  it("mẫu 🔎: nguồn từ URL, Excel + 6 cột, 6 tháng, bước đánh số, điều cấm, chỗ chưa điền, câu kích hoạt lấy ví dụ trong ngoặc", () => {
    const r = extractSkillRules(RESEARCH, "Dùng khi tôi yêu cầu tìm kiếm, nghiên cứu về Nghiên cứu Facebook: tìm ở các trang tôi đã chọn rồi trả file Excel.");
    assert.deepEqual(r.sources, ["facebook.com", "socialmediatoday.com"]);
    assert.equal(r.output.kind, "xlsx");
    assert.deepEqual(r.output.columns, ["STT", "Tiêu đề", "Ngày", "Nguồn", "Ý chính", "Link"]);
    assert.equal(r.window, "6 tháng");
    assert.equal(r.steps.length, 5);
    assert.equal(r.steps[0]!.tool, "web_fetch");
    assert.equal(r.steps[3]!.tool, "create_excel_file");
    assert.ok(r.forbid.some((f) => f.startsWith("Không tìm thấy thì nói thẳng")), JSON.stringify(r.forbid));
    assert.ok(r.unresolved.includes("[thêm trang bạn tin dùng…]"), JSON.stringify(r.unresolved));
    assert.ok(r.triggers.some((t) => t.includes("quảng cáo Facebook")), JSON.stringify(r.triggers));
    assert.ok(!r.triggers.some((t) => t.includes("[")), "không để ngoặc vuông trong câu kích hoạt");
  });

  it("lời dặn một đoạn (không mẫu): tên miền trần, '5 năm gần đây', cột ngăn bằng dấu phẩy, câu 'Đừng'", () => {
    const r = extractSkillRules(NUTRI);
    assert.deepEqual(r.sources, ["who.int", "nih.gov", "viendinhduong.vn"]);
    assert.equal(r.window, "5 năm");
    assert.deepEqual(r.output.columns, ["STT", "Tiêu đề", "Năm", "Nguồn", "Kết luận", "Link"]);
    assert.ok(r.forbid.includes("Đừng lấy blog bán hàng."), JSON.stringify(r.forbid));
    assert.ok(r.triggers.some((t) => /tìm nghiên cứu về dinh dưỡng/.test(t)), JSON.stringify(r.triggers));
    assert.equal(r.unresolved.length, 0);
  });

  it("không có gì đặc biệt ⇒ đầu ra text, không nguồn, không bịa", () => {
    const r = extractSkillRules("Trả lời khách thật lịch sự.");
    assert.equal(r.output.kind, "text");
    assert.deepEqual(r.sources, []);
    assert.deepEqual(r.triggers, []);
  });
});

describe("② + ③ gộp model, kiểm catalog", () => {
  it("JSON model hợp lệ (có rác quanh) ⇒ parse được; sai dạng ⇒ null", () => {
    assert.deepEqual(parseSkillCompileReply('Đây: {"triggers":["tin facebook ads mới"],"steps":[{"say":"tìm","tool":"web_search"}]} xong')?.triggers, ["tin facebook ads mới"]);
    assert.equal(parseSkillCompileReply("không phải json"), null);
    assert.equal(parseSkillCompileReply('{"steps":"x"}'), null);
  });

  it("tool lạ ⇒ bỏ tool + ghi unresolved; khoá model `skills_get` ⇒ tên catalog `skills.get`; by=model", () => {
    const rules = extractSkillRules(RESEARCH);
    const p = mergeSkillPlan({
      name: "nghien-cuu-facebook",
      version: 2,
      body: RESEARCH,
      rules,
      reply: { triggers: ["facebook ads có gì mới"], steps: [{ say: "tìm tin", tool: "web_search" }, { say: "đọc skill", tool: "skills_get" }, { say: "chạy script", tool: "shell.exec" }] },
      catalog: CATALOG,
    });
    assert.equal(p.by, "model");
    assert.deepEqual(p.steps.map((s) => s.tool), ["web_search", "skills.get", ""]);
    assert.ok(p.unresolved.some((u) => u.includes("shell.exec")));
    assert.ok(p.triggers.includes("facebook ads có gì mới"));
    assert.equal(p.body_hash, skillBodyHash(RESEARCH));
    assert.equal(p.version, 2);
  });

  it("không có model ⇒ kế hoạch luật cứng (by=rules), est_steps ≥ số bước", () => {
    const p = mergeSkillPlan({ name: "x-y", version: 1, body: NUTRI, rules: extractSkillRules(NUTRI), reply: null, catalog: CATALOG });
    assert.equal(p.by, "rules");
    assert.ok(p.est_steps >= p.steps.length + 3);
  });

  it("fitPlan giữ ≤ 4 KB", () => {
    const base = mergeSkillPlan({ name: "big", version: 1, body: NUTRI, rules: extractSkillRules(NUTRI), reply: null, catalog: CATALOG });
    const fat: SkillPlan = { ...base, forbid: Array.from({ length: 8 }, (_, i) => `điều cấm số ${i} `.repeat(20)), steps: Array.from({ length: 12 }, (_, i) => ({ n: i + 1, say: "bước dài ".repeat(30), tool: "web_search" })) };
    assert.ok(Buffer.byteLength(JSON.stringify(fitPlan(fat)), "utf8") <= SKILL_PLAN_MAX_BYTES);
  });
});

describe("lời thường cho chủ", () => {
  it("nói khi nào dùng, nguồn, đầu ra + cột, và cảnh báo chỗ chưa điền", () => {
    const p = mergeSkillPlan({ name: "nghien-cuu-facebook", version: 1, body: RESEARCH, rules: extractSkillRules(RESEARCH), reply: null, catalog: CATALOG });
    const lines = skillPlanSummaryVi(p).join("\n");
    assert.match(lines, /Khi bạn hỏi kiểu/);
    assert.match(lines, /Chỉ tìm ở: facebook\.com, socialmediatoday\.com/);
    assert.match(lines, /Gửi bạn: file Excel — cột STT · Tiêu đề/);
    assert.match(lines, /⚠ Còn chỗ chưa rõ: .*thêm trang bạn tin dùng/);
  });
});

describe("K1 khớp + K2 ghim + trần bước", () => {
  const plan = (name: string, triggers: string[], est = 8): SkillPlan => ({ ...mergeSkillPlan({ name, version: 1, body: NUTRI, rules: extractSkillRules(NUTRI), reply: null, catalog: CATALOG }), triggers, est_steps: est });
  const nutri = plan("nghien-cuu-dinh-duong", ["tìm nghiên cứu về dinh dưỡng", "bằng chứng khoa học dinh dưỡng"]);
  const fb = plan("nghien-cuu-facebook", ["tin quảng cáo facebook"]);

  it("trúng nguyên câu (bỏ dấu, hoa thường) ⇒ phrase", () => {
    const m = matchSkillPlans("Tìm nghiên cứu về DINH DƯỠNG cho người cao tuổi giúp mình", [fb, nutri]);
    assert.equal(m?.name, "nghien-cuu-dinh-duong");
    assert.equal(m?.strength, "phrase");
  });

  it("trúng ≥ 2 từ có nghĩa và ≥ 60 % ⇒ words; một từ chung ⇒ không khớp", () => {
    assert.equal(matchSkillPlans("có tin gì về quảng cáo trên facebook không", [nutri, fb])?.strength, "words");
    assert.equal(matchSkillPlans("facebook hôm nay sao rồi", [nutri, fb]), null);
    assert.equal(matchSkillPlans("", [nutri]), null);
  });

  it("trần bước: không ghim ⇒ giữ; ghim ⇒ ≥ 20, theo ước lượng + 3, ≤ 30; không hạ trần cao hơn", () => {
    assert.equal(skillStepCap(10, null), 10);
    assert.equal(skillStepCap(10, nutri), 20);
    assert.equal(skillStepCap(10, plan("a-b", [], 25)), 28);
    assert.equal(skillStepCap(10, plan("a-c", [], 60)), 30);
    assert.equal(skillStepCap(40, nutri), 40);
  });

  it("khối ghim nói nguồn, cột Excel bắt buộc, không bịa, và khoá tool đọc nguyên văn", () => {
    const s = skillPinnedSection(nutri, "skills_get");
    assert.match(s, /khớp skill `nghien-cuu-dinh-duong`/);
    assert.match(s, /Chỉ dùng các nguồn: who\.int, nih\.gov, viendinhduong\.vn/);
    assert.match(s, /BẮT BUỘC là file Excel với các cột: STT · Tiêu đề · Năm/);
    assert.match(s, /không bịa link/);
    assert.match(s, /`skills_get` với name="nghien-cuu-dinh-duong"/);
    assert.doesNotMatch(skillPinnedSection(nutri, null), /skills_get/);
  });
});
