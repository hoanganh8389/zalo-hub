import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { computeChecksums, diffChecksums, listFixtureFiles, readChecksumManifest, s85Dir } from "../../contracts/checksum.js";

/**
 * PHASE-0.85 packet Z0 - the fixtures of 01-CONTRACTS C85-1…C85-7 carry every field the contract
 * names, and the site-facing ones (usage-*, alerts, crm-*) never leak a provider secret, a raw
 * provider key, a loopback address or the internal `provider_cost`/`commission` fields (D85-5:
 * only `cost_usd` ever leaves the Hub towards a site).
 */

type Json = Record<string, unknown>;

function load(name: string): Json {
  return JSON.parse(fs.readFileSync(path.join(s85Dir(), `${name}.json`), "utf8")) as Json;
}

function at(obj: unknown, dotted: string): unknown {
  return dotted.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Json)[k] : undefined), obj);
}

function hasAll(obj: unknown, keys: string[], where: string): void {
  for (const k of keys) assert.ok(at(obj, k) !== undefined, `${where}: thiếu "${k}"`);
}

const SITE_FACING = [
  "usage-summary", "usage-by-tool", "usage-by-account", "usage-by-day", "usage-by-request", "usage-budget",
  "brain-usage", "brain-uptime", "alerts", "crm-ai-usage.overview",
];

const EXPECTED = [
  "tenant-snapshot.v11", "tenant-snapshot.v11.no-image", "usage-batch.mixed", "usage-batch.tool-error",
  "unit-prices", "usage-summary", "usage-by-tool", "usage-by-account", "usage-by-day", "usage-by-request",
  "usage-budget", "brain-usage", "brain-uptime", "alerts", "crm-ai-usage.overview", "brain-overview.plan",
  // C85-8 (nội bộ cell: server ↔ dashboard, không qua Hub) - thêm 2026-10-02
  "platform-media.view", "platform-media.view.no-config",
];

const LEAK_PATTERNS = [/sk-/, /127\.0\.0\.1/, /\bprovider_cost\b/, /\bcommission\b/];

describe("s85 fixtures (Z0)", () => {
  it("đủ 18 file của C85-1…C85-8, mỗi file có contract/name/notes, checksum khớp", () => {
    const files = listFixtureFiles(s85Dir()).map((f) => f.replace(/\.json$/, ""));
    assert.deepEqual([...files].sort(), [...EXPECTED].sort());
    for (const f of files) {
      const j = load(f);
      assert.equal(j.name, f, `${f}: name`);
      assert.match(
        String(j.contract),
        /^(bizcity-provider-plane\/1\.1|bizcity-usage-read\/1\.0|zalo-hub-bridge\/1\.2|bizcity-alerts\/1\.0|bizcity-crm-ai-usage\/1\.0|bizcity-platform-media-view\/1\.0)$/,
        `${f}: contract`,
      );
      assert.ok(String(j.notes ?? "").length > 40, `${f}: notes`);
    }
    assert.deepEqual(diffChecksums(computeChecksums(s85Dir()), readChecksumManifest(s85Dir())), [], "s85 lệch CHECKSUMS.json - chạy corepack pnpm contracts:checksum");
  });

  it("C85-1 snapshot 1.1: capabilities + currency + tz, biến thể no-image chặn create_image", () => {
    const v11 = load("tenant-snapshot.v11");
    hasAll(at(v11, "request.body"), [
      "contract", "key_id", "allowed", "tier", "plan", "budget.state", "budget.remaining_usd", "budget.period", "budget.resets_at",
      "currency.code", "currency.display", "currency.rate", "capabilities.llm.allowed", "capabilities.create_image.allowed",
      "capabilities.create_image.per_day", "capabilities.create_image.per_thread_day", "capabilities.search_free.allowed",
      "updated_at", "expires_at",
    ], "v11.body");
    assert.equal(at(v11, "request.body.capabilities.create_image.allowed"), true);

    const noImage = load("tenant-snapshot.v11.no-image");
    assert.equal(at(noImage, "request.body.capabilities.create_image.allowed"), false);
    assert.equal(at(noImage, "request.body.capabilities.create_image.reason"), "plan_excludes_tool");
    assert.equal(at(noImage, "request.body.key_id"), at(v11, "request.body.key_id"), "cùng key giả 123 như 01-CONTRACTS");
  });

  it("C85-2 usage batch trộn llm_usage + tool_usage, không có thread_id/nội dung", () => {
    const mixed = load("usage-batch.mixed");
    const events = at(mixed, "request.body.events") as Json[];
    assert.ok(events.length >= 2);
    const llm = events.find((e) => e.type === undefined);
    assert.ok(llm, "phải có ít nhất 1 event llm_usage (type vắng mặt)");
    const tool = events.find((e) => e.type === "tool_usage");
    assert.ok(tool, "phải có ít nhất 1 event tool_usage");
    hasAll(tool, ["request_id", "key_id", "account_id", "service", "purpose", "tool", "provider", "unit", "units", "provider_cost_usd", "is_error", "ts"], "tool_usage");
    assert.match(String(tool!.request_id), /^zh-\d+-\d+-/);
    for (const e of events) assert.ok(!("thread_id" in e), "event không được có thread_id");

    const err = load("usage-batch.tool-error");
    const errEvents = at(err, "request.body.events") as Json[];
    const failed = errEvents.find((e) => e.is_error === true);
    assert.ok(failed);
    assert.equal(failed!.units, 0, "lỗi ⇒ units=0");
    const rejected = at(err, "response.body.rejected") as Json[];
    assert.equal(rejected[0]!.reason, "unknown_tool");
  });

  it("C85-3 bảng giá theo đơn vị: mỗi dòng có provider cụ thể hoặc '*'", () => {
    const rows = at(load("unit-prices"), "rows") as Json[];
    assert.ok(rows.length >= 3);
    for (const r of rows) hasAll(r, ["service", "tool", "unit", "provider", "usd_per_unit", "effective_from"], "unit-price row");
  });

  it("C85-4 summary/by-tool/by-account/by-day/by-request/budget", () => {
    hasAll(at(load("usage-summary"), "response.body"), [
      "contract", "key_id", "tz", "period.from", "period.to",
      "today.requests", "today.agent_turns", "today.errors", "today.tokens_total", "today.cost_usd", "today.by_unit",
      "period_total.requests", "period_total.tokens_total", "period_total.cost_usd",
      "daily_avg.days", "daily_avg.requests", "daily_avg.tokens_total", "daily_avg.cost_usd",
      "fresh_at", "pending_from_cell",
    ], "summary");
    hasAll((at(load("usage-by-tool"), "response.body.tools") as Json[])[0], ["tool", "unit", "requests", "errors", "units", "cost_usd", "error_rate"], "by-tool row");
    hasAll((at(load("usage-by-account"), "response.body.accounts") as Json[])[0], ["account_ref", "requests", "tokens_total", "cost_usd", "top_tool.tool"], "by-account row");
    hasAll((at(load("usage-by-day"), "response.body.days") as Json[])[0], ["day", "requests", "errors", "tokens_total", "cost_usd", "by_tool"], "by-day row");
    hasAll((at(load("usage-by-request"), "response.body.items") as Json[])[0], ["request_id", "tool", "unit", "units", "cost_usd", "is_error"], "by-request row");
    const budget = at(load("usage-budget"), "response.body") as Json;
    hasAll(budget, ["contract", "plan", "tier", "budget.state", "budget.remaining_usd", "budget.cap_usd", "capabilities", "currency.rate", "snapshot.pushed_at"], "budget");
    assert.equal((at(budget, "snapshot.cells") as Json[])[0]!.cell, "cell-1", "nhãn, không phải cell_id/URL thật (R-B2B2C §1.1)");
  });

  it("C85-5 brain/usage group=turn + brain/uptime, cấm chéo tenant, không lộ nội dung tin", () => {
    const usage = load("brain-usage");
    const items = at(usage, "response.body.items") as Json[];
    hasAll(items[0], ["turn_id", "account_id", "thread_id", "started_at", "duration_ms", "reply_kind", "llm.model", "llm.request_ids", "tools"], "turn item");
    hasAll(items[0]!.tools as unknown as Json, [], "tools array present");
    assert.equal(at(usage, "errors.cross_tenant.status"), 403);

    const uptime = load("brain-uptime");
    const acc = (at(uptime, "response.body.accounts") as Json[])[0]!;
    hasAll(acc, ["account_id", "now.state", "now.since", "window.uptime_pct", "window.disconnects", "window.longest_down_s", "days", "threads_active_today", "session.listener"], "uptime account");
    assert.ok(acc.window && typeof (acc.window as Json).uptime_pct === "number");
  });

  it("C85-6 alerts: 2 nguồn hub/cell cùng khuôn, id ổn định, không tên nhà cung cấp/URL", () => {
    const fixture = load("alerts");
    const hubAlerts = at(fixture, "hub_response.body.alerts") as Json[];
    const cellAlerts = at(fixture, "cell_response.body.alerts") as Json[];
    assert.ok(hubAlerts.length >= 1 && cellAlerts.length >= 1);
    for (const a of [...hubAlerts, ...cellAlerts]) {
      hasAll(a, ["id", "source", "code", "severity", "scope", "message", "hint", "help_code", "since", "resolved_at", "action.label", "action.href"], `alert ${String(a.id)}`);
      assert.ok(["hub", "cell"].includes(String(a.source)));
      assert.ok(["info", "warning", "critical"].includes(String(a.severity)));
    }
    const ids = [...hubAlerts, ...cellAlerts].map((a) => a.id);
    assert.equal(new Set(ids).size, ids.length, "id phải duy nhất trên cả 2 nguồn");
  });

  it("C85-7 CRM overview: kpi + series_30d + sources, không tự cộng tiền (chỉ display quy đổi)", () => {
    const overview = at(load("crm-ai-usage.overview"), "response.body") as Json;
    hasAll(overview, [
      "contract", "range", "tz",
      "kpi.cost_today.usd", "kpi.cost_today.display", "kpi.cost_month.usd", "kpi.budget.state", "kpi.budget.remaining_pct",
      "kpi.agent_turns_today", "kpi.tokens_today", "kpi.daily_avg_cost.usd", "kpi.uptime_today_pct",
      "kpi.sessions.numbers_connected", "kpi.sessions.numbers_total", "kpi.sessions.conversations_active_today",
      "series_30d", "alerts_open", "fresh_at", "pending_from_cell", "sources.hub", "sources.cell",
    ], "overview");
    assert.ok(Array.isArray(overview.series_30d) && (overview.series_30d as unknown[]).length >= 1);
    for (const s of ["hub", "cell"]) assert.ok(["ok", "stale", "error"].includes(String(at(overview, `sources.${s}`))));
  });

  it("C85-8 platform-media view: 5 mục cố định, configured boolean, biến thể no-config toàn false/rỗng", () => {
    const view = at(load("platform-media.view"), "response.body") as Json;
    for (const section of ["tts", "stt", "music", "video", "apify"]) {
      assert.ok(at(view, `${section}.configured`) === true, `${section}.configured phải true ở bản đã cấu hình`);
    }
    hasAll(view, [
      "tts.provider", "tts.baseUrl", "tts.model", "tts.voice", "tts.format", "tts.apiKeyMasked", "tts.hasApiKey",
      "stt.baseUrl", "stt.model", "stt.apiKeyMasked", "stt.hasApiKey",
      "music.provider", "music.model", "music.apiKeyMasked", "music.hasApiKey",
      "video.model", "video.apiKeyMasked", "video.hasApiKey",
      "apify.tokenMasked", "apify.hasToken", "apify.actorFacebook", "apify.actorTiktok", "apify.actorYoutube", "apify.actorShopee",
    ], "platform-media.view");

    const noConfig = at(load("platform-media.view.no-config"), "response.body") as Json;
    for (const section of ["tts", "stt", "music", "video", "apify"]) {
      assert.equal(at(noConfig, `${section}.configured`), false, `${section}.configured phải false khi chưa cấu hình`);
    }
    assert.equal(at(noConfig, "tts.hasApiKey"), false);
    assert.equal(at(noConfig, "apify.hasToken"), false);
    assert.equal(at(noConfig, "tts.apiKeyMasked"), "chưa cấu hình", "maskSecret() rỗng ⇒ \"chưa cấu hình\", không phải chuỗi rỗng hay null");
  });

  it("không rò khoá/host nội bộ/giá gốc trên các fixture phía site", () => {
    for (const name of SITE_FACING) {
      const raw = fs.readFileSync(path.join(s85Dir(), `${name}.json`), "utf8");
      for (const pattern of LEAK_PATTERNS) {
        assert.ok(!pattern.test(raw), `${name}.json chứa chuỗi bị cấm ${pattern} (D85-5 / R-B2B2C: chỉ cost_usd ra khỏi Hub)`);
      }
    }
  });
});
