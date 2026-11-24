/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B19 — đọc video bằng đồ giả: trần thời lượng, trần khung, thứ tự dòng thời gian, đọc dở khi STT lỗi, hình markdown
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let vr: typeof import("./video-read.js");

before(async () => {
  dataDir = setupTestEnv();
  vr = await import("./video-read.js");
});
after(() => cleanupTestEnv(dataDir));

type Deps = import("./video-read.js").VideoReadDeps;
type MeterMeta = { tool: string; unit: string; tenantId: number; callId: string };

const ID = { tenantId: 7, accountId: "acc-1", threadId: "th-1", turnId: 3 };
const DATA = Buffer.from("not-a-real-video");

/** đồ giả đủ bộ: không ffmpeg, không mạng, không DB */
function fakes(o: { dur: number; hasAudio?: boolean; scenes?: number[]; parts?: number; failSeg?: number[]; frameText?: (at: number) => string }) {
  const calls = { split: 0, transcribe: 0, frames: [] as number[], read: 0, meter: [] as { meta: MeterMeta; units: number }[], dirs: [] as string[] };
  const deps: Deps = {
    probe: async () => ({ durationSec: o.dur, hasAudio: o.hasAudio ?? true }),
    split: async () => {
      calls.split++;
      return Array.from({ length: o.parts ?? Math.max(1, Math.ceil(o.dur / 60)) }, (_, i) => Buffer.from(`seg${i}`));
    },
    transcribe: async (audio) => {
      calls.transcribe++;
      const i = Number(audio.toString().slice(3));
      if (o.failSeg?.includes(i)) throw new Error("stt down");
      return `lời đoạn ${i}`;
    },
    scenes: async (_in, dir) => {
      calls.dirs.push(dir);
      return o.scenes ?? [];
    },
    frameAt: async (_in, _dir, at) => {
      calls.frames.push(at);
      return Buffer.from("jpeg");
    },
    readFrame: async (_j, at) => {
      calls.read++;
      return { text: o.frameText ? o.frameText(at) : `chữ ở ${at}`, byModel: true };
    },
    meter: (async (meta: MeterMeta, call: () => Promise<{ value: unknown; units: number }>) => {
      const r = await call();
      calls.meter.push({ meta, units: r.units });
      return r.value;
    }) as unknown as Deps["meter"],
  };
  return { deps, calls };
}

describe("bizcityReadVideo - trần thời lượng", () => {
  it("> 30 phút ⇒ skipped too_long, không đọc, không tính phí", async () => {
    const f = fakes({ dur: 30 * 60 + 1 });
    const r = await vr.bizcityReadVideo({ data: DATA, fileName: "a.mp4", identity: ID, confirmed: true }, f.deps);
    assert.equal(r.status, "skipped");
    assert.equal(r.reason, "too_long");
    assert.equal(r.durationSec, 1801);
    assert.equal(f.calls.split + f.calls.read + f.calls.meter.length, 0);
  });

  it("> 3 phút chưa đồng ý ⇒ skipped needs_confirm; đồng ý / nâng maxAutoSec ⇒ đọc", async () => {
    const f = fakes({ dur: 200 });
    const r = await vr.bizcityReadVideo({ data: DATA, fileName: "a.mp4", identity: ID }, f.deps);
    assert.equal(r.status, "skipped");
    assert.equal(r.reason, "needs_confirm");
    assert.equal(f.calls.meter.length, 0);

    const ok = await vr.bizcityReadVideo({ data: DATA, fileName: "a.mp4", identity: ID, confirmed: true }, f.deps);
    assert.equal(ok.status, "full");
    const ok2 = await vr.bizcityReadVideo({ data: DATA, fileName: "a.mp4", identity: ID, maxAutoSec: 300 }, f.deps);
    assert.equal(ok2.status, "full");
  });

  it("không đọc được thời lượng (ffprobe lỗi, không có mvhd) ⇒ failed probe_failed, không throw", async () => {
    const f = fakes({ dur: 10 });
    const r = await vr.bizcityReadVideo({ data: DATA, fileName: "a.mp4", identity: ID }, { ...f.deps, probe: async () => { throw new Error("no ffprobe"); } });
    assert.equal(r.status, "failed");
    assert.equal(r.reason, "probe_failed");
  });
});

describe("bizcityPickFrameTimes - trần khung", () => {
  it("không đổi cảnh ⇒ một khung giữa mỗi cửa sổ 30 s", () => {
    assert.deepEqual(vr.bizcityPickFrameTimes([], 95), [15, 45, 75, 92.5]);
    assert.deepEqual(vr.bizcityPickFrameTimes([], 10), [5]);
  });
  it("đổi cảnh trong cửa sổ thay cho điểm giữa; mốc sát nhau (< 2 s) gộp", () => {
    assert.deepEqual(vr.bizcityPickFrameTimes([3, 4, 40], 60), [3, 40]);
  });
  it("nhiều hơn 8 ⇒ đúng 8, rải đều, giữ đầu + cuối; video 30 phút vẫn ≤ 8", () => {
    const many = Array.from({ length: 40 }, (_, i) => i * 4 + 1);
    const t = vr.bizcityPickFrameTimes(many, 170);
    assert.equal(t.length, 8);
    assert.equal(t[0], 1);
    assert.equal(t[7], 157);
    assert.equal(vr.bizcityPickFrameTimes([], 1800).length, 8);
  });
  it("bizcityReadVideo đọc tối đa 8 khung", async () => {
    const f = fakes({ dur: 170, scenes: Array.from({ length: 40 }, (_, i) => i * 4 + 1) });
    const r = await vr.bizcityReadVideo({ data: DATA, fileName: "a.mp4", identity: ID, maxAutoSec: 180 }, f.deps);
    assert.equal(f.calls.frames.length, 8);
    assert.equal(r.frames, 8);
    assert.equal(r.units.ocr_page, 8);
  });
});

describe("bizcityReadVideo - dòng thời gian + markdown", () => {
  it("ghép theo giờ; cùng mốc thì lời trước hình; markdown đúng hình", async () => {
    const f = fakes({ dur: 90, scenes: [12, 60, 75], frameText: (at) => (at === 12 ? "bảng giá: 50k" : `slide ${at}`) });
    const r = await vr.bizcityReadVideo({ data: DATA, fileName: "clip.MP4", identity: ID }, f.deps);
    assert.equal(r.status, "full");
    assert.equal(r.reason, undefined);
    assert.deepEqual(
      r.timeline.map((t) => `${t.at} ${t.kind}`),
      // 0:45 = cửa sổ 30–60 s không có đổi cảnh ⇒ khung giữa cửa sổ
      ["0:00 speech", "0:12 frame", "0:45 frame", "1:00 speech", "1:00 frame", "1:15 frame"],
    );
    const lines = r.markdown.split("\n");
    assert.equal(lines[0], "## Nội dung");
    assert.equal(lines[1], "");
    assert.equal(lines[2], "[0:00] (lời) lời đoạn 0");
    assert.equal(lines[3], "[0:12] (hình) bảng giá: 50k");
    for (const l of lines.slice(2)) assert.match(l, /^\[\d+:\d{2}\] \((lời|hình)\) \S/);
    // phí: một hàng video_read, đơn vị phút, ceil(90/60) = 2
    assert.equal(f.calls.meter.length, 1);
    assert.equal(f.calls.meter[0]!.meta.tool, "video_read");
    assert.equal(f.calls.meter[0]!.meta.unit, "minute");
    assert.equal(f.calls.meter[0]!.units, 2);
    assert.deepEqual(r.units, { video_minute: 2, ocr_page: 4 });
  });

  it("chữ nhiều dòng gộp một dòng; khung không có chữ bị bỏ khỏi dòng thời gian nhưng vẫn tính đã đọc", async () => {
    const f = fakes({ dur: 40, hasAudio: false, scenes: [5, 35], frameText: (at) => (at === 5 ? "dòng 1\n  dòng 2" : "") });
    const r = await vr.bizcityReadVideo({ data: DATA, fileName: "a.mp4", identity: ID }, f.deps);
    assert.equal(r.status, "full");
    assert.equal(f.calls.split, 0); // không có track tiếng ⇒ không tách tiếng, không phải lỗi
    assert.deepEqual(r.timeline, [{ at: "0:05", kind: "frame", text: "dòng 1 dòng 2" }]);
    assert.equal(r.frames, 2);
  });
});

describe("bizcityReadVideo - đọc dở", () => {
  it("STT lỗi một đoạn ⇒ partial, vẫn giữ phần đọc được + ghi chú", async () => {
    const f = fakes({ dur: 150, parts: 3, failSeg: [1] });
    const r = await vr.bizcityReadVideo({ data: DATA, fileName: "a.mp4", identity: ID }, f.deps);
    assert.equal(r.status, "partial");
    assert.equal(r.reason, "speech_failed:1");
    assert.ok(r.timeline.some((t) => t.text === "lời đoạn 0"));
    assert.ok(!r.timeline.some((t) => t.text === "lời đoạn 1"));
    assert.match(r.markdown, /^## Nội dung\n/);
    assert.match(r.markdown, /> Chưa đọc được: một số đoạn tiếng\.$/);
    assert.equal(f.calls.meter[0]!.units, 3);
  });

  it("không có nguồn STT (không scope, không transcribe) ⇒ partial stt_unavailable, hình vẫn đọc", async () => {
    const f = fakes({ dur: 20 });
    const { transcribe: _t, ...rest } = f.deps;
    const r = await vr.bizcityReadVideo({ data: DATA, fileName: "a.mp4", identity: ID }, rest);
    assert.equal(r.status, "partial");
    assert.equal(r.reason, "stt_unavailable");
    assert.equal(f.calls.split, 0);
    assert.equal(r.frames, 1);
  });

  it("STT tắt trên scope ⇒ partial stt_off", async () => {
    const f = fakes({ dur: 20 });
    const { transcribe: _t, ...rest } = f.deps;
    const scope = { tenantId: 0, agent: { sttEnabled: false } } as never;
    const r = await vr.bizcityReadVideo({ data: DATA, fileName: "a.mp4", identity: ID, scope }, rest);
    assert.equal(r.reason, "stt_off");
  });

  it("tách tiếng lỗi + mọi khung lỗi ⇒ failed, 0 phút, không throw", async () => {
    const f = fakes({ dur: 20 });
    const r = await vr.bizcityReadVideo({ data: DATA, fileName: "a.mp4", identity: ID }, { ...f.deps, split: async () => null, frameAt: async () => { throw new Error("ffmpeg gone"); } });
    assert.equal(r.status, "failed");
    assert.equal(r.reason, "audio_split_failed,frames_failed:1");
    assert.equal(r.markdown, "");
    assert.equal(f.calls.meter[0]!.units, 0);
  });

  it("đo cảnh lỗi ⇒ vẫn lấy khung theo cửa sổ 30 s, không tính là đọc dở", async () => {
    const f = fakes({ dur: 50 });
    const r = await vr.bizcityReadVideo({ data: DATA, fileName: "a.mp4", identity: ID }, { ...f.deps, scenes: async () => { throw new Error("x"); } });
    assert.equal(r.status, "full");
    assert.deepEqual(f.calls.frames, [15, 40]);
  });

  it("ghi sổ lỗi ⇒ vẫn trả kết quả đã đọc", async () => {
    const f = fakes({ dur: 20 });
    const meter = (async (_m: unknown, call: () => Promise<unknown>) => {
      await call();
      throw new Error("db down");
    }) as unknown as Deps["meter"];
    const r = await vr.bizcityReadVideo({ data: DATA, fileName: "a.mp4", identity: ID }, { ...f.deps, meter });
    assert.equal(r.status, "full");
  });
});

describe("bizcityReadVideo - lệnh ngoài mặc định qua exec giả + dọn tệp tạm", () => {
  it("ffprobe JSON, filter scene ghi scenes.txt ở cwd, khung ghi vào đường dẫn ra; thư mục tạm bị xoá", async () => {
    const seen: { cmd: string; args: string[] }[] = [];
    let tmp = "";
    const exec: NonNullable<Deps["exec"]> = async (cmd, args, opts) => {
      seen.push({ cmd, args });
      if (cmd === "ffprobe") {
        tmp = path.dirname(args[args.length - 1]!);
        return JSON.stringify({ format: { duration: "45.2" }, streams: [{ codec_type: "video" }, { codec_type: "audio" }] });
      }
      const vf = args[args.indexOf("-vf") + 1] ?? "";
      if (vf.includes("select='gt(scene,0.3)'")) {
        assert.ok(opts.cwd);
        await writeFile(path.join(opts.cwd, "scenes.txt"), "frame:0 pts:1 pts_time:7.5\nlavfi.scene_score=0.5\nframe:1 pts:2 pts_time:33.04\n");
        return "";
      }
      await writeFile(args[args.length - 1]!, "jpeg");
      return "";
    };
    const f = fakes({ dur: 0 });
    const r = await vr.bizcityReadVideo(
      { data: DATA, fileName: "a.mov", identity: ID },
      { exec, split: f.deps.split, transcribe: f.deps.transcribe, readFrame: f.deps.readFrame, meter: f.deps.meter },
    );
    assert.equal(r.status, "full");
    assert.equal(r.durationSec, 45.2);
    assert.deepEqual(r.timeline.filter((t) => t.kind === "frame").map((t) => t.at), ["0:08", "0:33"]);
    assert.ok(seen.some((s) => s.cmd === "ffmpeg" && s.args.includes("-ss") && s.args.includes("7.50")));
    assert.ok(tmp && !existsSync(tmp), "thư mục tạm phải bị xoá");
  });

  it("bizcityParseProbe / bizcityParseSceneTimes chịu dữ liệu rác", () => {
    assert.equal(vr.bizcityParseProbe("not json"), null);
    assert.equal(vr.bizcityParseProbe(JSON.stringify({ format: { duration: "N/A" } })), null);
    assert.deepEqual(vr.bizcityParseProbe(JSON.stringify({ format: { duration: "3" } })), { durationSec: 3, hasAudio: false });
    assert.deepEqual(vr.bizcityParseSceneTimes("x pts_time:1.5 y pts_time:2"), [1.5, 2]);
  });
});
