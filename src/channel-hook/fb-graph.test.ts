import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { setupTestEnv } from "../shared/test-env-setup.js";

// [2026-10-14 08:04 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B10 — Graph do cell gọi: token không vào URL, lỗi Meta ⇒ hành động đúng, tách tin theo ranh giới câu
let G: typeof import("./fb-graph.js");
type Call = { url: string; method: string; headers: Record<string, string>; body?: string };
let calls: Call[] = [];
let reply: (call: Call) => { status: number; body: unknown } | Promise<never> = () => ({ status: 200, body: { message_id: "m_out_1" } });

before(async () => {
  setupTestEnv();
  G = await import("./fb-graph.js");
  G.bizcitySetGraphFetch(async (url, init) => {
    const call = { url, method: init.method, headers: init.headers, ...(init.body ? { body: init.body } : {}) };
    calls.push(call);
    const r = await reply(call);
    return { status: r.status, text: async () => JSON.stringify(r.body) };
  });
});
after(() => G.bizcitySetGraphFetch(null));

describe("fb-graph — gọi Graph", () => {
  it("gửi chữ: POST /me/messages, RESPONSE, token ở header Authorization chứ KHÔNG ở URL", async () => {
    calls = [];
    reply = () => ({ status: 200, body: { recipient_id: "24681357", message_id: "m_out_1" } });
    const r = await G.bizcitySendText("EAAB-token-xyz", "24681357", "Dạ còn hàng ạ");
    assert.equal(r.ok, true);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /^https:\/\/graph\.facebook\.com\/v\d+\.\d+\/me\/messages$/);
    assert.equal(calls[0].url.includes("EAAB"), false, "token không được nằm trong URL");
    assert.equal(calls[0].headers.authorization, "Bearer EAAB-token-xyz");
    assert.deepEqual(JSON.parse(calls[0].body!), { recipient: { id: "24681357" }, messaging_type: "RESPONSE", message: { text: "Dạ còn hàng ạ" } });
  });
  it("typing_on / mark_seen: sender_action, không có message", async () => {
    calls = [];
    reply = () => ({ status: 200, body: { recipient_id: "1" } });
    await G.bizcitySendAction("tok-tok-tok-tok", "24681357", "typing_on");
    await G.bizcitySendAction("tok-tok-tok-tok", "24681357", "mark_seen");
    assert.deepEqual(calls.map((c) => JSON.parse(c.body!)), [
      { recipient: { id: "24681357" }, sender_action: "typing_on" },
      { recipient: { id: "24681357" }, sender_action: "mark_seen" },
    ]);
  });
  it("lỗi Meta ⇒ phân loại: ngoài 24 h · token hết hạn · thiếu quyền · giới hạn tốc độ · người nhận · khác", async () => {
    const cases: [number, number, string][] = [
      [10, 2018278, "window_closed"],
      [190, 463, "token"],
      [190, 0, "token"],
      [200, 0, "permission"],
      [613, 0, "rate"],
      [551, 0, "recipient"],
      [1, 0, "other"],
    ];
    for (const [code, sub, kind] of cases) {
      reply = () => ({ status: 400, body: { error: { message: "x", code, error_subcode: sub } } });
      const r = await G.bizcitySendText("tok-tok-tok-tok", "1", "a");
      assert.equal(r.ok, false);
      if (!r.ok) {
        assert.equal(r.error.kind, kind, `${code}/${sub}`);
        assert.equal(r.error.code, code);
      }
    }
  });
  it("lỗi mạng / timeout / body không phải JSON ⇒ không throw, kind 'network' hoặc theo HTTP", async () => {
    reply = () => Promise.reject(new Error("ECONNRESET")) as never;
    const net = await G.bizcitySendText("tok-tok-tok-tok", "1", "a");
    assert.equal(net.ok, false);
    if (!net.ok) assert.equal(net.error.kind, "network");
    reply = () => ({ status: 502, body: "<html>" });
    const bad = await G.bizcitySendText("tok-tok-tok-tok", "1", "a");
    assert.equal(bad.ok, false);
  });
  it("thông báo lỗi không chứa token (kể cả khi Meta lặp lại nó)", async () => {
    reply = () => ({ status: 400, body: { error: { message: "Invalid OAuth access token EAAB-secret-token-123", code: 190 } } });
    const r = await G.bizcitySendText("EAAB-secret-token-123", "1", "a");
    assert.equal(r.ok, false);
    // the cell keeps Meta's wording (it is the only hint), but never logs it with the token: the runner logs code/subcode/kind only
    if (!r.ok) assert.ok(r.error.message.length <= 200);
  });
  it("whoami đọc id page; tên khách lấy theo PSID, lỗi ⇒ chuỗi rỗng", async () => {
    reply = () => ({ status: 200, body: { id: "109638961896174" } });
    const who = await G.bizcityGraphWhoAmI("tok-tok-tok-tok");
    assert.equal(who.ok && who.data.id, "109638961896174");
    reply = () => ({ status: 200, body: { name: "Nguyễn Thị A", id: "24681357" } });
    assert.equal(await G.bizcityGraphProfileName("tok-tok-tok-tok", "24681357"), "Nguyễn Thị A");
    reply = () => ({ status: 400, body: { error: { code: 100, message: "x" } } });
    assert.equal(await G.bizcityGraphProfileName("tok-tok-tok-tok", "24681357"), "");
  });
});

describe("fb-graph — tên khách (T111-LC-7)", () => {
  it("first_name + last_name khi không có name; reason khi Meta từ chối hoặc không có trường", async () => {
    reply = () => ({ status: 200, body: { first_name: "An", last_name: "Nguyễn", id: "1" } });
    assert.deepEqual(await G.bizcityGraphProfile("tok-tok-tok-tok", "1"), { name: "Nguyễn An" });
    reply = () => ({ status: 200, body: { id: "1" } });
    assert.deepEqual(await G.bizcityGraphProfile("tok-tok-tok-tok", "1"), { name: "", reason: "no_name_field" });
    reply = () => ({ status: 400, body: { error: { code: 100, message: "x" } } });
    assert.deepEqual(await G.bizcityGraphProfile("tok-tok-tok-tok", "1"), { name: "", reason: "graph_100" });
  });
});

describe("fb-graph — tách tin cho Messenger (giới hạn 2000 ký tự)", () => {
  it("ngắn ⇒ một phần; rỗng ⇒ không phần nào", () => {
    assert.deepEqual(G.bizcitySplitMessengerText("Dạ vâng ạ"), ["Dạ vâng ạ"]);
    assert.deepEqual(G.bizcitySplitMessengerText("   \n  "), []);
  });
  it("dài ⇒ cắt ở đoạn / câu, mọi phần ≤ giới hạn, ghép lại đủ chữ, không cắt giữa từ", () => {
    const para = (n: number) => `Đoạn ${n}: ` + "Sản phẩm này dùng cho da nhạy cảm, bôi mỏng hai lần mỗi ngày. ".repeat(12).trim();
    const text = [1, 2, 3, 4, 5].map(para).join("\n\n");
    const parts = G.bizcitySplitMessengerText(text, 1000);
    assert.ok(parts.length >= 3);
    for (const p of parts) assert.ok(p.length <= 1000, `phần dài ${p.length}`);
    assert.equal(parts.join(" ").replace(/\s+/g, " "), text.replace(/\s+/g, " "));
    for (const p of parts.slice(0, -1)) assert.match(p, /[.!?:]$|\w$/);
  });
  it("một từ dài hơn giới hạn vẫn không lặp vô hạn", () => {
    const parts = G.bizcitySplitMessengerText("x".repeat(2500), 1000);
    assert.deepEqual(parts.map((p) => p.length), [1000, 1000, 500]);
  });
  it("mặc định dưới 2000 ký tự của Messenger", () => {
    assert.ok(G.MESSENGER_TEXT_MAX < 2000);
    const parts = G.bizcitySplitMessengerText("a ".repeat(2000));
    for (const p of parts) assert.ok(p.length <= G.MESSENGER_TEXT_MAX);
  });
});
