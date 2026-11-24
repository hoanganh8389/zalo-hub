/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-11-23 06:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K3 — "Lời dặn của chủ": parse, channel of a surface, pick by role + channel + budget.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { pickStanding, standingChannelOf, standingItemOf, standingOfProfile, type StandingSkill } from "./standing.js";

const sk = (name: string, o: Partial<StandingSkill> = {}): StandingSkill => ({ name, title: name, text: `Lời dặn ${name}`, channels: [], roles: [], priority: 100, version: 1, audience: "all", ...o });

describe("standing — parse", () => {
  it("drops junk, keeps a clean item, defaults priority 100", () => {
    const list = standingOfProfile([
      { name: "xung-ho", title: "Xưng hô", text: "Luôn xưng em.", channels: ["zalo", "fax"], roles: "customer,boss", version: 3 },
      { name: "Bad Name", text: "x" },
      { name: "rong", text: "   " },
      "rác",
    ]);
    assert.equal(list.length, 1);
    assert.deepEqual({ ...list[0] }, { name: "xung-ho", title: "Xưng hô", text: "Luôn xưng em.", channels: ["zalo"], roles: ["customer"], priority: 100, version: 3, audience: "all" });
    assert.deepEqual(standingOfProfile(undefined), []);
  });
  it("a pack item keeps its audience", () => {
    assert.equal(standingItemOf({ name: "chu", text: "x", description: "Báo cáo" }, "owner")?.audience, "owner");
    assert.equal(standingItemOf({ name: "chu", text: "x", description: "Báo cáo" }, "owner")?.title, "Báo cáo");
  });
});

describe("standing — channel of a surface", () => {
  it("maps the four surfaces", () => {
    assert.equal(standingChannelOf("zalo_personal"), "zalo");
    assert.equal(standingChannelOf("twinchat"), "web");
    assert.equal(standingChannelOf("gpt"), "web");
    assert.equal(standingChannelOf("channel", "facebook:123"), "facebook");
    assert.equal(standingChannelOf("channel", "zalo_oa:9"), "zalo_oa");
    assert.equal(standingChannelOf("channel", undefined), "");
  });
});

describe("standing — pick for a turn", () => {
  it("a customer never gets an owner skill; channels + roles filter; priority order", () => {
    const list = [
      sk("b-bao-gia", { priority: 20, channels: ["zalo", "facebook"] }),
      sk("a-xung-ho", { priority: 10 }),
      sk("chu-rieng", { audience: "owner" }),
      sk("chi-chu", { roles: ["owner"] }),
      sk("chi-web", { channels: ["web"] }),
    ];
    const kh = pickStanding(list, { role: "customer", channel: "zalo", budgetBytes: 8192 });
    assert.deepEqual(kh.loaded.map((l) => l.name), ["a-xung-ho", "b-bao-gia"]);
    assert.match(kh.section, /^Lời dặn của chủ — LUÔN áp dụng/);
    assert.ok(kh.section.indexOf("a-xung-ho") < kh.section.indexOf("b-bao-gia"));
    const chu = pickStanding(list, { role: "owner", channel: "web", budgetBytes: 8192 });
    assert.deepEqual(chu.loaded.map((l) => l.name).sort(), ["a-xung-ho", "chi-chu", "chi-web", "chu-rieng"]);
  });
  it("an unknown channel only takes skills open to every channel", () => {
    const p = pickStanding([sk("moi-kenh"), sk("chi-zalo", { channels: ["zalo"] })], { role: "customer", channel: "", budgetBytes: 8192 });
    assert.deepEqual(p.loaded.map((l) => l.name), ["moi-kenh"]);
  });
  it("over budget ⇒ the later skills are named, not loaded", () => {
    const dai = "x".repeat(700);
    const p = pickStanding([sk("mot", { text: dai, priority: 1 }), sk("hai", { text: dai, priority: 2, title: "Báo giá" })], { role: "customer", channel: "zalo", budgetBytes: 1024 });
    assert.deepEqual(p.loaded.map((l) => l.name), ["mot"]);
    assert.deepEqual(p.namedOnly, ["hai — Báo giá"]);
    assert.match(p.section, /Còn 1 lời dặn chưa nạp nội dung/);
    assert.ok(p.bytes <= 1024);
  });
  it("nothing fits ⇒ empty section", () => {
    assert.equal(pickStanding([sk("chi-chu", { roles: ["owner"] })], { role: "customer", channel: "zalo", budgetBytes: 8192 }).section, "");
  });
  it("the same skill from two sources is loaded once", () => {
    assert.equal(pickStanding([sk("trung"), sk("trung")], { role: "owner", channel: "zalo", budgetBytes: 8192 }).loaded.length, 1);
  });
  // [2026-11-23 10:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K12
  it("budget 0 = no limit: a long skill is loaded whole", () => {
    const dai = "x".repeat(40000);
    const p = pickStanding([sk("dai", { text: dai })], { role: "customer", channel: "zalo", budgetBytes: 0 });
    assert.equal(p.loaded.length, 1);
    assert.equal(p.namedOnly.length, 0);
    assert.ok(p.bytes >= 40000);
    assert.ok(standingItemOf({ name: "dai", text: dai }, "all")!.text.length === 40000, "no 8 KB cut on the text");
  });
});
