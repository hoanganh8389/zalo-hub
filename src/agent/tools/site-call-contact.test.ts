/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-A5/F10 — khối contact: 1-1 / nhóm / web / thiếu senderId / tên có SĐT; mức trên cùng, 3 tool
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { automationDir } from "../../../contracts/checksum.js";
import { bizcitySiteCallContact, bizcityWithSiteCallContact, SITE_CALL_CONTACT_TOOLS } from "./site-call-contact.js";

const fx = JSON.parse(fs.readFileSync(path.join(automationDir(), "scenario.run.contact.json"), "utf8")) as { request: { contact: Record<string, string>; input: Record<string, unknown> } };
const account = { id: "100001" };
const dm = { senderId: "8401234567890", senderName: "Lan", isGroup: false };

describe("bizcitySiteCallContact", () => {
  it("Zalo 1-1 ⇒ đúng hình fixture scenario.run.contact.json (platform zalo, channel_ref = số, platform_uid = UID)", () => {
    assert.deepEqual(bizcitySiteCallContact({ account, message: dm, axis: { surface: "zalo_personal" } }), fx.request.contact);
    assert.deepEqual(bizcitySiteCallContact({ account, message: dm }), fx.request.contact, "không axis = Zalo");
  });
  it("nhóm ⇒ null (G-12); web twinchat/gpt ⇒ null; thiếu senderId / account ⇒ null", () => {
    assert.equal(bizcitySiteCallContact({ account, message: { ...dm, isGroup: true } }), null);
    assert.equal(bizcitySiteCallContact({ account, message: dm, axis: { surface: "twinchat" } }), null);
    assert.equal(bizcitySiteCallContact({ account, message: dm, axis: { surface: "gpt" } }), null);
    assert.equal(bizcitySiteCallContact({ account, message: { ...dm, senderId: " " } }), null);
    assert.equal(bizcitySiteCallContact({ account: null, message: dm }), null);
  });
  it("display_name bỏ số điện thoại, ≤ 80 ký tự, rỗng ⇒ không có khoá", () => {
    assert.equal(bizcitySiteCallContact({ account, message: { ...dm, senderName: "Lan 0912 345 678" } })?.display_name, "Lan");
    assert.equal(bizcitySiteCallContact({ account, message: { ...dm, senderName: "N".repeat(120) } })?.display_name?.length, 80);
    assert.equal("display_name" in bizcitySiteCallContact({ account, message: { ...dm, senderName: "0912345678" } })!, false);
  });
  it("bề mặt channel ⇒ platform của ContactOut (chữ thường); không có ⇒ null", () => {
    assert.equal(bizcitySiteCallContact({ account, message: dm, axis: { surface: "channel", contact: { platform: "FB" } } })?.platform, "fb");
    assert.equal(bizcitySiteCallContact({ account, message: dm, axis: { surface: "channel" } }), null);
  });
});

describe("bizcityWithSiteCallContact (mức trên cùng, chỉ 3 tool)", () => {
  it("contact nằm ở args.contact, KHÔNG trong input; contact model tự đặt bị thay", () => {
    const args = { scenario: "woo_order_close", input: { ...fx.request.input }, contact: { platform: "zalo", platform_uid: "giả" } };
    const out = bizcityWithSiteCallContact("automation.run_scenario", args, { account, message: dm });
    assert.deepEqual(out.contact, fx.request.contact);
    assert.equal("contact" in (out.input as Record<string, unknown>), false);
  });
  it("đúng 3 tool; tool khác giữ nguyên args; không dựng được người ⇒ bỏ contact của model", () => {
    assert.deepEqual([...SITE_CALL_CONTACT_TOOLS].sort(), ["automation.run_scenario", "commerce.search_products", "order.create"]);
    const a = { q: "x" };
    assert.equal(bizcityWithSiteCallContact("knowledge.search", a, { account, message: dm }), a);
    assert.equal("contact" in bizcityWithSiteCallContact("order.create", { contact: { platform_uid: "x" } }, { account, message: { ...dm, isGroup: true } }), false);
  });
});
