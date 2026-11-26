import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { fakeAgentProfile } from "../shared/fake-agent-profile.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let rules: typeof import("./persona-tool-rules.js");
let registry: typeof import("./tools/tool-registry.js");
let persona: typeof import("./persona-prompt.js");

before(async () => {
  dataDir = setupTestEnv();
  rules = await import("./persona-tool-rules.js");
  registry = await import("./tools/tool-registry.js");
  persona = await import("./persona-prompt.js");
});

after(async () => {
  await (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

const gop = (keys: string[]) => rules.toolPersonaSections(keys).join("\n\n");

describe("toolPersonaSections", () => {
  it("mọi key tool trong luật phải có thật trong registry", () => {
    const coThat = new Set(registry.TOOL_KEYS);
    const ma = rules.TOOL_KEYS_IN_RULES.filter((k) => !coThat.has(k));
    assert.deepEqual(
      ma,
      [],
      "key không còn trong registry = luật đó vĩnh viễn không bao giờ hiện, mà không ai biết",
    );
  });

  it("tắt create_image thì KHÔNG còn dòng nào dạy vẽ ảnh", () => {
    const bat = gop(["create_image", "web_search"]);
    const tat = gop(["web_search"]);
    assert.ok(bat.includes("create_image"), "bật thì phải có luật vẽ ảnh");
    assert.ok(!tat.includes("create_image"), "tắt rồi mà vẫn dạy cách viết prompt vẽ ảnh");
    assert.ok(!tat.includes("sua_anh_da_gui"));
  });

  // [2026-10-17 07:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-W3 — ghi sổ là việc của TOOL: có connected_apps_draft thì luật cấm nói "đã ghi" khi chưa có kết quả tool; tắt tool thì không còn luật
  it("bật connected_apps_draft thì có luật ghi sổ bằng tool (không bịa Gửi/Sửa/Huỷ, không nói đã ghi khi chưa có kết quả)", () => {
    const bat = gop(["connected_apps_draft", "web_search"]);
    assert.ok(bat.includes("connected_apps_draft"));
    assert.ok(bat.includes("TUYỆT ĐỐI không nói đã ghi"));
    assert.ok(bat.includes("Gửi / Sửa / Huỷ"));
    assert.ok(!gop(["web_search"]).includes("Gửi / Sửa / Huỷ"));
  });

  // [2026-10-19 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.123 W1 (B8, D123-10) — câu hỏi "bao nhiêu" về sổ đi qua twinsheet_* (website cộng số nguyên), không cộng tay; luật chỉ hiện khi sổ ghi (book_record) có
  // [2026-10-25 12:24 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-B1 — "ghi nhớ" ⇒ sổ ngày; "lưu vào kho tri thức / thư mục" ⇒ không phải sổ ngày, và luật không nêu tên tool của site
  it("notebook_remember có ranh giới với Kho tri thức và không nêu tên tool vault của site", () => {
    const r = gop(["notebook_remember"]);
    // [2026-11-13 10:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.148 S148-C15 — ghi nhớ = ghi chú .md trong Kho tri thức (không còn "sổ ngày")
    assert.match(r, /ghi chú \.md trong Kho tri thức/);
    assert.doesNotMatch(r, /sổ ngày/);
    assert.ok(!/vault[._]write/.test(r), "luật không được nêu tên tool site có thể vắng");
  });

  it("bật book_record thì có luật hỏi số về sổ qua twinsheet_aggregate / twinsheet_rows, không cộng tay; tắt thì không còn", () => {
    const bat = gop(["book_record", "web_search"]);
    assert.ok(bat.includes("twinsheet_aggregate") && bat.includes("twinsheet_rows"));
    assert.ok(bat.includes("KHÔNG tự cộng tay"));
    assert.ok(bat.includes("book_record"), "ghi thêm vẫn là book_record");
    assert.ok(!gop(["web_search"]).includes("twinsheet_aggregate"));
  });

  it("tắt tool tạo file thì không còn luật xuất file", () => {
    const tat = gop(["web_search"]);
    assert.ok(!tat.includes("create_word_document"));
    assert.ok(!tat.includes("create_excel_file"));
  });

  it("còn một trong hai tool tạo file thì luật vẫn hiện", () => {
    assert.ok(gop(["create_excel_file"]).includes("create_excel_file"));
  });

  it("không còn tool nào thì không có khối luật nào - kể cả kể tiến trình", () => {
    assert.deepEqual(rules.toolPersonaSections([]), []);
  });

  it("có tool nhưng không phải tool web: vẫn giữ luật chung, bỏ luật web", () => {
    const chiVeAnh = gop(["create_image"]);
    assert.ok(chiVeAnh.includes("kể tiến trình"), "luật chung về dùng tool phải còn");
    assert.ok(!chiVeAnh.includes("web_search"), "không có tool web thì đừng dạy web_search");
    assert.ok(chiVeAnh.includes("không bịa số liệu"), "luật chống bịa áp cho mọi tool");
  });

  it("bật create_markdown_file thì có luật ưu tiên .md khi chuyển định dạng file đã gửi, KHÔNG nêu tên tool Word/Excel", () => {
    const bat = gop(["create_markdown_file"]);
    assert.ok(bat.includes("ưu tiên tạo file .md"), "luật ưu tiên markdown phải hiện");
    // Luật này chỉ gate theo create_markdown_file - nêu thẳng tên
    // create_word_document/create_excel_file sẽ lộ ra ngay cả khi 2 tool đó
    // bị tắt (đúng lỗi "Vẽ ảnh AI" đã có với create_image).
    assert.ok(!bat.includes("create_word_document"));
    assert.ok(!bat.includes("create_excel_file"));
  });

  it("tắt create_markdown_file thì luật ưu tiên .md biến mất", () => {
    const tat = gop(["create_word_document", "create_excel_file"]);
    assert.ok(!tat.includes("ưu tiên tạo file .md"));
  });
});

describe("buildSystemPrompt ghép luật theo tool đang bật", () => {
  // Fixture thật thay vì `as never`: agent là một trong hai lớp lọc tool, thiếu
  // `disabledTools` thì nổ ở phép gộp trong listAvailableTools mà TypeScript
  // không hé răng vì đã bị ép kiểu.
  const agent = fakeAgentProfile({ id: "a", name: "test" });
  const msg = {
    threadId: "t1",
    senderName: "Hải",
    senderId: "u1",
    isGroup: false,
    text: "hi",
    images: [],
  } as never;

  it("tắt tool trên dashboard thì luật của tool đó biến mất khỏi prompt", () => {
    const day = persona.buildSystemPrompt(agent, msg, undefined, { disabledTools: [] });
    const tat = persona.buildSystemPrompt(agent, msg, undefined, {
      disabledTools: ["create_word_document", "create_excel_file", "web_search", "web_fetch"],
    });

    assert.ok(day.includes("create_word_document"), "bật hết thì prompt có luật xuất file");
    assert.ok(day.includes("web_search"), "bật hết thì prompt có luật tra web");
    assert.ok(!tat.includes("create_word_document"), "đây chính là phần chữ từng đi kèm mọi lượt");
    assert.ok(!tat.includes("web_search"));
    assert.ok(!tat.includes("Tạo file Word"), "mục Khả năng cũng phải bỏ tool đó");
    assert.ok(tat.length < day.length);
  });

  it("tool chưa cấu hình hạ tầng cũng không được dạy luật", () => {
    // create_image có available() = isImageGenConfigured(), test env chưa cấu
    // hình endpoint vẽ -> model KHÔNG nhận được tool, prompt cũng đừng dạy nó
    const day = persona.buildSystemPrompt(agent, msg, undefined, { disabledTools: [] });
    assert.ok(!day.includes("create_image"));
    assert.ok(!day.includes("Vẽ ảnh AI"));
  });

  it("account không còn tool nào: prompt không dạy luật tool nào nữa", () => {
    const khongTool = persona.buildSystemPrompt(agent, msg, undefined, {
      disabledTools: registry.TOOL_KEYS,
    });
    assert.ok(khongTool.includes("KHÔNG có công cụ nào được bật"));
    assert.ok(!khongTool.includes("kể tiến trình"));
    assert.ok(!khongTool.includes("web_search"));
    // Luật an toàn thì KHÔNG phụ thuộc tool - còn nguyên
    assert.ok(khongTool.includes("chuyển tiền"));
    assert.ok(khongTool.includes("noi_dung_ngoai"));
  });
});

// [2026-10-05 04:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-2.6 / BC-W2.2 — luật ba bước D91-27 chỉ ở lượt có mode automation (T91-22)
describe("luật ba bước D91-27 (mode automation)", () => {
  const agent = fakeAgentProfile({ id: "a", name: "test" });
  const msg = { threadId: "t1", senderName: "Chủ", senderId: "u1", isGroup: false, text: "hi", images: [] } as never;
  const ax = (role: "owner" | "staff" | "customer", modes: string[]) => ({ role, modes, capture: { files: false, remember: false } }) as never;
  const p = (a: unknown) => persona.buildSystemPrompt(agent, msg, undefined, { disabledTools: [] }, false, undefined, a as never);

  it("nội dung: builtin trước; kịch bản ⇒ nói «tên» (slug, #id) rồi mới chạy; list_scenarios một lần mỗi lượt, không đoán slug; không có cả hai ⇒ nói thẳng", () => {
    const r = rules.AUTOMATION_THREE_STEP_RULE;
    assert.match(r, /Bước 1[\s\S]*Bước 2[\s\S]*Bước 3/);
    assert.match(r, /làm luôn bằng công cụ đó, KHÔNG dùng kịch bản/);
    assert.ok(r.includes('"mình làm theo kế hoạch đã chuẩn bị «tên» (slug, #id)"'));
    assert.ok(r.indexOf("automation_list_scenarios") < r.indexOf("automation_run_scenario"), "xem danh mục trước khi chạy");
    assert.match(r, /tối đa MỘT lần mỗi lượt/);
    assert.match(r, /không đoán slug/);
    assert.match(r, /nói thẳng là hiện chưa có công cụ cũng chưa có kịch bản mở rộng/);
    assert.match(r, /Không bịa ra cách thứ ba/);
  });

  // [2026-10-05 05:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-B2-4 — việc có giờ: nhắc ⇒ schedule_task; ra ngoài ⇒ run_at (không lẫn hai đường)
  it("việc có giờ: nhắc trong chat ⇒ schedule_task; việc ra ngoài vào giờ hẹn ⇒ kịch bản/tool có run_at, không dùng schedule_task", () => {
    const r = rules.AUTOMATION_THREE_STEP_RULE;
    assert.match(r, /NHẮC trong chat[^\n]*schedule_task/);
    assert.match(r, /RA NGOÀI[^\n]*run_at/);
    assert.match(r, /không dùng schedule_task để tự đi làm việc ra ngoài/);
  });

  it("toolPersonaSections: có khoá mode ⇒ có luật; không có ⇒ không; khoá mode một mình KHÔNG bật các luật chung của tool", () => {
    assert.ok(gop(["web_search", rules.AUTOMATION_MODE_RULE_KEY]).includes(rules.AUTOMATION_THREE_STEP_RULE));
    assert.ok(!gop(["web_search"]).includes("automation_run_scenario"));
    assert.deepEqual(rules.toolPersonaSections([rules.AUTOMATION_MODE_RULE_KEY]), [rules.AUTOMATION_THREE_STEP_RULE]);
  });

  it("buildSystemPrompt: chủ / nhân sự có mode automation ⇒ có luật; chủ không có mode đó / khách (kể cả lỡ có mode) / không axis ⇒ không", () => {
    assert.ok(p(ax("owner", ["automation"])).includes(rules.AUTOMATION_THREE_STEP_RULE));
    assert.ok(p(ax("staff", ["sales", "automation"])).includes(rules.AUTOMATION_THREE_STEP_RULE));
    assert.ok(!p(ax("owner", ["sales", "notebook"])).includes("automation_list_scenarios"));
    assert.ok(!p(ax("customer", ["automation"])).includes("automation_list_scenarios"));
    assert.ok(!p(undefined).includes("automation_list_scenarios"));
  });
});

// [2026-10-06 09:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-5/BC-6 — danh mục kịch bản ≤ 20 dòng theo vai + luật xác nhận theo effects
describe("PHASE-0.92 S92-BC-5/BC-6 · kịch bản trong persona", () => {
  const agent = fakeAgentProfile({ id: "a", name: "test" });
  const msg = { threadId: "t1", senderName: "Chủ", senderId: "u1", isGroup: false, text: "hi", images: [] } as never;
  const ax = (role: "owner" | "staff" | "customer", modes: string[]) => ({ role, modes, capture: { files: false, remember: false } }) as never;
  const item = (slug: string, roles: string[], effects: string[] = ["read"]) =>
    ({ slug, name: `Tên ${slug}`, one_line: `Một câu ${slug}.`, keywords: [], inputs: [], roles, audience: "owner_agent", effects, reply: "verbatim", eta_seconds: 30 }) as never;
  const p = (a: unknown, compose?: unknown) => persona.buildSystemPrompt(agent, msg, undefined, { disabledTools: [] }, false, compose as never, a as never);

  it("gói không rỗng ⇒ dòng \"tên — một câu (`slug`)\", chỉ kịch bản của vai lượt này", () => {
    const items = [item("chi_chu", ["owner"]), item("ca_hai", ["owner", "staff"])];
    const owner = p(ax("owner", ["automation"]), { automationScenarios: items });
    assert.ok(owner.includes("- Tên chi_chu — Một câu chi_chu. (`chi_chu`)"));
    assert.ok(owner.includes("(`ca_hai`)"));
    const staff = p(ax("staff", ["automation"]), { automationScenarios: items });
    assert.ok(!staff.includes("`chi_chu`"));
    assert.ok(staff.includes("(`ca_hai`)"));
  });

  it("≤ 20 dòng, phần còn lại ⇒ nhắc automation_list_scenarios", () => {
    const items = Array.from({ length: 25 }, (_, i) => item(`s${i}`, ["owner"]));
    const sec = persona.bizcityScenarioPersonaSection(items, "owner");
    assert.equal(sec.split("\n").filter((l) => l.startsWith("- ")).length, 20);
    assert.match(sec, /Còn 5 kịch bản nữa - gọi automation_list_scenarios/);
  });

  it("gói rỗng / không có mode automation / khách / không axis ⇒ không có mục kịch bản", () => {
    const items = [item("x", ["owner", "customer"])];
    assert.ok(!p(ax("owner", ["automation"]), { automationScenarios: [] }).includes("Kịch bản đã chuẩn bị"));
    assert.ok(!p(ax("owner", ["sales"]), { automationScenarios: items }).includes("Kịch bản đã chuẩn bị"));
    assert.ok(!p(ax("customer", ["automation"]), { automationScenarios: items }).includes("Kịch bản đã chuẩn bị"));
    assert.ok(!p(undefined, { automationScenarios: items }).includes("Kịch bản đã chuẩn bị"));
  });

  it("gợi ý của lượt (scenarioHint) nằm CUỐI prompt", () => {
    const out = p(ax("owner", ["automation"]), { scenarioHint: "Gợi ý kịch bản XYZ" });
    assert.ok(out.endsWith("Gợi ý kịch bản XYZ"));
  });

  it("S92-BC-6: kịch bản publish_shop/order/booking/message_other được đánh dấu đọc lại; read/generate/crm_note thì không", () => {
    const sec = persona.bizcityScenarioPersonaSection(
      [item("dang", ["owner"], ["generate", "publish_shop"]), item("don", ["owner"], ["order"]), item("tra", ["owner"], ["read", "generate", "crm_note"])],
      "owner",
    );
    assert.match(sec, /`dang`\)\s*\[đọc lại \+ hỏi xác nhận\]/);
    assert.match(sec, /`don`\)\s*\[đọc lại \+ hỏi xác nhận\]/);
    assert.ok(!/`tra`\)\s*\[đọc lại/.test(sec));
  });

  // [2026-10-08 02:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-3 — kịch bản chưa cấu hình được đánh dấu ngay ở danh mục persona
  it("G-3: kịch bản not_configured hiện [CHƯA DÙNG ĐƯỢC: lý do — nói thật, không gọi], không gắn nhãn xác nhận", () => {
    const nc = { ...(item("web_post", ["owner"], ["publish_shop"]) as object), status: "not_configured", missing: [{ key: "wp_category", label: "Chưa chọn chuyên mục web.", who_fixes: "owner" }] };
    const sec = persona.bizcityScenarioPersonaSection([nc as never, item("ok", ["owner"], ["read"])], "owner");
    assert.match(sec, /`web_post`\) \[CHƯA DÙNG ĐƯỢC: Chưa chọn chuyên mục web\. — nói thật, không gọi\]/);
    assert.ok(!/`web_post`\)\s*\[đọc lại/.test(sec));
    assert.match(sec, /`ok`\)$/m);
  });

  // [2026-10-09 05:50 PM Johnny Chu - Chu Hoàng Anh] R-AF-13 — minh bạch từng bước (luật tối thượng khi cell và Automation phối hợp)
  it("R-AF-13: luật minh bạch T1/T3/T4 nằm trong khối ba bước", () => {
    const r = rules.AUTOMATION_TRACE_RULE;
    assert.match(r, /Đơn giao website/);
    assert.match(r, /từng nguyên liệu/);
    assert.match(r, /Nguyên liệu đã đủ/);
    assert.match(r, /received_text/);
    assert.ok(rules.AUTOMATION_THREE_STEP_RULE.includes(r));
    assert.ok(p(ax("owner", ["automation"])).includes(r));
  });

  it("S92-BC-6: luật theo effects nằm trong khối ba bước (cùng cổng mode automation)", () => {
    const r = rules.AUTOMATION_EFFECTS_CONFIRM_RULE;
    for (const e of ["publish_shop", "order", "booking", "message_other"]) assert.ok(r.includes(e), e);
    assert.match(r, /LUÔN đọc lại/);
    assert.match(r, /CHỈ gọi lại automation_run_scenario kèm confirm_token khi họ đồng ý rõ ràng/);
    assert.match(r, /read \/ generate \/ crm_note thì không cần đọc lại chi tiết thêm/);
    assert.match(r, /xác nhận của website vẫn giữ nguyên/);
    assert.ok(rules.AUTOMATION_THREE_STEP_RULE.includes(r));
    assert.ok(p(ax("owner", ["automation"])).includes(r));
    assert.ok(!p(ax("owner", ["sales"])).includes(r));
  });
});

// [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-LC2 — T111-LC-8: xưng hô chỉ từ lời khách, không đoán từ tên
describe("luật xưng hô (S111-LC2)", () => {
  it("có save_memory ⇒ có luật xưng hô: khách tự nói mới tính, không đoán giới tính; không có save_memory ⇒ không có", () => {
    const co = rules.toolPersonaSections(["save_memory"]).join("\n");
    assert.match(co, /Cách xưng hô/);
    assert.match(co, /không đoán giới tính từ tên/);
    assert.doesNotMatch(rules.toolPersonaSections(["get_datetime"]).join("\n"), /Cách xưng hô/);
  });
});
