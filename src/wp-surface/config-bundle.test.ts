import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { bootWpTest, createTenantAccount, expectJson, hdr, json, type WpTestContext } from "./wp-test-harness.js";
import type { WpEnv } from "./middleware.js";

/**
 * `PUT /wp/config` (01 §5.5, 10 §5): bundle → agents/accounts/account_settings.
 * Ô lẻ sai ⇒ `ignored[]`/`warnings[]`, KHÔNG từ chối cả bundle; version chỉ tiến (T-7).
 */

let ctx: WpTestContext;
let app: Hono<WpEnv>;
let acc: string;
let acc2: string;

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  acc = await createTenantAccount(app, 111, "Số 1", "acc-cfg-1");
  acc2 = await createTenantAccount(app, 111, "Số 2", "acc-cfg-2");
  await createTenantAccount(app, 222, "Của 222", "acc-cfg-222");
});

after(async () => {
  await ctx.close();
});

const put = (body: unknown, keyId = 111) => app.request("/wp/config", { method: "PUT", headers: hdr(keyId), body: JSON.stringify(body) });
const bundle = (version: number, extra: Record<string, unknown> = {}, keyId = 111) => ({ contract: "zalo-hub-bridge/1.0", version, key_id: keyId, generated_at: new Date().toISOString(), ...extra });

type ApplyResponse = { ok: boolean; version_applied: number; ignored: string[]; warnings: string[]; applied: { agents: string[]; accounts: string[] } };

describe("PUT /wp/config · kiểm tra", () => {
  it("bundle sai schema ⇒ 400 invalid_bundle kèm hint đường dẫn lỗi", async () => {
    for (const body of [null, {}, { contract: "khac/1.0", version: 1, key_id: 111 }, { contract: "zalo-hub-bridge/1.0", version: 0, key_id: 111 }, { contract: "zalo-hub-bridge/1.0", version: 1, key_id: 111, accounts: [{ label: "thiếu id" }] }]) {
      const res = await put(body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal((await json(res)).code, "invalid_bundle");
    }
    const hint = (await json(await put({ contract: "zalo-hub-bridge/1.0", version: 1, key_id: 111, agents: [{ name: "x" }] }))).hint;
    assert.match(String(hint), /agents\.0\.ref/);
  });

  it("key_id trong bundle khác tenant của header ⇒ 400, không áp dụng", async () => {
    const res = await put(bundle(1, {}, 222));
    assert.equal(res.status, 400);
    const body = await json(res);
    assert.equal(body.code, "invalid_bundle");
    assert.match(String(body.message), /key_id/);
    const me = await json(await app.request("/wp/tenants/me", { headers: hdr(111) }));
    assert.equal(me.config_version, 0);
  });
});

describe("PUT /wp/config · áp dụng đầy đủ", () => {
  const full = () =>
    bundle(1, {
      agents: [
        {
          ref: "sales",
          name: " Guru bán hàng ",
          system_prompt: "Bạn là trợ lý bán hàng của VibeYeu.",
          faq: [
            { q: "Giờ mở cửa?", a: "8h-17h" },
            { q: "  ", a: "bỏ vì q rỗng" },
          ],
          model: "gpt-4o-mini",
          reasoning_effort: "low",
          tools_enabled: ["web", "datetime", "bogus_tool", "save_memory"],
          max_steps: 5,
          vision_mode: "auto",
          tts: { provider: "x" },
        },
        { ref: "support" },
      ],
      accounts: [
        {
          account_id: acc,
          label: " Hotline ",
          agent_ref: "sales",
          owner_user_id: 4455,
          policy: {
            allowlist_mode: "contacts_only",
            reply_in_group: false,
            passive_listen_in_group: false,
            require_mention_in_group: true,
            typing_indicator: false,
            read_receipts: true,
            auto_react: true,
            react_icon: "like",
            antispam_enabled: true,
            antispam_auto_kick: true,
          },
          office_hours: { enabled: true, days: { mon: [["08:00", "17:00"]], "6": [["09:00", "12:00"]] }, timezone: "Asia/Bangkok", pause_on_manual_reply: false, pause_window_minutes: 45 },
          mode: "hybrid",
          tuning: { debounce_seconds: 3, turn_timeout_seconds: 10, max_tool_steps: 9, bogus_key: 1, history_limit: "abc", reasoning_effort: "sieu-cao" },
        },
        { account_id: "acc-cfg-222", label: "không thuộc tenant" },
        { account_id: acc2, agent_ref: "khong-ton-tai", policy: { react_icon: "unicorn", allowlist_uids: [1, "2"] } },
      ],
      tuning: { daily_message_cap: 50 },
    });

  it("agents t<key>:<ref> tạo mới với persona chứa FAQ, model/tools/max_steps; accounts vá đúng; ignored/warnings đầy đủ", async () => {
    const body = await expectJson<ApplyResponse>(await put(full()), 200);
    assert.equal(body.ok, true);
    assert.equal(body.version_applied, 1);
    assert.deepEqual(body.applied.agents, ["sales", "support"]);
    assert.deepEqual(body.applied.accounts, [acc, acc2]);

    // ── ignored: khoá không hỗ trợ ──
    for (const k of [
      `accounts.${acc}.policy.allowlist_mode:contacts_only`,
      `accounts.${acc}.policy.read_receipts`,
      `accounts.${acc}.policy.antispam_enabled`,
      "agents.sales.tools_enabled.bogus_tool",
      "agents.sales.vision_mode",
      "agents.sales.tts",
      "tuning.bogus_key",
    ]) {
      assert.ok(body.ignored.includes(k), `ignored thiếu ${k}: ${body.ignored.join(", ")}`);
    }
    assert.deepEqual(body.ignored, [...body.ignored].sort());
    // ── warnings: giá trị sai ──
    assert.ok(body.warnings.some((w) => w.startsWith("tuning.turn_timeout_seconds: ngoài khoảng")), body.warnings.join("|"));
    assert.ok(body.warnings.some((w) => w === "tuning.history_limit: không phải số"));
    assert.ok(body.warnings.some((w) => w.startsWith("tuning.reasoning_effort: chỉ nhận")));
    assert.ok(body.warnings.some((w) => w.includes("acc-cfg-222: không thuộc tenant")));
    assert.ok(body.warnings.some((w) => w.includes(`accounts.${acc2}.agent_ref: agent "khong-ton-tai"`)));
    assert.ok(body.warnings.some((w) => w.includes(`accounts.${acc2}.policy.react_icon: "unicorn"`)));

    // ── agents ──
    const agents = await import("../config/agent-store.js");
    const sales = await agents.getAgent("t111:sales");
    assert.ok(sales);
    assert.equal(sales!.tenantId, 111);
    assert.equal(sales!.agentRef, "sales");
    assert.equal(sales!.name, "Guru bán hàng");
    assert.ok(sales!.persona.startsWith("Bạn là trợ lý bán hàng của VibeYeu."));
    assert.match(sales!.persona, /Câu hỏi thường gặp/);
    assert.match(sales!.persona, /Hỏi: Giờ mở cửa\?\n\s+Đáp: 8h-17h/);
    assert.ok(!sales!.persona.includes("bỏ vì q rỗng"));
    assert.deepEqual(sales!.faq, [{ q: "Giờ mở cửa?", a: "8h-17h" }]);
    assert.equal(sales!.modelName, "gpt-4o-mini");
    assert.equal(sales!.modelProvider, "openai-compatible");
    assert.equal(sales!.reasoningEffort, "low");
    assert.equal(sales!.maxSteps, 5);
    // tools_enabled = danh sách trắng ⇒ mọi tool khác bị tắt; alias web→web_search, datetime→get_datetime
    for (const k of ["web_search", "get_datetime", "save_memory"]) assert.ok(!sales!.disabledTools.includes(k), `${k} phải bật`);
    for (const k of ["web_fetch", "schedule_task", "create_word_document"]) assert.ok(sales!.disabledTools.includes(k), `${k} phải tắt`);
    const support = await agents.getAgent("t111:support");
    assert.equal(support?.name, "Guru support");
    assert.equal(support?.persona, "");
    assert.equal(support?.modelName, null);
    assert.equal(support?.modelProvider, null);
    assert.deepEqual(support?.disabledTools, []);

    // ── account 1 ──
    const store = await import("../config/account-store.js");
    const a = (await store.getAccount(acc))!;
    assert.equal(a.label, "Hotline");
    assert.equal(a.agentId, "t111:sales");
    assert.equal(a.ownerUserId, "4455");
    assert.deepEqual(a.allowlist, { mode: "all", userIds: [] }); // contacts_only ⇒ giữ nguyên
    assert.equal(a.respondToGroups, false);
    assert.equal(a.groupPassiveListen, false);
    assert.equal(a.groupRequireMention, true);
    assert.equal(a.typingIndicatorEnabled, false);
    assert.equal(a.autoReactEnabled, true);
    assert.equal(a.autoReactIcon, "like");
    assert.equal(a.autoKickFloodEnabled, true);
    assert.equal(a.mode, "manual", "PHASE-0.81 D-S81-3: hybrid lưu thành manual trên cell (A5.2)");
    assert.deepEqual(a.officeHours, { enabled: true, days: { mon: [["08:00", "17:00"]], "6": [["09:00", "12:00"]] }, timezone: "Asia/Bangkok" });
    assert.equal(a.pauseOnManualReply, false);
    // ── tuning theo account ──
    const { getTuningForAccount, getTuning } = await import("../config/runtime-tuning-settings.js");
    assert.equal(getTuningForAccount(acc, "MANUAL_REPLY_PAUSE_MINUTES"), 45);
    assert.equal(getTuningForAccount(acc, "MESSAGE_BATCH_DEBOUNCE_MS"), 3000);
    assert.equal(getTuningForAccount(acc, "LLM_MAX_STEPS"), 9);
    // R-AF-15 (owner 2026-10-09): bundle vẫn ghi giá trị theo account (hợp đồng không đổi) nhưng vòng lặp agent đọc `getCellTuning` - số bước chỉ theo trang Cấu hình của cell
    const { getCellTuning } = await import("../config/runtime-tuning-settings.js");
    assert.equal(getCellTuning("LLM_MAX_STEPS"), getTuning("LLM_MAX_STEPS"), "giá trị theo account không đè số bước của cell");
    assert.notEqual(getCellTuning("LLM_MAX_STEPS"), 9);
    assert.equal(getTuningForAccount(acc, "SCHEDULER_MAX_PROACTIVE_PER_DAY"), 50);
    assert.equal(getTuningForAccount(acc, "LLM_TURN_TIMEOUT_MS"), getTuning("LLM_TURN_TIMEOUT_MS"), "ngoài khoảng ⇒ giữ giá trị cell");
    assert.equal(getTuningForAccount(acc, "HISTORY_CONTEXT_LIMIT"), getTuning("HISTORY_CONTEXT_LIMIT"));
    // tuning cấp bundle áp cho mọi account của bundle
    assert.equal(getTuningForAccount(acc2, "SCHEDULER_MAX_PROACTIVE_PER_DAY"), 50);
    assert.equal(getTuningForAccount(acc2, "MESSAGE_BATCH_DEBOUNCE_MS"), getTuning("MESSAGE_BATCH_DEBOUNCE_MS"));
    // account của tenant khác không bị đụng
    assert.equal((await store.getAccount("acc-cfg-222"))?.label, "Của 222");

    // ── account 2: allowlist_uids không kèm mode ⇒ giữ mode, đổi danh sách ──
    const b = (await store.getAccount(acc2))!;
    assert.deepEqual(b.allowlist, { mode: "all", userIds: ["1", "2"] });
    assert.equal(b.agentId, "t111:default");
    assert.equal(b.autoReactIcon, (await store.getAccount("acc-cfg-222"))!.autoReactIcon, "icon sai ⇒ giữ mặc định");

    // ── version + audit ──
    const me = await json(await app.request("/wp/tenants/me", { headers: hdr(111) }));
    assert.equal(me.config_version, 1);
    const { listAudit } = await import("../tenant/audit-log.js");
    const au = (await listAudit(111)).find((e) => e.action === "config.apply");
    assert.ok(au);
    assert.deepEqual(JSON.parse(au!.detail), { version: 1, agents: 2, accounts: 2, ignored: body.ignored.length });
  });

  it("version cũ/bằng ⇒ ignored ['stale_version'], không đổi gì", async () => {
    const res = await put(bundle(1, { accounts: [{ account_id: acc, label: "KHÔNG ĐƯỢC ÁP" }] }));
    assert.equal(res.status, 200);
    const body = await json<ApplyResponse>(res);
    assert.deepEqual(body, { ok: true, version_applied: 1, ignored: ["stale_version"], warnings: [], applied: { agents: [], accounts: [] } });
    const store = await import("../config/account-store.js");
    assert.equal((await store.getAccount(acc))?.label, "Hotline");
  });

  it("version mới: cập nhật agent đã có, allowlist list, tuning null gỡ đè, cảnh báo trần vẽ ảnh", async () => {
    const res = await put(
      bundle(5, {
        agents: [{ ref: "sales", system_prompt: "Persona mới", tools_disabled: ["schedule", "la-lam"], model: null }],
        accounts: [
          {
            account_id: acc,
            agent_ref: "support",
            policy: { allowlist_mode: "list", allowlist_uids: [7, "8"], react_icon: "haha" },
            office_hours: { enabled: false },
            mode: "manual",
            tuning: { debounce_seconds: null, pause_window_minutes: 10 },
          },
        ],
        tuning: { turn_timeout_seconds: 120 },
      }),
    );
    const body = await json<ApplyResponse>(res);
    assert.equal(body.version_applied, 5);
    assert.ok(body.ignored.includes("agents.sales.tools_disabled.la-lam"));
    // phản hồi giữ nguyên hợp đồng (cảnh báo vẫn có); [2026-10-19 09:06 PM Johnny Chu - Chu Hoàng Anh] nhưng lượt đọc getCellTuning ⇒ giá trị client không thành trần thời gian lượt
    assert.ok(body.warnings.some((w) => w.includes("thấp hơn trần vẽ ảnh")), body.warnings.join("|"));
    const tuningMod = await import("../config/runtime-tuning-settings.js");
    assert.notEqual(tuningMod.getCellTuning("LLM_TURN_TIMEOUT_MS"), 120_000, "giá trị client đẩy xuống (120 giây) không thành trần thời gian lượt");

    const agents = await import("../config/agent-store.js");
    const sales = (await agents.getAgent("t111:sales"))!;
    assert.equal(sales.persona, "Persona mới");
    assert.deepEqual(sales.disabledTools, ["schedule_task"]); // tools_disabled không kèm tools_enabled ⇒ chỉ tắt cái nêu tên
    assert.equal(sales.modelName, null);
    assert.equal(sales.modelProvider, null);

    const store = await import("../config/account-store.js");
    const a = (await store.getAccount(acc))!;
    assert.equal(a.agentId, "t111:support");
    assert.deepEqual(a.allowlist, { mode: "list", userIds: ["7", "8"] });
    assert.equal(a.autoReactIcon, "haha");
    assert.equal(a.mode, "manual");
    // PHASE-0.81 A5.1 (S81-S2): TẮT giờ trực xoá hẳn giờ đang giữ (trước đây giữ days cũ ⇒ bot vẫn im "ngoài giờ")
    assert.equal(a.officeHours, null, "enabled=false ⇒ officeHours = null");
    const { getTuningForAccount, getTuning } = await import("../config/runtime-tuning-settings.js");
    assert.equal(getTuningForAccount(acc, "MESSAGE_BATCH_DEBOUNCE_MS"), getTuning("MESSAGE_BATCH_DEBOUNCE_MS"), "null ⇒ gỡ đè");
    assert.equal(getTuningForAccount(acc, "MANUAL_REPLY_PAUSE_MINUTES"), 10, "tuning.pause_window_minutes cũng vào MANUAL_REPLY_PAUSE_MINUTES");
    assert.equal(getTuningForAccount(acc, "LLM_TURN_TIMEOUT_MS"), 120_000);
  });

  it("bundle chỉ có tuning (không account) vẫn báo khoá lạ + tiến version", async () => {
    const body = await json<ApplyResponse>(await put(bundle(6, { tuning: { la: 1, debounce_seconds: 2 } })));
    assert.equal(body.version_applied, 6);
    assert.deepEqual(body.ignored, ["tuning.la"]);
  });

  it("agent cùng ref ở tenant khác là agent riêng (t222:sales), version theo từng tenant", async () => {
    const body = await json<ApplyResponse>(await put(bundle(1, { agents: [{ ref: "sales", system_prompt: "của 222" }] }, 222), 222));
    assert.equal(body.version_applied, 1);
    const agents = await import("../config/agent-store.js");
    assert.equal((await agents.getAgent("t222:sales"))?.persona, "của 222");
    assert.equal((await agents.getAgent("t111:sales"))?.persona, "Persona mới");
  });

  it("office_hours chỉ có days ⇒ enabled suy ra từ days; pause_on_manual_reply riêng lẻ", async () => {
    await put(bundle(7, { accounts: [{ account_id: acc2, office_hours: { days: { tue: [["07:00", "11:30"]] } } }] }));
    const store = await import("../config/account-store.js");
    let b = (await store.getAccount(acc2))!;
    assert.deepEqual(b.officeHours, { enabled: true, days: { tue: [["07:00", "11:30"]] }, timezone: undefined });
    await put(bundle(8, { accounts: [{ account_id: acc2, office_hours: { pause_on_manual_reply: false } }] }));
    b = (await store.getAccount(acc2))!;
    assert.equal(b.pauseOnManualReply, false);
    assert.equal(b.officeHours?.enabled, true, "không có days/enabled ⇒ không đụng officeHours");
  });
});

describe("applyConfigBundle trực tiếp", () => {
  it("key_id lệch ⇒ ok:false; tenant chưa touch ⇒ version 0 rồi áp dụng được", async () => {
    const { applyConfigBundle, configBundleSchema } = await import("./config-bundle.js");
    const parsed = configBundleSchema.parse(bundle(3, {}, 555));
    const lech = await applyConfigBundle(444, parsed);
    assert.equal(lech.ok, false);
    assert.equal(lech.version_applied, 0);
    // tenant 555 chưa có dòng `tenants` ⇒ advanceConfigVersion không có gì để cập nhật nhưng vẫn ok
    const ok = await applyConfigBundle(555, parsed);
    assert.equal(ok.ok, true);
    assert.equal(ok.version_applied, 3);
  });

  it("TENANT_UNAVAILABLE_TOOLS re-export từ tenant-tool-policy", async () => {
    const { TENANT_UNAVAILABLE_TOOLS } = await import("./config-bundle.js");
    assert.ok(TENANT_UNAVAILABLE_TOOLS.includes("web_search"));
    assert.ok(TENANT_UNAVAILABLE_TOOLS.includes("create_image"));
  });
});
