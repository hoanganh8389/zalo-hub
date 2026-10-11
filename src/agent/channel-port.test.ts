// @axis twin-agent-axis@1 surface zalo_personal,twinchat,gpt
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { API } from "zca-js";
import { fakeAgentProfile } from "../shared/fake-agent-profile.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";
import type { PromptAxis } from "./owner-agent-prompt.js";

/**
 * PHASE-0.87 BC-7 - `runAgentTurn` is surface-neutral: tools reach Zalo only through `port.zalo`; a web port (`zalo:null`)
 * removes every `platform:"zalo"` tool from the schema AND from the persona's capability list (same filter); the only
 * surface branch of the prompt is the channel-format block, and Zalo keeps its prompt byte for byte.
 */

let dataDir: string;
let registry: typeof import("./tools/tool-registry.js");
let persona: typeof import("./persona-prompt.js");
let port: typeof import("./channel-port.js");

const agent = { ...fakeAgentProfile(), disabledTools: [] };
const account = { id: "acc-port", disabledTools: [] } as never;
const msg = { threadId: "u1", isGroup: false, senderName: "Chị Lan", senderId: "u1", text: "hi", images: [] } as unknown as ParsedMessage;
const OWNER: PromptAxis = { role: "owner", modes: ["notebook", "sales"], capture: { files: true, remember: true } };

before(async () => {
  dataDir = setupTestEnv();
  registry = await import("./tools/tool-registry.js");
  persona = await import("./persona-prompt.js");
  port = await import("./channel-port.js");
});

after(async () => {
  await (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("ChannelPort (BC-7)", () => {
  it("không tool nào của catalog đọc ctx.api nữa - tool Zalo khai platform:\"zalo\"", () => {
    const zaloTools = registry.TOOL_DEFINITIONS.filter((d) => d.platform === "zalo").map((d) => d.key);
    for (const k of ["send_file", "add_reaction", "send_sticker", "tag_member", "undo_message", "kick_member", "create_poll", "create_image", "schedule_task", "list_threads"]) {
      assert.ok(zaloTools.includes(k), k);
    }
    for (const k of ["web_search", "get_datetime", "save_memory", "notebook_search", "biz_sales", "request_deep_analysis"]) {
      assert.ok(!zaloTools.includes(k), `${k} phải trung lập bề mặt`);
    }
  });

  it("port web ⇒ schema không có tool Zalo; port Zalo ⇒ có; tool trung lập + tool chủ có ở cả hai", () => {
    const build = (p: import("./channel-port.js").ChannelPort) =>
      Object.keys(registry.buildAgentTools({ port: p, account, agent, message: msg, batch: [msg], axis: { ...OWNER, surface: p.surface, userHash: "", traceId: "t", tenantId: 0, accountId: "acc-port", blocks: [], anchorMsgId: "m", packsRead: [], captured: 0, rememberCalls: 0 } }));
    const web = build(port.webChannelPort("twinchat"));
    const zalo = build(port.zaloChannelPort({} as API));
    assert.ok(zalo.includes("add_reaction") && !web.includes("add_reaction"));
    assert.ok(!web.some((k) => registry.TOOL_DEFINITIONS.find((d) => d.key === k)?.platform === "zalo"));
    for (const k of ["get_datetime", "notebook_search", "biz_sales"]) assert.ok(web.includes(k) && zalo.includes(k), k);
  });

  it("zaloOf trên port web ném lỗi rõ (tool Zalo không bao giờ được dựng ở lượt web)", () => {
    assert.throws(() => port.zaloOf({ port: port.webChannelPort("gpt") }), /không có phiên Zalo \(surface gpt\)/);
  });

  it("persona: web dùng khối định dạng web, không có cú pháp màu Zalo, không kể tool Zalo; Zalo/không axis giữ nguyên từng byte", () => {
    const zaloNoAxis = persona.buildSystemPrompt(agent, msg, undefined, account, false);
    const zaloAxis = persona.buildSystemPrompt(agent, msg, undefined, account, false, undefined, { ...OWNER, surface: "zalo_personal" });
    const zaloOwnerNoSurface = persona.buildSystemPrompt(agent, msg, undefined, account, false, undefined, OWNER);
    assert.equal(zaloAxis, zaloOwnerNoSurface, "surface zalo_personal = đường cũ");
    assert.match(zaloNoAxis, /trả lời tin nhắn trên Zalo/);
    const web = persona.buildSystemPrompt(agent, msg, undefined, account, false, { engineRulesText: "LUẬT ZALO CỦA SITE" }, { ...OWNER, surface: "twinchat" });
    assert.match(web, /khung chat trên website/);
    assert.ok(!web.includes("[do]đỏ[/do]") && !web.includes("trên Zalo bằng") && !web.includes("LUẬT ZALO CỦA SITE"));
    assert.ok(!web.includes("- Gửi file:") && !web.includes("- Tạo file Word:"), "không kể tool Zalo");
    assert.ok(zaloAxis.includes("- Gửi file:") && zaloAxis.includes("- Tạo file Word:"));
    assert.match(web, /- Doanh số:/, "tool chủ vẫn được kể");
  });
});
