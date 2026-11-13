// [2026-11-13 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-14 B6 — công tắc tool theo ngữ cảnh: Zalo chủ · Zalo khách · Zalo nhóm · kênh khác khách
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

let dataDir: string;
let ctxMod: typeof import("./tool-context.js");
let registry: typeof import("./tool-registry.js");
let catalog: typeof import("./index.js");

before(async () => {
  dataDir = setupTestEnv();
  ctxMod = await import("./tool-context.js");
  registry = await import("./tool-registry.js");
  catalog = await import("./index.js");
});
after(async () => {
  const { closeDatabase } = await import("../../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("tool-context — ngữ cảnh lượt", () => {
  it("contextOfTurn: bốn ngữ cảnh; bề mặt khác, việc nền, lịch ⇒ null", () => {
    const c = (surface: string, flow: string) => ctxMod.contextOfTurn({ surface, flow: flow as never });
    assert.equal(c("zalo_personal", "owner_chat"), "zalo.owner");
    assert.equal(c("zalo_personal", "care"), "zalo.customer");
    assert.equal(c("zalo_personal", "group"), "zalo.group");
    assert.equal(c("channel", "care"), "channel.customer");
    assert.equal(c("twinchat", "owner_chat"), null);
    assert.equal(c("zalo_personal", "scheduled"), null);
    assert.equal(c("zalo_personal", "background"), null);
  });

  it("parseCtxEntry / offInContext: mục trần tắt mọi nơi, mục có tiền tố chỉ đúng ngữ cảnh; tiền tố lạ không tính", () => {
    assert.deepEqual(ctxMod.parseCtxEntry("zalo.customer:web_search"), { ctx: "zalo.customer", key: "web_search" });
    assert.equal(ctxMod.parseCtxEntry("web_search"), null);
    assert.equal(ctxMod.parseCtxEntry("zalo.khach:web_search"), null);
    const list = ["zalo.customer:web_search", "rename_group"];
    assert.equal(ctxMod.offInContext(list, "web_search", "zalo.customer"), true);
    assert.equal(ctxMod.offInContext(list, "web_search", "zalo.owner"), false);
    assert.equal(ctxMod.offInContext(list, "rename_group", "zalo.group"), true);
    assert.equal(ctxMod.offInContext(list, "rename_group", null), true);
  });

  it("contextCell: quản lý nhóm có ở cột Nhóm, khách không bao giờ có; tool của chủ không vào nhóm; kênh chăm sóc chỉ ở kênh khác", () => {
    const def = (k: string) => catalog.TOOL_DEFINITIONS.find((d) => d.key === k)!;
    assert.equal(ctxMod.contextCell(def("kick_member"), "zalo.group"), "ok");
    assert.equal(ctxMod.contextCell(def("kick_member"), "zalo.customer"), "na");
    assert.equal(ctxMod.contextCell(def("kick_member"), "channel.customer"), "na");
    assert.equal(ctxMod.contextCell(def("list_threads"), "zalo.group"), "na");
    assert.equal(ctxMod.contextCell(def("list_threads"), "zalo.customer"), "na");
    assert.equal(ctxMod.contextCell(def("notebook_remember"), "zalo.customer"), "owner_only");
    assert.equal(ctxMod.contextCell(def("web_search"), "zalo.customer"), "ok");
    assert.equal(ctxMod.contextCell(def("web_search"), "channel.customer"), "ok");
    assert.equal(ctxMod.contextCell(def("place_order"), "zalo.customer"), "na");
    assert.equal(ctxMod.contextCell(def("place_order"), "channel.customer"), "ok");
  });
});

describe("tool-registry — cổng tắt theo ngữ cảnh (deny_ctx)", () => {
  const scope = (accountOff: string[]) => ({ agent: { disabledTools: [] } as never, account: { disabledTools: accountOff } });
  const customer = { role: "customer" as const, surface: "zalo_personal", modes: [] as never, capture: { files: false, remember: false } };
  const owner = { ...customer, role: "owner" as const };
  const keys = (off: string[], axis: typeof customer | typeof owner, isGroup = false) => {
    const drops: { key: string; gate: string }[] = [];
    const k = registry.listAvailableTools(scope(off), { axis: axis as never, sender: { isOwner: axis.role === "owner", isGroup } as never, drops: drops as never }).map((t) => t.key);
    return { k, drops };
  };

  it("tắt web_search riêng cho khách Zalo: khách không thấy, chủ vẫn thấy; ghi lý do deny_ctx", () => {
    const off = ["zalo.customer:web_search"];
    const kh = keys(off, customer);
    assert.ok(!kh.k.includes("web_search"));
    assert.ok(kh.drops.some((d) => d.key === "web_search" && d.gate === "deny_ctx"));
    assert.ok(keys(off, owner).k.includes("web_search"));
  });

  it("mục trần cũ vẫn tắt ở mọi ngữ cảnh (không cần di trú)", () => {
    assert.ok(!keys(["web_search"], customer).k.includes("web_search"));
    assert.ok(!keys(["web_search"], owner).k.includes("web_search"));
  });

  it("tắt riêng ở nhóm không ảnh hưởng chat 1-1", () => {
    const off = ["zalo.group:web_search"];
    assert.ok(!keys(off, customer, true).k.includes("web_search"));
    assert.ok(keys(off, customer, false).k.includes("web_search"));
  });
});

describe("API lưu số — nhận mục có tiền tố, chặn mục lạ", () => {
  it("schema PATCH account: tiền tố đúng + key có thật ⇒ nhận; tiền tố lạ hoặc key lạ ⇒ từ chối", async () => {
    const { z } = await import("zod");
    const { parseCtxEntry } = ctxMod;
    const keys = catalog.TOOL_KEYS as readonly string[];
    const ok = (v: string) => keys.includes(v) || keys.includes(parseCtxEntry(v)?.key ?? "");
    const s = z.array(z.string().refine(ok));
    assert.equal(s.safeParse(["web_search", "zalo.customer:web_search", "channel.customer:place_order"]).success, true);
    assert.equal(s.safeParse(["zalo.khach:web_search"]).success, false);
    assert.equal(s.safeParse(["zalo.customer:khong_co"]).success, false);
  });
});
