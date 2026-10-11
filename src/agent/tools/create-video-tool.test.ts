import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { fakeAgentProfile } from "../../shared/fake-agent-profile.js";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import { loiCuaTool, ketQuaThanhCong } from "./tool-failure-result-test-helper.js";
import type { AgentProfile } from "../../config/agent-store.js";
import type { ParsedMessage } from "../../zalo/zalo-message-parser.js";
import type { GeneratedVideo, VideoGenerateParams } from "../../video/video-generation-client.js";

/**
 * create_video: đọc cấu hình tạo video RIÊNG của agent (ctx.agent). Mock
 * `generate` - không chạm mạng, không tốn tiền thật.
 */

let dataDir: string;
let toolModule: typeof import("./create-video-tool.js");
let rateLimit: typeof import("../../video/video-rate-limit.js");
let database: typeof import("../../conversation/database.js");
type ToolContext = import("./tool-registry.js").ToolContext;

type Event =
  | { kind: "generate"; params: VideoGenerateParams }
  | { kind: "file"; fileName: string; buffer: Buffer; caption: string }
  | { kind: "text"; msg: string };
let events: Event[] = [];
let ghiNhan: string[] = [];
let generateError: Error | null = null;

before(async () => {
  dataDir = setupTestEnv({ VIDEO_GEN_MAX_PER_HOUR: "2" });
  toolModule = await import("./create-video-tool.js");
  rateLimit = await import("../../video/video-rate-limit.js");
  database = await import("../../conversation/database.js");
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(() => {
  events = [];
  ghiNhan = [];
  generateError = null;
  rateLimit.resetVideoRateLimit();
});

const fakeGenerate = async (params: VideoGenerateParams): Promise<GeneratedVideo> => {
  events.push({ kind: "generate", params });
  if (generateError) throw generateError;
  return { data: Buffer.from([1, 2, 3, 4, 5]), ext: "mp4" };
};

const message: ParsedMessage = {
  accountId: "acc-v",
  threadId: "t-v",
  threadType: 0,
  isGroup: false,
  senderId: "u1",
  senderName: "Hải",
  text: "tạo video giúp",
  images: [],
  msgId: "m1",
  cliMsgId: "c1",
  isSelf: false,
  mentionsMe: false,
  rawData: {},
};

function makeCtx(agent: AgentProfile): ToolContext {
  return {
    port: { surface: "zalo_personal", zalo: {
      sendMessage: async (content: { msg: string; attachments?: string[] }) => {
        const attachment = content.attachments?.[0];
        if (attachment) {
          events.push({
            kind: "file",
            fileName: path.basename(attachment),
            buffer: fs.readFileSync(attachment),
            caption: content.msg,
          });
        } else {
          events.push({ kind: "text", msg: content.msg });
        }
        return {};
      },
    } as never },
    account: { id: "acc-v", disabledTools: [] } as never,
    agent,
    message,
    batch: [message],
    ghiNhanDaGui: (noiDung: string) => ghiNhan.push(noiDung),
  } as ToolContext;
}

const VIDEO_OK = { videoModel: "bytedance/seedance-2.0-mini", videoApiKey: "sk-or-x" };
/** PHASE-0.85 §Z1: `agentCoVideo` nhận `ProviderScope`, không nhận `AgentProfile` trần - scope chủ cell (tenantId 0) cho test hành vi cũ. */
const scope0 = (patch: Partial<AgentProfile> = {}) => ({ tenantId: 0, agent: fakeAgentProfile(patch) });

/* eslint-disable @typescript-eslint/no-explicit-any */
const chay = (agent: AgentProfile, input: unknown): Promise<unknown> =>
  (toolModule.createVideoTool(makeCtx(agent), fakeGenerate) as any).execute(input, {});

describe("agentCoVideo - gate", () => {
  it("thiếu model hoặc key -> false", () => {
    assert.equal(toolModule.agentCoVideo(scope0({ videoApiKey: "k" })), false);
    assert.equal(toolModule.agentCoVideo(scope0({ videoModel: "bytedance/seedance-2.0-mini" })), false);
  });
  it("đủ model + key -> true", () => {
    assert.equal(toolModule.agentCoVideo(scope0(VIDEO_OK)), true);
  });
});

describe("create_video - các nhánh", () => {
  it("agent chưa cấu hình tạo video -> HỎNG có đánh dấu, không gọi generate", async () => {
    const ra = await chay(fakeAgentProfile({}), { prompt: "một cảnh biển" });
    assert.match(loiCuaTool(ra), /chưa cấu hình tạo video/i);
    assert.equal(events.length, 0);
  });

  it("chạm trần thì KHÔNG gọi generate và KHÔNG nhắn báo trước", async () => {
    await chay(fakeAgentProfile(VIDEO_OK), { prompt: "1" });
    await chay(fakeAgentProfile(VIDEO_OK), { prompt: "2" });
    events = [];

    const ra = await chay(fakeAgentProfile(VIDEO_OK), { prompt: "3" });
    assert.deepEqual(events, [], "chạm trần mà vẫn nhắn 'đang tạo' là hứa lèo");
    assert.match(loiCuaTool(ra), /trần 2/);
  });

  it("tạo video lỗi -> HỎNG có đánh dấu, không gửi gì lên Zalo", async () => {
    generateError = new Error("402 hết credit");
    const ra = await chay(fakeAgentProfile(VIDEO_OK), { prompt: "một cảnh biển" });
    assert.match(loiCuaTool(ra), /Tạo video thất bại/);
    assert.equal(events.filter((e) => e.kind === "file").length, 0);
  });

  it("thành công -> báo trước rồi gửi file, chuỗi trần, có ghiNhanDaGui", async () => {
    const ra = await chay(fakeAgentProfile(VIDEO_OK), { prompt: "cảnh núi non hùng vĩ" });
    const text = ketQuaThanhCong(ra);
    assert.match(text, /GỬI video/);
    assert.deepEqual(
      events.map((e) => e.kind),
      ["text", "generate", "file"],
      "phải báo trước KHI generate mất vài phút, không phải sau",
    );
    const file = events.find((e) => e.kind === "file") as { fileName: string; buffer: Buffer };
    assert.match(file.fileName, /video-.*\.mp4$/);
    assert.deepEqual(file.buffer, Buffer.from([1, 2, 3, 4, 5]));
    assert.equal(ghiNhan.length, 2, "báo trước + video");
    assert.match(ghiNhan[1]!, /đã gửi video/);
  });

  it("truyền đủ duration/aspectRatio/resolution/generateAudio xuống client", async () => {
    await chay(fakeAgentProfile(VIDEO_OK), {
      prompt: "video dọc",
      duration: 8,
      aspectRatio: "9:16",
      resolution: "720p",
      generateAudio: true,
    });
    const gen = events.find((e) => e.kind === "generate") as { params: VideoGenerateParams };
    assert.equal(gen.params.duration, 8);
    assert.equal(gen.params.aspectRatio, "9:16");
    assert.equal(gen.params.resolution, "720p");
    assert.equal(gen.params.generateAudio, true);
  });

  it("có caption -> file gửi kèm đúng caption, ghi chú kèm caption", async () => {
    const ra = await chay(fakeAgentProfile(VIDEO_OK), { prompt: "nội dung", caption: "Video tặng bạn nhé" });
    ketQuaThanhCong(ra);
    const file = events.find((e) => e.kind === "file") as { caption: string };
    assert.equal(file.caption, "Video tặng bạn nhé");
    assert.match(ghiNhan[1]!, /Video tặng bạn nhé/);
  });
});
