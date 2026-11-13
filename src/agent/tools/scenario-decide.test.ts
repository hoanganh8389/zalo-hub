// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-07 11:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-B2 — Q94-6 + D94-21: mọi ca của fixture scenario.decide.json (cùng ca cho PHP Decider của site)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { cleanPackItems, type AutomationScenarioItem } from "../../brain-core/packs/pack-items.js";
import { bizcityScenarioDecisionForTurn } from "../mid-turn-injection.js";
import { bizcityChannelsOf, bizcityDecideScenario, bizcityPublishIntent, bizcityScenarioHintBlock, bizcityScenarioSay } from "./scenario-match.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.resolve(here, "../../../contracts/fixtures/automation");
const pack = JSON.parse(fs.readFileSync(path.join(dir, "scenario.pack.v1.3.json"), "utf8")) as { pack: { items: unknown[] } };
const decide = JSON.parse(fs.readFileSync(path.join(dir, "scenario.decide.json"), "utf8")) as {
  contexts: Record<string, string[]>;
  cases: { name: string; context: string; role: string; text: string; expect: { publish_intent: boolean; channels: string[]; matches: string[]; strength?: string[]; would: string; ask?: string[]; confirm?: string; no_channel?: string } }[];
};
const dryRun = JSON.parse(fs.readFileSync(path.join(dir, "scenario.dry-run.json"), "utf8")) as { response: { hint_block: string; say: string }; would_values: string[] };

const ITEMS = cleanPackItems("automation", pack.pack.items) as AutomationScenarioItem[];
const bySlug = (slugs: string[]): AutomationScenarioItem[] => slugs.map((s) => ITEMS.find((i) => i.slug === s)!).filter(Boolean);

describe("bizcityPublishIntent / bizcityChannelsOf (D94-21)", () => {
  it("ý định đăng xét trên câu còn dấu: «đăng» có, «đang» không", () => {
    assert.equal(bizcityPublishIntent("đăng web chủ đề gout"), true);
    assert.equal(bizcityPublishIntent("đơn của em đang ở đâu vậy"), false);
    assert.equal(bizcityPublishIntent("dang bai ve meo ngu ngon"), true, "không dấu + «bài»");
    assert.equal(bizcityPublishIntent("dang o dau"), false, "không dấu, không «bài», không kênh");
    assert.equal(bizcityPublishIntent("viết blog về mẹo ngủ ngon"), true);
    assert.equal(bizcityPublishIntent("lên web giúp mình bài về mẹo"), true, "từ kênh + bài");
    assert.equal(bizcityPublishIntent("post lên fanpage"), true);
  });
  it("kênh gọi tên trong câu", () => {
    assert.deepEqual(bizcityChannelsOf("đăng web"), ["web"]);
    assert.deepEqual(bizcityChannelsOf("đăng fb và website luôn"), ["web", "facebook"]);
    assert.deepEqual(bizcityChannelsOf("xem vận hạn"), []);
    assert.deepEqual(bizcityChannelsOf("dangweb"), [], "không nửa từ");
  });
});

describe("bizcityDecideScenario = fixture scenario.decide.json (mọi ca)", () => {
  for (const c of decide.cases) {
    it(c.name, () => {
      const items = bySlug(decide.contexts[c.context]!);
      const d = bizcityDecideScenario({ text: c.text, items, role: c.role });
      assert.equal(d.publish_intent, c.expect.publish_intent, "publish_intent");
      assert.deepEqual(d.channels, c.expect.channels, "channels");
      assert.deepEqual(d.matches.map((m) => m.item.slug), c.expect.matches, "matches");
      if (c.expect.strength) assert.deepEqual(d.matches.map((m) => m.strength), c.expect.strength, "strength");
      assert.equal(d.would, c.expect.would, "would");
      if (c.expect.ask) assert.deepEqual((d.ask ?? []).map((i) => i.target!.kind), c.expect.ask, "ask");
      if (c.expect.confirm) assert.equal(d.confirm?.slug, c.expect.confirm, "confirm");
      if (c.expect.no_channel) assert.equal(d.no_channel, c.expect.no_channel, "no_channel");
      assert.ok(dryRun.would_values.includes(d.would), "would nằm trong danh sách đóng");
    });
  }
});

describe("khối gợi ý + câu nói (doc 50 §5)", () => {
  it("not_configured ⇒ CHƯA DÙNG ĐƯỢC + đăng vào; khớp fixture dry-run", () => {
    const d = bizcityDecideScenario({ text: "đăng web chủ đề về dinh dưỡng đặc biệt cho người bệnh gout nhé", items: ITEMS, role: "owner" });
    assert.equal(bizcityScenarioHintBlock(d, ITEMS), dryRun.response.hint_block);
    assert.equal(bizcityScenarioSay(d, "owner", ITEMS), dryRun.response.say);
    assert.equal(bizcityScenarioSay(d, "customer", ITEMS), "Dạ việc này hiện chưa làm được qua tin nhắn, mình sẽ báo chủ shop ạ.");
  });
  it("chưa nói kênh ⇒ dòng HỎI LẠI, không tự chọn; nói kênh không có ⇒ không dùng kênh khác", () => {
    const ask = bizcityDecideScenario({ text: "đăng bài về mẹo ngủ ngon", items: ITEMS, role: "owner" });
    assert.match(bizcityScenarioHintBlock(ask, ITEMS), /HỎI LẠI đăng lên đâu: Website example\.test hay Facebook · Trang Thử\. Không tự chọn kênh\./);
    assert.match(bizcityScenarioSay(ask, "owner", ITEMS), /^Anh\/chị muốn đăng lên đâu ạ\?\n1\) Website example\.test — chưa dùng được: chưa chọn chuyên mục bài viết\n2\) Facebook · Trang Thử$/);
    const v41 = bySlug(decide.contexts.v41!);
    const no = bizcityDecideScenario({ text: "đăng web về gout", items: v41, role: "owner" });
    const h = bizcityScenarioHintBlock(no, v41);
    assert.match(h, /chưa có kịch bản cho kênh này ⇒ nói thật, KHÔNG dùng kịch bản của kênh khác/);
    assert.ok(!h.includes("fb_post"), "không gợi ý Facebook cho yêu cầu đăng web");
    assert.match(bizcityScenarioSay(no, "owner", v41), /chưa có kịch bản đăng lên website/);
    const one = bizcityDecideScenario({ text: "đăng bài về mẹo ngủ ngon", items: v41, role: "owner" });
    assert.equal(one.would, "confirm_channel");
    assert.match(bizcityScenarioSay(one, "owner", v41), /Hiện mình chỉ đăng được lên Facebook · Trang Thử/);
  });
  it("ask_inputs nối các câu hỏi; run/confirm theo effects", () => {
    const a = bizcityDecideScenario({ text: "kiểm tra đơn hàng giúp em", items: ITEMS, role: "customer" });
    assert.equal(bizcityScenarioSay(a, "customer", ITEMS), "Anh/chị cho mình xin mã đơn (dạng DH1234) nhé?");
    const r = bizcityDecideScenario({ text: "kiểm tra đơn DH2291 giúp em", items: ITEMS, role: "customer" });
    assert.equal(r.would, "run");
    const fb = bizcityDecideScenario({ text: "đăng fb về khuyến mãi tháng 10", items: ITEMS, role: "owner" });
    assert.equal(fb.would, "confirm_then_run");
    assert.match(bizcityScenarioSay(fb, "owner", ITEMS), /Đăng lên Facebook · Trang Thử nhé\?/);
  });
  it("khối gợi ý của lượt (bốn cửa chặn) trả quyết định cho trace; không gì ⇒ rỗng", () => {
    const r = bizcityScenarioDecisionForTurn({ text: "đăng web về gout", items: ITEMS, role: "owner" });
    assert.ok(r.decision && r.hint.includes("web_post"));
    assert.equal(bizcityScenarioDecisionForTurn({ text: "hôm nay trời đẹp quá", items: ITEMS, role: "owner" }).hint, "");
    assert.equal(bizcityScenarioDecisionForTurn({ text: "đăng web", items: [], role: "owner" }).decision, null);
  });
});

// [2026-10-09 04:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G11 — khối `match` (hình consult-result@1, miền kịch bản) ánh xạ từ would/strength, không đổi would
describe("bizcityDecideScenario.match (S95-G11)", () => {
  const SCORE: Record<string, number> = { keyword: 85, channel: 70, name: 65 };
  for (const c of decide.cases) {
    it(`match của ca: ${c.name}`, () => {
      const items = bySlug(decide.contexts[c.context]!);
      const d = bizcityDecideScenario({ text: c.text, items, role: c.role });
      assert.equal(d.would, c.expect.would, "would giữ nguyên");
      assert.equal(d.match.basis, "scenario");
      assert.ok(d.match.score >= 0 && d.match.score <= 100);
      const top = d.matches[0];
      if (d.would === "ask_channel") assert.deepEqual([d.match.score, d.match.gaps], [55, ["channel"]]);
      else if (d.would === "confirm_channel") assert.equal(d.match.score, 70);
      else if (d.would === "no_match_chat" || d.would === "no_channel_scenario" || d.would === "explain_not_configured") assert.equal(d.match.score, 0);
      else assert.equal(d.match.score, SCORE[top!.strength]);
      if (d.would === "ask_inputs") assert.ok(d.match.gaps.length > 0, "ask_inputs ⇒ gaps có tên input");
      if (d.publish_intent) assert.ok(d.match.reasons.includes("publish_intent"));
    });
  }
  it("không có kịch bản nào của vai ⇒ match điểm 0", () => {
    const d = bizcityDecideScenario({ text: "đăng web", items: [], role: "owner" });
    assert.deepEqual(d.match, { score: 0, basis: "scenario", reasons: ["publish_intent", "channel:web"], gaps: [] });
  });
});
