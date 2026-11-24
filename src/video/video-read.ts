/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B19 — đọc hiểu VIDEO (D140-14, doc 10 §3): tiếng ⇒ STT, khung đổi cảnh ⇒ OCR/vision, ghép dòng thời gian
//
// Các bước (mỗi bước lỗi ⇒ hạ xuống "partial", KHÔNG throw):
//   1. ffprobe lấy thời lượng + có track tiếng không (không có ffprobe ⇒ đọc hộp `mvhd` của mp4 như ghi âm).
//   2. > 30 phút ⇒ skipped "too_long" · > maxAutoSec (mặc định 3 phút) mà chưa `confirmed` ⇒ skipped "needs_confirm" (cell hỏi một câu, R-ASK-SUGGEST).
//   3. Tiếng: `splitRecording` của ghi âm (ffmpeg -vn, mono 16 kHz) cắt đoạn 60 s ⇒ STT từng đoạn, mốc [m:ss] theo đầu đoạn.
//   4. Hình: ffmpeg `select='gt(scene,0.3)'` lấy mốc đổi cảnh + ít nhất 1 khung / 30 s, tối đa 8 khung ⇒ mỗi khung một ảnh JPEG.
//   5. Mỗi khung: op OCR của cổng (mục đích ocr ⇒ vision ⇒ sidecar) — không có / không ra chữ ⇒ sidecar `describeImage`.
//   6. Ghép dòng thời gian theo giờ ⇒ markdown "## Nội dung" `[m:ss] (lời) …` / `[m:ss] (hình) …`.
// Phí: MỘT hàng tool_usage `video_read`, đơn vị `minute`, units = ceil(thời lượng / 60) (gồm cả STT + khung hình ⇒ KHÔNG ghi thêm hàng `stt`).
// Tệp tạm luôn dọn. Mọi lệnh ngoài (ffprobe/ffmpeg/STT/OCR/sổ) tiêm được qua `deps` để test không cần ffmpeg / mạng / DB.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { decideCapability } from "../brain-core/entitlement/capability.js";
import { peekSnapshot } from "../brain-core/entitlement/store.js";
import { resolveStt, type ProviderScope } from "../brain-core/providers/registry.js";
import { meterTool } from "../brain-core/usage/tool-usage.js";
import { createLogger } from "../shared/logger.js";
import { clockOf, recordingDuration, splitRecording } from "../voice/recording-transcribe.js";
import { transcribeAudio } from "../voice/stt-client.js";

const log = createLogger("video-read");

/** dài hơn ngần này ⇒ từ chối thân thiện, gợi ý gửi đoạn cắt */
export const VIDEO_HARD_MAX_SEC = 30 * 60;
/** ngắn hơn / bằng ngần này ⇒ tự đọc; dài hơn ⇒ hỏi trước */
export const VIDEO_AUTO_MAX_SEC = 3 * 60;
export const VIDEO_MAX_FRAMES = 8;
/** ít nhất một khung hình mỗi cửa sổ này (giây) */
export const VIDEO_FRAME_WINDOW_SEC = 30;
/** đoạn tiếng 60 s ⇒ mốc [m:ss] của lời đủ mịn để ghép với khung hình */
export const VIDEO_SPEECH_SEGMENT_SEC = 60;
const SCENE_THRESHOLD = 0.3;
const PROBE_TIMEOUT_MS = 20_000;
const SCENE_TIMEOUT_MS = 180_000;
const FRAME_TIMEOUT_MS = 30_000;
const LINE_MAX_CHARS = 1200;

export type VideoTimelineItem = { at: string /* m:ss */; kind: "speech" | "frame"; text: string };
export type VideoRead = {
  status: "full" | "partial" | "failed" | "skipped";
  reason?: string;
  durationSec: number;
  timeline: VideoTimelineItem[];
  markdown: string;
  units: { video_minute: number; ocr_page: number };
  frames: number;
};

export type VideoReadIdentity = { tenantId: number; accountId: string; threadId?: string; turnId?: number };

export type VideoReadInput = {
  data: Buffer;
  fileName: string;
  identity?: VideoReadIdentity;
  maxAutoSec?: number;
  /** chủ đã đồng ý đọc video dài hơn `maxAutoSec` (vẫn không quá 30 phút) */
  confirmed?: boolean;
  /** nguồn STT của số (agent profile); thiếu ⇒ bỏ phần tiếng (partial "stt_unavailable") trừ khi `deps.transcribe` có */
  scope?: ProviderScope;
};

export type VideoProbe = { durationSec: number; hasAudio: boolean };
/** chạy một lệnh ngoài (ffmpeg / ffprobe), trả stdout; lỗi ⇒ throw */
export type VideoExec = (cmd: "ffmpeg" | "ffprobe", args: string[], opts: { timeoutMs: number; cwd?: string }) => Promise<string>;

export type VideoReadDeps = {
  exec?: VideoExec;
  /** thời lượng + có tiếng; null = không đọc được */
  probe?: (inFile: string, exec: VideoExec) => Promise<VideoProbe | null>;
  /** tách tiếng + cắt đoạn (mặc định `splitRecording` của ghi âm); null = lỗi */
  split?: (data: Buffer, ext: string, segmentSec: number) => Promise<Buffer[] | null>;
  /** chuyển chữ MỘT đoạn tiếng; mặc định STT của `scope` */
  transcribe?: (audio: Buffer, fileName: string) => Promise<string>;
  /** mốc đổi cảnh (giây); null = lỗi */
  scenes?: (inFile: string, dir: string, exec: VideoExec) => Promise<number[] | null>;
  /** lấy một khung JPEG tại `atSec`; null = lỗi */
  frameAt?: (inFile: string, dir: string, atSec: number, index: number, exec: VideoExec) => Promise<Buffer | null>;
  /** đọc chữ / tả một khung; `byModel` = đã gọi model (đếm ocr_page); null = lỗi */
  readFrame?: (jpeg: Buffer, atSec: number, identity?: VideoReadIdentity) => Promise<{ text: string; byModel: boolean } | null>;
  meter?: typeof meterTool;
};

// ── lệnh ngoài mặc định ───────────────────────────────────────────────────────────────────────────────────────────────────
const defaultExec: VideoExec = (cmd, args, opts) =>
  new Promise((resolve, reject) => {
    const full = cmd === "ffmpeg" ? ["-hide_banner", "-loglevel", "error", "-y", ...args] : args;
    execFile(cmd, full, { timeout: opts.timeoutMs, cwd: opts.cwd, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${cmd}: ${(stderr || err.message).toString().slice(0, 300)}`));
      else resolve(stdout.toString());
    });
  });

/** ffprobe JSON ⇒ {durationSec, hasAudio} (pure, export cho test) */
export function bizcityParseProbe(stdout: string): VideoProbe | null {
  try {
    const j = JSON.parse(stdout) as { format?: { duration?: unknown }; streams?: { codec_type?: unknown }[] };
    const d = Number(j.format?.duration);
    if (!Number.isFinite(d) || d <= 0) return null;
    return { durationSec: d, hasAudio: (j.streams ?? []).some((s) => s?.codec_type === "audio") };
  } catch {
    return null;
  }
}

const defaultProbe = async (inFile: string, exec: VideoExec): Promise<VideoProbe | null> =>
  bizcityParseProbe(await exec("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", inFile], { timeoutMs: PROBE_TIMEOUT_MS }));

/** dòng `pts_time:12.34` của filter metadata=print ⇒ mốc giây (pure) */
export function bizcityParseSceneTimes(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/pts_time:([0-9]+(?:\.[0-9]+)?)/g)) {
    const t = Number(m[1]);
    if (Number.isFinite(t)) out.push(t);
  }
  return out;
}

// thu nhỏ trước khi đo cảnh cho nhanh; metadata ghi ra tệp tương đối (cwd = thư mục tạm) để khỏi thoát ký tự đường dẫn trong filtergraph
const defaultScenes = async (inFile: string, dir: string, exec: VideoExec): Promise<number[] | null> => {
  await exec("ffmpeg", ["-i", inFile, "-an", "-vf", `scale=320:-2,select='gt(scene,${SCENE_THRESHOLD})',metadata=print:file=scenes.txt`, "-f", "null", "-"], { timeoutMs: SCENE_TIMEOUT_MS, cwd: dir });
  return bizcityParseSceneTimes(await readFile(path.join(dir, "scenes.txt"), "utf8").catch(() => ""));
};

const defaultFrameAt = async (inFile: string, dir: string, atSec: number, index: number, exec: VideoExec): Promise<Buffer | null> => {
  const out = path.join(dir, `frame${String(index).padStart(2, "0")}.jpg`);
  await exec("ffmpeg", ["-ss", atSec.toFixed(2), "-i", inFile, "-frames:v", "1", "-vf", "scale='min(1280,iw)':-2", "-q:v", "3", out], { timeoutMs: FRAME_TIMEOUT_MS });
  const b = await readFile(out);
  return b.length > 0 ? b : null;
};

const NO_TEXT = "[NO_TEXT_DETECTED]";

/** Khung hình: op OCR của cổng (tenant > 0 và cổng sẵn sàng) ⇒ không ra chữ thì sidecar mô tả ảnh. Không throw. */
const defaultReadFrame = async (jpeg: Buffer, _atSec: number, identity?: VideoReadIdentity): Promise<{ text: string; byModel: boolean } | null> => {
  const b64 = jpeg.toString("base64");
  let modelCalled = false;
  if (identity && identity.tenantId > 0) {
    try {
      const v = await import("../llm-gateway/ops/vision.js");
      if (v.ocrReady()) {
        const input = v.validateOcr({ image_b64: b64, mime: "image/jpeg", lang: "vi", prompt_hint: "Khung hình cắt từ video (slide, bảng giá, chữ trên màn hình)." });
        const r = await v.runOcr(input, { keyId: identity.tenantId, caller: "video_read", idempotencyKey: "", strict: false });
        modelCalled = true;
        const text = r.status === 200 ? String((r.body as { text?: unknown }).text ?? "").trim() : "";
        if (text && text !== NO_TEXT) return { text, byModel: true };
        if (r.status !== 200) log.warn({ tenantId: identity.tenantId, status: r.status }, "OCR khung hình video lỗi - thử sidecar");
      }
    } catch (err) {
      log.warn({ error: err instanceof Error ? err.message : String(err) }, "OCR khung hình video lỗi - thử sidecar");
    }
  }
  const { describeImage } = await import("../agent/vision-sidecar.js");
  const d = await describeImage({ base64: b64, mediaType: "image/jpeg" }, undefined, identity ? { tenantId: identity.tenantId, accountId: identity.accountId, turnId: identity.turnId } : undefined);
  if (d) return { text: d, byModel: true };
  // OCR đã chạy mà khung không có chữ, sidecar không có ⇒ khung trống hợp lệ (không phải lỗi)
  return modelCalled ? { text: "", byModel: true } : null;
};

/** STT mặc định theo `scope` - cùng cổng với ghi âm (`transcribeRecording`): STT bật · gói có `stt` · có nhà cung cấp */
function defaultTranscribe(scope: ProviderScope | undefined): ((audio: Buffer, fileName: string) => Promise<string>) | { error: string } {
  if (!scope) return { error: "stt_unavailable" };
  if (!scope.agent.sttEnabled) return { error: "stt_off" };
  const capOk = scope.tenantId <= 0 || decideCapability(peekSnapshot(scope.tenantId), "stt", new Date()).ok;
  const resolved = capOk ? resolveStt(scope) : ({ ok: false } as const);
  if (!resolved.ok) return { error: "stt_unavailable" };
  const cfg = resolved.settings;
  return (audio, fileName) => transcribeAudio(audio, fileName, cfg);
}

// ── phần thuần ────────────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * Mốc lấy khung (pure): mốc đổi cảnh + mỗi cửa sổ 30 s chưa có mốc nào ⇒ thêm điểm giữa cửa sổ; gộp mốc gần nhau (< 2 s);
 * quá `cap` ⇒ rải đều theo thứ tự (giữ đầu + cuối).
 */
export function bizcityPickFrameTimes(sceneTimes: number[], durationSec: number, cap = VIDEO_MAX_FRAMES, windowSec = VIDEO_FRAME_WINDOW_SEC): number[] {
  if (!(durationSec > 0) || cap <= 0) return [];
  const last = Math.max(0, durationSec - 0.5);
  const inRange = sceneTimes.filter((t) => Number.isFinite(t) && t >= 0 && t <= last);
  const windows = Math.max(1, Math.ceil(durationSec / windowSec));
  const all = [...inRange];
  for (let k = 0; k < windows; k++) {
    const a = k * windowSec;
    const b = Math.min(durationSec, a + windowSec);
    if (!inRange.some((t) => t >= a && t < b)) all.push(Math.min(last, (a + b) / 2));
  }
  all.sort((x, y) => x - y);
  const merged: number[] = [];
  for (const t of all) if (merged.length === 0 || t - merged[merged.length - 1]! >= 2) merged.push(Math.round(t * 100) / 100);
  if (merged.length <= cap) return merged;
  if (cap === 1) return [merged[0]!];
  const picked: number[] = [];
  for (let i = 0; i < cap; i++) picked.push(merged[Math.round((i * (merged.length - 1)) / (cap - 1))]!);
  return [...new Set(picked)];
}

type Timed = { sec: number; kind: "speech" | "frame"; text: string };

const oneLine = (s: string): string => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > LINE_MAX_CHARS ? `${t.slice(0, LINE_MAX_CHARS)}…` : t;
};

/** Ghép dòng thời gian (pure): theo giây tăng dần; cùng mốc ⇒ lời trước hình; bỏ dòng rỗng */
export function bizcityMergeTimeline(items: Timed[]): VideoTimelineItem[] {
  return items
    .map((x) => ({ ...x, text: oneLine(x.text) }))
    .filter((x) => x.text)
    .sort((a, b) => a.sec - b.sec || (a.kind === b.kind ? 0 : a.kind === "speech" ? -1 : 1))
    .map((x) => ({ at: clockOf(x.sec), kind: x.kind, text: x.text }));
}

/** Markdown (pure): "## Nội dung" + `[m:ss] (lời|hình) …`; đọc dở ⇒ thêm một dòng ghi chú phần chưa đọc */
export function bizcityVideoMarkdown(timeline: VideoTimelineItem[], note?: string): string {
  const lines = timeline.map((t) => `[${t.at}] (${t.kind === "speech" ? "lời" : "hình"}) ${t.text}`);
  const body = lines.length > 0 ? lines.join("\n") : "_(Video không có lời và không có chữ / hình đọc được.)_";
  return `## Nội dung\n\n${body}${note ? `\n\n> ${note}` : ""}`;
}

const REASON_TEXT: Record<string, string> = {
  stt_off: "phần tiếng (chuyển giọng nói thành chữ đang tắt)",
  stt_unavailable: "phần tiếng (chưa có dịch vụ chuyển giọng nói thành chữ)",
  audio_split_failed: "phần tiếng (không tách được tiếng)",
  speech_failed: "một số đoạn tiếng",
  frames_failed: "một số khung hình",
};

function noteOf(reasons: string[]): string | undefined {
  if (reasons.length === 0) return undefined;
  return `Chưa đọc được: ${reasons.map((r) => REASON_TEXT[r.split(":")[0]!] ?? r).join(" · ")}.`;
}

function extOf(fileName: string): string {
  const m = /\.([a-z0-9]{1,8})$/i.exec(fileName.trim());
  return m ? m[1]!.toLowerCase() : "mp4";
}

const emptyRead = (status: VideoRead["status"], reason: string, durationSec: number): VideoRead => ({
  status,
  reason,
  durationSec,
  timeline: [],
  markdown: "",
  units: { video_minute: 0, ocr_page: 0 },
  frames: 0,
});

/**
 * Đọc hiểu một video. Không throw: lỗi từng bước ⇒ "partial" (có `reason`), không đọc được gì ⇒ "failed",
 * quá dài / cần hỏi ⇒ "skipped" (không tính phí). Tệp tạm luôn dọn.
 */
export async function bizcityReadVideo(input: VideoReadInput, deps: VideoReadDeps = {}): Promise<VideoRead> {
  const exec = deps.exec ?? defaultExec;
  const ext = extOf(input.fileName);
  let dir: string | undefined;
  let done: VideoRead | undefined; // đã đọc xong - ghi sổ lỗi sau đó vẫn trả kết quả này
  try {
    dir = await mkdtemp(path.join(tmpdir(), "vid-"));
    const inFile = path.join(dir, `in.${ext}`);
    await writeFile(inFile, input.data);

    // 1. thời lượng
    let probe: VideoProbe | null = null;
    try {
      probe = await (deps.probe ?? defaultProbe)(inFile, exec);
    } catch (err) {
      log.warn({ reason: "probe_failed", error: err instanceof Error ? err.message : String(err) }, "ffprobe không đọc được video - thử hộp mvhd");
    }
    if (!probe) {
      const d = recordingDuration(input.data, "m4a"); // mp4/mov/3gp cùng hộp `mvhd`
      if (d.exact) probe = { durationSec: d.sec, hasAudio: true };
    }
    if (!probe) {
      log.warn({ reason: "probe_failed", fileName: input.fileName }, "Không đọc được thời lượng video");
      return emptyRead("failed", "probe_failed", 0);
    }
    const durationSec = probe.durationSec;

    // 2. trần thời lượng
    if (durationSec > VIDEO_HARD_MAX_SEC) return emptyRead("skipped", "too_long", durationSec);
    if (durationSec > (input.maxAutoSec ?? VIDEO_AUTO_MAX_SEC) && input.confirmed !== true) return emptyRead("skipped", "needs_confirm", durationSec);

    const work = async (): Promise<VideoRead> => {
      const reasons: string[] = [];
      const items: Timed[] = [];
      let speechOk = 0;

      // 3. tiếng
      if (probe!.hasAudio) {
        const tr = deps.transcribe ?? defaultTranscribe(input.scope);
        if (typeof tr !== "function") {
          reasons.push(tr.error);
        } else {
          let parts: Buffer[] | null = null;
          try {
            parts = await (deps.split ?? ((d, e, s) => splitRecording(d, e, s)))(input.data, ext, VIDEO_SPEECH_SEGMENT_SEC);
          } catch {
            parts = null;
          }
          if (!parts) {
            reasons.push("audio_split_failed");
            log.warn({ reason: "audio_split_failed", fileName: input.fileName }, "Không tách được tiếng của video");
          } else {
            let failed = 0;
            for (const [i, part] of parts.entries()) {
              try {
                const t = (await tr(part, `video-part${String(i).padStart(3, "0")}.m4a`)).trim();
                if (t) items.push({ sec: i * VIDEO_SPEECH_SEGMENT_SEC, kind: "speech", text: t });
                speechOk++;
              } catch (err) {
                failed++;
                log.warn({ reason: "speech_failed", segment: i, error: err instanceof Error ? err.message : String(err) }, "Lỗi chuyển chữ một đoạn tiếng video");
              }
            }
            if (failed > 0) reasons.push(`speech_failed:${failed}`);
          }
        }
      }

      // 4. khung hình
      let scenes: number[] = [];
      try {
        scenes = (await (deps.scenes ?? defaultScenes)(inFile, dir!, exec)) ?? [];
      } catch (err) {
        // không đo được cảnh vẫn còn khung theo cửa sổ 30 s - không tính là đọc dở
        log.warn({ reason: "scene_detect_failed", error: err instanceof Error ? err.message : String(err) }, "Không đo được đổi cảnh - lấy khung theo cửa sổ 30 s");
      }
      const times = bizcityPickFrameTimes(scenes, durationSec);
      let framesRead = 0;
      let ocrPages = 0;
      let framesFailed = 0;
      for (const [i, at] of times.entries()) {
        try {
          const jpeg = await (deps.frameAt ?? defaultFrameAt)(inFile, dir!, at, i, exec);
          if (!jpeg) throw new Error("empty_frame");
          const r = await (deps.readFrame ?? defaultReadFrame)(jpeg, at, input.identity);
          if (!r) throw new Error("frame_unread");
          framesRead++;
          if (r.byModel) ocrPages++;
          if (r.text.trim()) items.push({ sec: at, kind: "frame", text: r.text });
        } catch (err) {
          framesFailed++;
          log.warn({ reason: "frame_failed", at, error: err instanceof Error ? err.message : String(err) }, "Không đọc được một khung hình video");
        }
      }
      if (framesFailed > 0) reasons.push(`frames_failed:${framesFailed}`);

      // 5. ghép
      const timeline = bizcityMergeTimeline(items);
      const anything = speechOk > 0 || framesRead > 0;
      const status: VideoRead["status"] = !anything ? "failed" : reasons.length > 0 ? "partial" : "full";
      const minutes = status === "failed" ? 0 : Math.ceil(durationSec / 60);
      if (status !== "full") log.warn({ reason: reasons.join(",") || "nothing_read", fileName: input.fileName, status }, "Đọc video chưa trọn");
      return {
        status,
        ...(reasons.length > 0 || status === "failed" ? { reason: reasons.join(",") || "nothing_read" } : {}),
        durationSec,
        timeline,
        markdown: status === "failed" ? "" : bizcityVideoMarkdown(timeline, noteOf(reasons)),
        units: { video_minute: minutes, ocr_page: ocrPages },
        frames: framesRead,
      };
    };
    const workOnce = async (): Promise<VideoRead> => (done = await work());

    const id = input.identity;
    if (!id || !id.accountId) return await workOnce();
    return await (deps.meter ?? meterTool)(
      {
        tenantId: id.tenantId,
        accountId: id.accountId,
        threadId: id.threadId,
        turnId: id.turnId,
        callId: `video-${createHash("sha1").update(input.data).digest("hex").slice(0, 12)}`,
        tool: "video_read",
        provider: "cell",
        unit: "minute",
      },
      async () => {
        const v = await workOnce();
        return { value: v, units: v.units.video_minute, providerCostUsd: null };
      },
    );
  } catch (err) {
    if (done) {
      log.warn({ reason: "video_meter_failed", error: err instanceof Error ? err.message : String(err) }, "Ghi sổ video_read lỗi - vẫn trả kết quả đã đọc");
      return done;
    }
    log.warn({ reason: "video_read_failed", error: err instanceof Error ? err.message : String(err) }, "Đọc video lỗi");
    return emptyRead("failed", "video_read_failed", 0);
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
