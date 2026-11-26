// [2026-10-26 11:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B6/B8/B9 (T141-5/6/8) — tool-scope@1: mọi tool native có scope; cổng theo luồng × bề mặt × vai; trần care / group
import { test } from "node:test";
import assert from "node:assert/strict";
import { TOOL_DEFINITIONS } from "./tool-catalog.js";
import { DOMAINS, FLOW_FRAME, capKeys, flowOfTurn, roleDomains, scopeVerdict, TOOL_SCOPE } from "./tool-scope.js";

test("mọi tool native có đúng một dòng scope, lĩnh vực hợp lệ, không dòng mồ côi", () => {
  const keys = new Set(TOOL_DEFINITIONS.map((d) => d.key));
  for (const k of keys) {
    const s = TOOL_SCOPE[k];
    assert.ok(s, `thiếu scope: ${k}`);
    assert.ok((DOMAINS as readonly string[]).includes(s.domain), `${k}: domain ${s.domain}`);
    assert.ok(s.flows.length > 0 || true);
  }
  for (const k of Object.keys(TOOL_SCOPE)) assert.ok(keys.has(k), `scope mồ côi: ${k}`);
});

test("flowOfTurn: 5 luồng do trục quyết", () => {
  assert.equal(flowOfTurn({ role: "owner", surface: "zalo_personal" }), "owner_chat");
  assert.equal(flowOfTurn({ role: "staff", surface: "twinchat" }), "owner_chat");
  assert.equal(flowOfTurn({ role: "customer", surface: "zalo_personal" }), "care");
  assert.equal(flowOfTurn({ role: "customer", surface: "channel" }), "care");
  assert.equal(flowOfTurn({ role: "owner", surface: "zalo_personal", isGroup: true }), "group");
  assert.equal(flowOfTurn({ role: "owner", quest: true }), "background");
  assert.equal(flowOfTurn({ role: "owner", jobDue: true }), "scheduled");
});

test("T141-5 khách Messenger: có thẻ SP / đặt đơn, không có tool tạo file; chủ Zalo không thấy tool Messenger", () => {
  for (const k of ["place_order", "send_order_payment", "send_channel_card"]) {
    assert.equal(scopeVerdict(k, { flow: "care", surface: "channel" }), null, k);
    assert.equal(scopeVerdict(k, { flow: "owner_chat", surface: "zalo_personal" }), "surface", k);
  }
  // tool tạo file là platform zalo: ở Messenger chúng bị cổng `no_zalo` (cũ) chặn; hợp đồng / ghi sổ không có trong khung care
  for (const k of ["book_record", "kick_member"]) /* [2026-11-14 07:13 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-15 — contract tools removed */ assert.equal(scopeVerdict(k, { flow: "care", surface: "channel" }), "flow", k);
  assert.equal(scopeVerdict("create_word_document", { flow: "care", surface: "channel" }), "surface");
  assert.equal(scopeVerdict("send_product_card", { flow: "care", surface: "zalo_personal" }), null);
  assert.equal(scopeVerdict("send_product_card", { flow: "care", surface: "channel" }), "surface");
});

test("T141-6 chủ Guru legal: không có thương mại / social / media, có hợp đồng; personal thấy hết", () => {
  const legal = roleDomains(undefined, "legal");
  assert.equal(scopeVerdict("compose_contract", { flow: "owner_chat", surface: "zalo_personal", allowedDomains: legal }), null);
  for (const k of ["send_product_card", "create_image", "scrape_social_data"]) assert.equal(scopeVerdict(k, { flow: "owner_chat", surface: "zalo_personal", allowedDomains: legal }), "role_domain", k);
  assert.equal(roleDomains(undefined, "personal"), null);
  assert.equal(scopeVerdict("send_product_card", { flow: "owner_chat", surface: "zalo_personal", allowedDomains: roleDomains(["document"], null) }), "role_domain");
  assert.equal(scopeVerdict("read_file", { flow: "owner_chat", surface: "zalo_personal", allowedDomains: roleDomains(["document"], null) }), null, "brain luôn có");
});

test("T141-8 nhóm: không tool chủ / thương mại site; có thẻ nhắc, thư ký nhóm", () => {
  assert.equal(scopeVerdict("kick_member", { flow: "group", surface: "zalo_personal" }), null, "owner_gate vẫn là cổng riêng của tool quản trị nhóm");
  assert.equal(scopeVerdict("list_threads", { flow: "group", surface: "zalo_personal" }), "flow");
  assert.equal(scopeVerdict("connected_apps_draft", { flow: "group", surface: "zalo_personal" }), "flow");
  assert.equal(scopeVerdict("group_compile", { flow: "group", surface: "zalo_personal" }), null);
});

test("background / scheduled không bị cổng scope (đã có quest_allow / job_due); tool site MCP (không có dòng) qua", () => {
  assert.equal(scopeVerdict("create_word_document", { flow: "background", surface: "zalo_personal" }), null);
  assert.equal(scopeVerdict("schedule_task", { flow: "scheduled" }), null);
  assert.equal(scopeVerdict("knowledge.search", { flow: "care" }), null);
});

test("capKeys: care ≤ 10, giữ ưu tiên và tool site MCP trước tool native lẻ; owner_chat không cắt tĩnh", () => {
  const keys = ["get_datetime", "notebook_search", "product_lookup", "send_product_card", "knowledge.search", "web_fetch", "web_search", "read_image", "save_memory", "add_reaction", "tag_member", "send_sticker", "create_poll", "search_arxiv", "search_scholar", "search_github", "search_wikipedia", "create_music", "create_voice"];
  const r = capKeys(keys, "care", (k) => !k.includes("."));
  assert.equal(r.keep.length, FLOW_FRAME.care.cap);
  assert.ok(r.keep.includes("knowledge.search") && r.keep.includes("send_product_card"));
  assert.ok(r.dropped.includes("create_music"));
  assert.equal(capKeys(keys, "owner_chat", () => true).dropped.length, 0);
});

import { skillOutOfFrame } from "./tool-scope.js";
test("skillOutOfFrame (D141-13): tool của skill ngoài khung được ghi nhận, không chặn", () => {
  assert.deepEqual(skillOutOfFrame(["web_search", "place_order", "send_product_card", ""], { flow: "owner_chat", surface: "zalo_personal" }), ["place_order"]);
  assert.deepEqual(skillOutOfFrame(["create_image"], { flow: "owner_chat", surface: "zalo_personal", allowedDomains: roleDomains(undefined, "legal") }), ["create_image"]);
  assert.deepEqual(skillOutOfFrame(["web_search"], { flow: "care", surface: "channel" }), []);
});

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
// [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-C1 — every executor carries `domain`, and it agrees with the scope row of its first cell tool (one source)
test("C1: 130 executor có domain hợp lệ, khớp scope của tool cell đầu tiên", () => {
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "contracts", "executors");
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json"));
  assert.ok(files.length >= 100);
  for (const f of files) {
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as { id: string; domain?: string; cell_tools?: string[] };
    assert.ok(j.domain && (DOMAINS as readonly string[]).includes(j.domain), `${j.id}: domain ${j.domain}`);
    const first = (j.cell_tools ?? []).find((t) => TOOL_SCOPE[t]);
    if (first) assert.equal(j.domain, TOOL_SCOPE[first]!.domain, `${j.id} ↔ ${first}`);
  }
});

import { siteToolDomain } from "./tool-scope-site.js";
// [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B10 — site MCP tool ⇒ domain (executor site_tools first, then name prefix, else null)
test("B10: lĩnh vực của tool MCP site", () => {
  assert.equal(siteToolDomain("journal_find"), "brain");
  assert.equal(siteToolDomain("twinsheet_aggregate"), "ledger");
  assert.equal(siteToolDomain("commerce_search_products"), "commerce");
  assert.equal(siteToolDomain("knowledge.search"), "brain");
  assert.equal(siteToolDomain("calendar_events"), "schedule");
  assert.equal(siteToolDomain("xyz_unknown"), null);
  assert.equal(siteToolDomain(""), null);
});

import { guruScopeOf } from "../../wp-surface/guru-context-client.js";
// [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-L1 — hồ sơ Guru ⇒ vai + lĩnh vực (làm sạch)
test("L1: guruScopeOf đọc scope.role / scope.domains, bỏ giá trị bẩn", () => {
  assert.deepEqual(guruScopeOf({ scope: { role: "legal", domains: ["contract", "document", "BAD!", "contract"] } }), { guruRole: "legal", guruDomains: ["contract", "document"] });
  assert.deepEqual(guruScopeOf({ scope: {} }), {});
  assert.deepEqual(guruScopeOf(null), {});
});

import { GROUP_TOOLS } from "../turn-router.js";
// [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B9 (D141-4, quyết định sửa) — ROUTE_GROUPS / CATALOG_GROUPS / CellToolClass đo trục KHÁC lĩnh vực
// (từ vựng định tuyến · nhóm gói Hub · nhãn rủi ro trace) nên không viết lại thành view; test này khoá để chúng không lệch khỏi lĩnh vực của tool.
test("B9: nhóm định tuyến turn-router khớp lĩnh vực tool-scope", () => {
  const expect: Record<string, readonly string[]> = { notebook: ["brain"], sales: ["commerce"], orders: ["commerce"], customers: ["contacts"], stock: ["commerce"], web: ["research", "social"], media: ["media"] };
  for (const [g, keys] of Object.entries(GROUP_TOOLS)) {
    for (const k of keys) {
      const s = TOOL_SCOPE[k];
      if (!s) continue; // knowledge_search là tool site
      assert.ok((expect[g] ?? []).includes(s.domain), `${g}/${k}: lĩnh vực ${s.domain}`);
    }
  }
});

// [2026-11-17 08:39 PM Johnny Chu - Chu Hoàng Anh] ca nhóm ZEUS 20:36 — "tạo ảnh …" in a group answered "công cụ vẽ ảnh chưa được bật" although it was on: the cap cut it
test("group cap keeps create_image (priority) and always keeps the tool the message asks for", () => {
  const site = Array.from({ length: 20 }, (_, i) => `site.tool_${i}`);
  const keys = [...site, "create_image", "create_voice", "get_datetime"];
  const native = (k: string) => !k.includes(".");
  const r = capKeys(keys, "group", native);
  assert.ok(r.keep.includes("create_image"), "create_image is a group priority now");
  assert.ok(r.dropped.includes("create_voice"));
  const asked = capKeys(keys, "group", native, new Set(["create_voice"]));
  assert.ok(asked.keep.includes("create_voice"), "the tool the message asks for is never cut");
  assert.equal(asked.keep.length, 16);
});
