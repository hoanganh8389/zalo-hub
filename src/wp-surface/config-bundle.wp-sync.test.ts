import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { bootWpTest, createTenantAccount, expectJson, hdr, type WpTestContext } from "./wp-test-harness.js";
import type { WpEnv } from "./middleware.js";

/**
 * Chiều nhận của 4a-8 (Lane C `BizCity_Zalo_Hub_Config_Sync`): áp dụng một bundle có ĐÚNG hình dạng mà phía WP sinh ra
 * (mã PHP: `plugins/bizcity-zalo-personal/includes/shared/class-zalo-hub-config-sync.php`, test `ZaloHubConfigSyncTest`).
 * Hai điều phải giữ:
 *   1. không khoá nào của WP rơi vào `ignored[]` trừ những khoá cell CHỦ Ý không hỗ trợ (đã liệt kê, có lý do);
 *   2. GIỜ TRỰC bị ĐẢO: WP gửi phần bù của giờ nhân viên trực ⇒ bot chỉ im khi có người trực.
 */

let ctx: WpTestContext;
let app: Hono<WpEnv>;
let acc: string;
let accSilent: string;

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  acc = await createTenantAccount(app, 333, "Bot bán hàng", "acc-wp-sync-1");
  accSilent = await createTenantAccount(app, 333, "Chưa gắn Guru", "acc-wp-sync-2");
});
after(async () => {
  await ctx.close();
});

const put = (body: unknown) => app.request("/wp/config", { method: "PUT", headers: hdr(333), body: JSON.stringify(body) });

type Apply = { ok: boolean; version_applied: number; ignored: string[]; warnings: string[]; applied: { agents: string[]; accounts: string[] } };

/** Bundle như WP dựng: staff trực T2 08:00-17:00 ⇒ bot làm việc phần bù; Chủ nhật không ai trực ⇒ bot cả ngày. */
const wpBundle = () => ({
  contract: "zalo-hub-bridge/1.0",
  version: 1,
  generated_at: new Date().toISOString(), // key_id do Hub điền từ API key đã xác thực; ở test cell thì header tenant
  key_id: 333,
  accounts: [
    {
      account_id: acc,
      label: "Bot bán hàng",
      agent_ref: "guru:17",
      policy: {
        allowlist_mode: "list",
        allowlist_uids: ["8123", "9"],
        reply_in_group: true,
        passive_listen_in_group: true,
        require_mention_in_group: true,
        owner_uid: "9",
        typing_indicator: true,
        read_receipts: false,
        auto_react: true,
        react_icon: "heart",
      },
      mode: "hybrid",
      office_hours: {
        enabled: true,
        timezone: "Asia/Ho_Chi_Minh",
        pause_on_manual_reply: true,
        days: {
          sun: [["00:00", "24:00"]],
          mon: [["00:00", "08:00"], ["17:00", "24:00"]],
          tue: [["00:00", "24:00"]],
          wed: [["00:00", "24:00"]],
          thu: [["00:00", "24:00"]],
          fri: [["00:00", "24:00"]],
          sat: [["00:00", "24:00"]],
        },
      },
    },
    { account_id: accSilent, label: "Chưa gắn Guru", mode: "manual" },
  ],
  agents: [
    {
      ref: "guru:17",
      name: "Tư vấn viên",
      system_prompt: "Bạn là tư vấn viên của shop.",
      faq: [{ q: "Ship toàn quốc không?", a: "Có, 1-3 ngày." }],
      tools_disabled: ["web_search", "create_word_document", "create_excel_file", "create_csv_file", "create_markdown_file"],
    },
  ],
});

describe("bundle do WP dựng ⇒ cell áp dụng", () => {
  it("áp dụng sạch: chỉ ignored những khoá cell chủ ý không hỗ trợ; không cảnh báo; không model", async () => {
    const r = await expectJson<Apply>(await put(wpBundle()), 200);
    assert.equal(r.ok, true);
    assert.equal(r.version_applied, 1);
    assert.deepEqual(r.applied.agents, ["guru:17"]);
    assert.deepEqual(r.applied.accounts, [acc, accSilent]);
    // `policy.read_receipts` là khoá cell chưa hỗ trợ (đã ghi trong fixture config_bundle); không khoá nào khác của WP được phép rơi ra đây
    assert.deepEqual(r.ignored, [`accounts.${acc}.policy.read_receipts`], `ignored: ${r.ignored.join(", ")}`);
    // PHASE-0.81 A5.2: bundle WP (bản chưa có C0.1) còn gửi mode "hybrid" ⇒ cell lưu manual và báo đúng một cảnh báo này
    assert.deepEqual(r.warnings, ["hybrid_mapped_manual"], `warnings: ${r.warnings.join(" | ")}`);
  });

  it("agent: persona + FAQ, KHÔNG model (Hub chọn mặc định theo gói), tools_disabled đúng, không tools_enabled", async () => {
    const agents = await import("../config/agent-store.js");
    const a = await agents.getAgent("t333:guru:17");
    assert.equal(a?.name, "Tư vấn viên");
    assert.match(String(a?.persona), /Bạn là tư vấn viên của shop\./);
    assert.match(String(a?.persona), /Ship toàn quốc không\?/, "FAQ được ghép vào persona");
    assert.equal(a?.modelName, null, "không model ⇒ cell gửi model rỗng tới Branch 21");
    assert.equal(a?.modelApiKey ?? null, null);
    assert.deepEqual([...(a?.disabledTools ?? [])].sort(), ["create_csv_file", "create_excel_file", "create_markdown_file", "create_word_document", "web_search"]);
  });

  it("account: policy/mode/allowlist đúng; số không có Guru ⇒ manual (bot im, tin vẫn về CRM)", async () => {
    const store = await import("../config/account-store.js");
    const a = (await store.getAccount(acc))!;
    assert.equal(a.agentId, "t333:guru:17");
    assert.equal(a.mode, "manual", "PHASE-0.81 D-S81-3: hybrid lưu thành manual trên cell (A5.2)");
    assert.equal(a.ownerUserId, "9", "chủ số = policy.owner_uid (uid Zalo)");
    assert.deepEqual(a.allowlist, { mode: "list", userIds: ["8123", "9"] });
    assert.equal(a.respondToGroups, true);
    assert.equal(a.groupRequireMention, true);
    assert.equal(a.typingIndicatorEnabled, true);
    assert.equal(a.autoReactEnabled, true);
    assert.equal(a.autoReactIcon, "heart");
    assert.equal(a.pauseOnManualReply, true);
    const silent = (await store.getAccount(accSilent))!;
    assert.equal(silent.mode, "manual");
    assert.ok(!silent.ownerUserId, "không có policy.owner_uid ⇒ chủ số RỖNG (fail-closed), không phải id WP nào đó");
  });

  it("GIỜ TRỰC ĐẢO: có nhân viên trực (T2 08:00–17:00) ⇒ bot im; ngoài giờ trực và Chủ nhật ⇒ bot làm việc", async () => {
    const store = await import("../config/account-store.js");
    const { isWithinOfficeHours } = await import("../tenant/office-hours.js");
    const oh = (await store.getAccount(acc))!.officeHours;
    const vn = (iso: string) => new Date(iso);
    // 2026-09-28 là thứ Hai. Giờ VN = UTC+7.
    assert.equal(isWithinOfficeHours(oh, vn("2026-09-28T05:00:00Z"), "Asia/Ho_Chi_Minh"), false, "T2 12:00 VN: nhân viên đang trực ⇒ bot IM");
    assert.equal(isWithinOfficeHours(oh, vn("2026-09-28T01:30:00Z"), "Asia/Ho_Chi_Minh"), false, "T2 08:30 VN: đang trực ⇒ bot im");
    assert.equal(isWithinOfficeHours(oh, vn("2026-09-28T13:00:00Z"), "Asia/Ho_Chi_Minh"), true, "T2 20:00 VN: hết giờ trực ⇒ bot trả lời");
    assert.equal(isWithinOfficeHours(oh, vn("2026-09-28T00:30:00Z"), "Asia/Ho_Chi_Minh"), true, "T2 07:30 VN: chưa vào giờ trực ⇒ bot trả lời");
    assert.equal(isWithinOfficeHours(oh, vn("2026-09-27T05:00:00Z"), "Asia/Ho_Chi_Minh"), true, "Chủ nhật không ai trực ⇒ bot cả ngày");
  });

  it("gửi lại bundle y hệt version cũ ⇒ stale_version, không đổi gì (WP xử lý bằng re-base)", async () => {
    const r = await expectJson<Apply>(await put(wpBundle()), 200);
    assert.deepEqual(r.ignored, ["stale_version"]);
    assert.equal(r.version_applied, 1);
  });

  // [2026-09-26 Claude Opus 5.5] WP bổ sung tuning (tuning cấp site + history_limit theo số) và cờ tạm dừng khi TẮT giờ trực.
  it("tuning từ WP (chờ gộp tin, cửa sổ tạm dừng, history_limit theo số) và cờ tạm dừng khi tắt giờ trực ⇒ áp sạch", async () => {
    const b = wpBundle();
    b.version = 2;
    const withTuning = {
      ...b,
      tuning: { debounce_seconds: 5, pause_window_minutes: 45 },
      accounts: [
        { ...b.accounts[0], tuning: { history_limit: 40 }, office_hours: { pause_on_manual_reply: false } },
        b.accounts[1],
      ],
    };
    const r = await expectJson<Apply>(await put(withTuning), 200);
    assert.equal(r.version_applied, 2);
    assert.deepEqual(r.ignored, [`accounts.${acc}.policy.read_receipts`], `ignored: ${r.ignored.join(", ")}`);
    // PHASE-0.81 A5.2: bundle WP (bản chưa có C0.1) còn gửi mode "hybrid" ⇒ cell lưu manual và báo đúng một cảnh báo này
    assert.deepEqual(r.warnings, ["hybrid_mapped_manual"], `warnings: ${r.warnings.join(" | ")}`);
    const { getTuningForAccount } = await import("../config/runtime-tuning-settings.js");
    assert.equal(getTuningForAccount(acc, "HISTORY_CONTEXT_LIMIT"), 40);
    assert.equal(getTuningForAccount(acc, "MESSAGE_BATCH_DEBOUNCE_MS"), 5000);
    assert.equal(getTuningForAccount(acc, "MANUAL_REPLY_PAUSE_MINUTES"), 45);
    const store = await import("../config/account-store.js");
    const a = (await store.getAccount(acc))!;
    assert.equal(a.pauseOnManualReply, false, "Bot Studio không tạm dừng ⇒ cell cũng không");
    assert.ok(a.officeHours?.enabled, "office_hours chỉ có cờ tạm dừng ⇒ giữ nguyên khung giờ làm việc đã có, không xoá");
  });
});
