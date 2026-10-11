import assert from "node:assert/strict";
import { after, afterEach, before, describe, it } from "node:test";
import type { API } from "zca-js";
import { ThreadType } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import { fakeAgentProfile } from "../../shared/fake-agent-profile.js";
import { ketQuaThanhCong, loiCuaTool } from "./tool-failure-result-test-helper.js";
import { agentCoApify } from "./scrape-social-tool.js";
import type { AccountConfig } from "../../config/account-store.js";
import type { AgentProfile } from "../../config/agent-store.js";
import type { ParsedMessage } from "../../zalo/zalo-message-parser.js";
import type { ToolContext } from "./index.js";

/**
 * `scrape_social_data` đọc cấu hình Apify RIÊNG của agent (ctx.agent), KHÔNG
 * dùng cấu hình chung. Kiểm đủ 4 nhánh (chưa token, chưa actor, Apify lỗi,
 * thành công) + hàm `agentCoApify` gate cho available(scope).
 */

let dataDir: string;
let database: typeof import("../../conversation/database.js");
let scrapeTool: typeof import("./scrape-social-tool.js");

const fetchThat = globalThis.fetch;

before(async () => {
  dataDir = setupTestEnv();
  database = await import("../../conversation/database.js");
  scrapeTool = await import("./scrape-social-tool.js");
});

afterEach(() => {
  globalThis.fetch = fetchThat;
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

const account = { id: "acc-1", disabledTools: [] } as unknown as AccountConfig;
const message = { accountId: "acc-1", threadId: "t-1", threadType: ThreadType.User } as unknown as ParsedMessage;

const ctxVoiAgent = (agent: AgentProfile): ToolContext =>
  ({ port: { surface: "zalo_personal", zalo: {} as API }, account, agent, message, batch: [message] }) as ToolContext;

/** PHASE-0.85 §Z1: `agentCoApify` nhận `ProviderScope`, không nhận `AgentProfile` trần - scope chủ cell (tenantId 0) cho test hành vi cũ. */
const scope0 = (patch: Partial<AgentProfile> = {}) => ({ tenantId: 0, agent: fakeAgentProfile(patch) });

/* eslint-disable @typescript-eslint/no-explicit-any */
const chay = (agent: AgentProfile, input: unknown): Promise<unknown> =>
  (scrapeTool.createScrapeSocialTool(ctxVoiAgent(agent)) as any).execute(input, {});

describe("agentCoApify - gate cho available(scope)", () => {
  it("chưa có token -> false", () => {
    assert.equal(agentCoApify(scope0({ apifyActorFacebook: "a/b" })), false);
  });
  it("có token nhưng không actor nào -> false", () => {
    assert.equal(agentCoApify(scope0({ apifyToken: "tok" })), false);
  });
  it("có token + ít nhất 1 actor -> true", () => {
    assert.equal(agentCoApify(scope0({ apifyToken: "tok", apifyActorTiktok: "c/d" })), true);
  });
});

describe("scrape_social_data - đánh dấu đúng cả hai chiều (per-agent)", () => {
  it("agent chưa có token -> nhánh HỎNG có đánh dấu", async () => {
    const ra = await chay(fakeAgentProfile({}), { platform: "facebook", url: "https://facebook.com/x" });
    assert.match(loiCuaTool(ra), /chưa cấu hình Apify token/i);
  });

  it("có token nhưng chưa có actor cho platform -> nhánh HỎNG có đánh dấu", async () => {
    const agent = fakeAgentProfile({ apifyToken: "tok", apifyActorFacebook: "a/b" });
    const ra = await chay(agent, { platform: "tiktok", url: "https://tiktok.com/@x" });
    assert.match(loiCuaTool(ra), /chưa cấu hình Actor ID cho tiktok/i);
  });

  it("Apify trả lỗi HTTP -> nhánh HỎNG có đánh dấu, KHÔNG ném", async () => {
    globalThis.fetch = (async () => new Response("quota exceeded", { status: 402 })) as unknown as typeof fetch;
    const agent = fakeAgentProfile({ apifyToken: "tok", apifyActorFacebook: "apify/facebook-pages-scraper" });
    const ra = await chay(agent, { platform: "facebook", url: "https://facebook.com/x" });
    assert.match(loiCuaTool(ra), /Apify chạy actor facebook lỗi/);
  });

  it("dataset rỗng -> nhánh HỎNG có đánh dấu", async () => {
    globalThis.fetch = (async () =>
      new Response("[]", { headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
    const agent = fakeAgentProfile({ apifyToken: "tok", apifyActorFacebook: "apify/facebook-pages-scraper" });
    const ra = await chay(agent, { platform: "facebook", url: "https://facebook.com/x" });
    assert.match(loiCuaTool(ra), /không trả về item nào/);
  });

  it("có item -> chuỗi trần, có bọc chống prompt injection, dùng ĐÚNG token của agent", async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (url: Parameters<typeof fetch>[0]) => {
      calls.push(String(url));
      return new Response(JSON.stringify([{ text: "Bài đăng mẫu" }]), {
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;
    const agent = fakeAgentProfile({ apifyToken: "tok-cua-agent", apifyActorFacebook: "apify/facebook-pages-scraper" });
    const ra = await chay(agent, { platform: "facebook", url: "https://facebook.com/x" });
    const text = ketQuaThanhCong(ra);
    assert.match(text, /Bài đăng mẫu/);
    assert.match(text, /noi_dung_ngoai/);
    assert.match(calls[0]!, /token=tok-cua-agent/, "phải dùng token RIÊNG của agent này");
  });
});
