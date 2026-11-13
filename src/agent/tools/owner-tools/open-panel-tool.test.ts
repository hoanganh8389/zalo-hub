// [2026-10-18 06:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.122 S122-B1 — open_panel / panel_key_reset: chỉ chủ; link đi bằng câu cố định, không tới model, không vào lịch sử
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../../shared/test-env-setup.js";
import type { TurnAxis } from "../../turn-axis.js";
import type { HubMcpResult } from "../../../brain-core/mcp/hub-mcp-client.js";

let dataDir: string;
let mod: typeof import("./open-panel-tool.js");

before(async () => {
  dataDir = setupTestEnv();
  mod = await import("./open-panel-tool.js");
});
after(async () => {
  await (await import("../../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

const LINK = "https://shop.example/?bzpanel=pl1_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg";

function axisOf(role: "owner" | "staff" | "customer", listed = true): TurnAxis {
  return {
    surface: "zalo_personal",
    role,
    modes: ["notebook"],
    blocks: [],
    userHash: "h".repeat(64),
    traceId: "t1",
    tenantId: 7,
    accountId: "acc1",
    capture: { files: true, remember: true },
    anchorMsgId: "m1",
    packsRead: [],
    captured: 0,
    rememberCalls: 0,
    contact: { platform: "zalo", account_id: "acc1", user_hash: "h".repeat(64) } as unknown as TurnAxis["contact"],
    siteTools: listed ? ([{ name: "panel.link.issue" }, { name: "panel.key.reset" }] as unknown as TurnAxis["siteTools"]) : [],
  } as TurnAxis;
}

const okResult = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { structuredContent: { success: true, data } } }) as unknown as HubMcpResult;
const errResult = (code: string, message: string): HubMcpResult =>
  ({ ok: true, result: { isError: true, structuredContent: { success: false, error: { code, message } }, content: [{ type: "text", text: message }] } }) as unknown as HubMcpResult;

function harness(axis: TurnAxis | undefined, r: HubMcpResult, sendFails = false) {
  const calls = { site: [] as Record<string, unknown>[], sent: [] as string[], history: [] as string[] };
  const ctx = { axis, isolated: false, port: {} as never, account: { id: "acc1" } as never, message: { threadId: "u1", threadType: 0 } as never, ghiNhanDaGui: (s: string) => calls.history.push(s) };
  const deps = {
    scopeOf: () => ({ keyId: 7 }) as never,
    callSite: async (_s: unknown, name: string, args: Record<string, unknown>) => {
      calls.site.push({ name, ...args });
      return r;
    },
    send: async (_c: unknown, text: string) => {
      if (sendFails) throw new Error("zalo down");
      calls.sent.push(text);
    },
  };
  const open = mod.createOpenPanelTool(ctx, deps);
  const reset = mod.createPanelKeyResetTool(ctx, deps);
  return {
    calls,
    open: (panel: string) => (open.execute as (i: unknown) => Promise<unknown>)({ panel }),
    reset: () => (reset.execute as (i: unknown) => Promise<unknown>)({}),
  };
}

const text = (out: unknown): string => (typeof out === "string" ? out : JSON.stringify(out));

describe("PHASE-0.122 S122-B1 open_panel", () => {
  it("chủ ⇒ site cấp link, cell gửi câu cố định có link; model và lịch sử KHÔNG thấy link", async () => {
    const h = harness(axisOf("owner"), okResult({ panel: "connect.gmail", label: "Kết nối Gmail", url: LINK, expires_at: "2026-10-18T08:59:00+00:00", expires_in: 900 }));
    const out = await h.open("connect.gmail");
    assert.deepEqual(h.calls.site, [{ name: "panel.link.issue", panel: "connect.gmail" }]);
    assert.equal(h.calls.sent.length, 1);
    assert.match(h.calls.sent[0], /Kết nối Gmail \(hết hạn 15:59, chỉ dùng một lần\)/);
    assert.ok(h.calls.sent[0].includes(LINK));
    assert.match(h.calls.sent[0], /Mở bằng trình duyệt/, "Google panel ⇒ browser hint");
    assert.match(h.calls.sent[0], /đổi khoá/);
    assert.doesNotMatch(text(out), /https?:|bzpanel|pl1_/, "the link never reaches the model");
    assert.match(text(out), /KHÔNG viết lại link/);
    assert.deepEqual(h.calls.history, ["[Đã gửi link Bảng nhanh: Kết nối Gmail, hết hạn 15:59 — link không lưu]"]);
  });

  it("bảng không phải Google ⇒ không nhắc mở trình duyệt", async () => {
    const h = harness(axisOf("owner"), okResult({ label: "Việc trợ lý đã làm", url: LINK, expires_at: "2026-10-18T08:59:00Z" }));
    await h.open("jobs.done");
    assert.doesNotMatch(h.calls.sent[0], /Mở bằng trình duyệt/);
  });

  it("nhân sự / khách / không axis ⇒ từ chối, không gọi site, không gửi", async () => {
    for (const ax of [axisOf("staff"), axisOf("customer"), undefined]) {
      const h = harness(ax, okResult({ url: LINK }));
      assert.match(text(await h.open("connect.gmail")), /Chỉ chủ tài khoản/);
      assert.equal(h.calls.site.length + h.calls.sent.length, 0);
    }
  });

  it("site chưa niêm yết panel.link.issue ⇒ nói thật, chỉ chỗ trên website", async () => {
    const h = harness(axisOf("owner", false), okResult({ url: LINK }));
    assert.match(text(await h.open("connect.gmail")), /Kết nối nhanh/);
    assert.equal(h.calls.site.length, 0);
  });

  it("site từ chối (không https, hết lượt…) ⇒ không gửi gì, nói lý do của site", async () => {
    const h = harness(axisOf("owner"), errResult("rate_limited", "Vừa gửi nhiều link quá, đợi vài phút rồi nhắn lại."));
    assert.match(text(await h.open("connect.gmail")), /đợi vài phút/);
    assert.equal(h.calls.sent.length, 0);
  });

  it("site trả link không phải https ⇒ không gửi", async () => {
    const h = harness(axisOf("owner"), okResult({ label: "X", url: "http://shop.example/?bzpanel=pl1_x" }));
    assert.match(text(await h.open("key")), /không trả link https/);
    assert.equal(h.calls.sent.length, 0);
  });

  it("gửi Zalo lỗi ⇒ báo thật, không ghi lịch sử", async () => {
    const h = harness(axisOf("owner"), okResult({ label: "X", url: LINK }), true);
    assert.match(text(await h.open("key")), /Gửi link qua Zalo bị lỗi/);
    assert.equal(h.calls.history.length, 0);
  });

  it("panel_key_reset: chủ ⇒ gọi site; người khác ⇒ từ chối", async () => {
    const h = harness(axisOf("owner"), okResult({ reset: true }));
    assert.match(text(await h.reset()), /Đã đổi khoá/);
    assert.deepEqual(h.calls.site, [{ name: "panel.key.reset" }]);
    const s = harness(axisOf("staff"), okResult({ reset: true }));
    assert.match(text(await s.reset()), /Chỉ chủ tài khoản/);
    assert.equal(s.calls.site.length, 0);
  });

  it("hhmm theo giờ Việt Nam; ISO hỏng ⇒ rỗng", () => {
    assert.equal(mod.hhmm("2026-10-18T08:59:00Z"), "15:59");
    assert.equal(mod.hhmm("x"), "");
  });
});
