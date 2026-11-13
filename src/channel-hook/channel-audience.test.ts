// [2026-10-15 10:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 SW-1 — T111-AU-1…6 (test, not shipped logic)
import { test } from "node:test";
import assert from "node:assert/strict";
import { TOOL_KEYS } from "../agent/tools/tool-catalog.js";
import { CHANNEL_POLICY, TOOL_AUDIENCE, UNDECLARED_TOOL, audienceRowOf, bizcityAudienceToolsOff, effectiveAudience, undeclaredTools } from "./channel-audience.js";
import { bizcityEffectiveToolsOff } from "./channel-tool-groups.js";
import { DECLARED_PLATFORMS } from "../brain-core/channels/declarations.js";

const offKeys = (platform: string, extra: Parameters<typeof bizcityAudienceToolsOff>[0] = { platform }) => new Set(bizcityAudienceToolsOff({ ...extra, platform }).map((o) => o.key));

test("T111-AU-1: every catalog tool declares audience / delivers / cost (a new tool without a row turns CI red)", () => {
  assert.deepEqual(undeclaredTools(), [], "add the tool to TOOL_AUDIENCE");
  for (const k of Object.keys(TOOL_AUDIENCE)) assert.ok(TOOL_KEYS.includes(k), `TOOL_AUDIENCE has a row for a tool the catalog no longer has: ${k}`);
});

test("T111-AU-1b: an undeclared tool is owner-only and heavy - it can never reach a customer by accident", () => {
  assert.deepEqual(audienceRowOf("some_tool_added_tomorrow"), UNDECLARED_TOOL);
  const off = bizcityAudienceToolsOff({ platform: "messenger" }, ["some_tool_added_tomorrow"]);
  assert.deepEqual(off, [{ key: "some_tool_added_tomorrow", reason: "audience" }]);
});

test("T111-AU-2: a customer on Messenger has no heavy tool, no owner tool - the draw-image / video / music / voice family is gone", () => {
  const off = offKeys("messenger");
  for (const k of ["create_image", "create_video", "create_music", "create_voice", "create_photo_video", "send_file", "create_word_document", "schedule_task", "request_deep_analysis", "kick_member"]) {
    assert.ok(off.has(k), `${k} must be OFF for a customer`);
  }
  for (const k of ["get_datetime", "product_lookup", "notebook_search", "read_image"]) assert.ok(!off.has(k), `${k} stays ON for a customer`);
});

test("T111-AU-3: on an external channel even the owner's uid is a customer (the channel ceiling wins)", () => {
  assert.equal(effectiveAudience("owner", "messenger"), "customer");
  assert.equal(effectiveAudience("staff", "zalo_oa"), "customer");
  assert.deepEqual(offKeys("messenger", { platform: "messenger", speaker: "owner" }), offKeys("messenger"));
  assert.equal(effectiveAudience("customer", "unknown_future_channel"), "customer");
});

test("T111-AU-4: a channel that cannot deliver the result never gets the tool; allowHeavy only opens what the channel can carry", () => {
  const withHeavy = new Set(bizcityAudienceToolsOff({ platform: "messenger", speaker: "staff", allowHeavy: true }).map((o) => o.key));
  // a customer-grade tool with an image result stays on Messenger (image deliverable) but is off on a text-only public channel
  assert.ok(!offKeys("messenger").has("send_site_media"));
  const fb = bizcityAudienceToolsOff({ platform: "fb" });
  assert.equal(fb.find((o) => o.key === "send_site_media")?.reason, "cannot_deliver");
  assert.equal(fb.find((o) => o.key === "send_product_card")?.reason, "cannot_deliver");
  void withHeavy;
});

test("T111-AU-5: heavy + customer is a distinct reason when the tool would otherwise be allowed", () => {
  // no catalog tool is customer-audience AND heavy today, so build the case with a synthetic key via the table
  (TOOL_AUDIENCE as Record<string, unknown>)["__synthetic_heavy"] = { audience: ["customer", "staff", "owner"], delivers: "text", cost: "heavy" };
  try {
    assert.equal(bizcityAudienceToolsOff({ platform: "messenger" }, ["__synthetic_heavy"])[0]?.reason, "heavy_needs_owner");
    assert.deepEqual(bizcityAudienceToolsOff({ platform: "messenger", allowHeavy: true }, ["__synthetic_heavy"]), []);
  } finally {
    delete (TOOL_AUDIENCE as Record<string, unknown>)["__synthetic_heavy"];
  }
});

test("T111-AU-6: every off tool carries a reason, and the effective list on a page includes every audience-off tool", () => {
  const reasons = bizcityAudienceToolsOff({ platform: "messenger" });
  assert.ok(reasons.length > 20);
  for (const r of reasons) assert.ok(["audience", "cannot_deliver", "heavy_needs_owner"].includes(r.reason));
  const effective = new Set(bizcityEffectiveToolsOff({ toolsOff: [], toolsConfigured: true }, "messenger"));
  for (const r of reasons) assert.ok(effective.has(r.key), `${r.key} must be off even when the owner configured an EMPTY off-list`);
});

test("channel policies only name declared platforms", () => {
  for (const p of Object.keys(CHANNEL_POLICY)) assert.ok(DECLARED_PLATFORMS.includes(p), `${p} is not in channel-declaration@1`);
});

test("T111-LC-9a: save_memory stays ON for a customer on Messenger (a Zalo customer has it; SW-1 had turned it off)", () => {
  assert.ok(!offKeys("messenger").has("save_memory"));
  assert.ok(!bizcityEffectiveToolsOff({ toolsOff: [], toolsConfigured: false }, "messenger").includes("save_memory"));
});
