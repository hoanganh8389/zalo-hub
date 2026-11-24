/**
 * Bizcity Central Brain - chuyển chữ TỆP ghi âm (cuộc họp, ghi âm dài) theo đoạn (PHASE-0.121 S121-M1).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-18 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M1 (doc 80 §3, Q121-31) — tệp .m4a/.mp3/… chủ gửi trước đây bị trả "định dạng chưa hỗ trợ đọc"
//
// Tin THOẠI Zalo (vài chục giây) đã có đường riêng (`transcribeBatchVoice`). Tệp ghi âm thì dài: một lần gọi STT có trần 60 giây và
// dịch vụ kiểu OpenAI nhận ≤ 25 MB, nên ffmpeg cắt thành đoạn 10 phút (mono 16 kHz, AAC 32 kbps ≈ 2,4 MB/đoạn) rồi chuyển chữ lần lượt.
// Độ dài đọc từ chính tệp (mp4/m4a: hộp `mvhd`; wav: byte rate; mp3: khung đầu) - không có ⇒ ước theo dung lượng (ghi rõ "khoảng").
// Q121-31: phí STT tính ở cell (tool_usage, đơn vị giây); dài hơn 60 phút ⇒ hỏi chủ trước (tool `transcribe_recording` cần confirm_long).
import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { resolveStt, type ProviderScope } from "../brain-core/providers/registry.js";
import { decideCapability } from "../brain-core/entitlement/capability.js";
import { peekSnapshot } from "../brain-core/entitlement/store.js";
import { meterTool } from "../brain-core/usage/tool-usage.js";
import { createLogger } from "../shared/logger.js";
import { transcribeAudio, type SttConfig } from "./stt-client.js";

const log = createLogger("recording-transcribe");

/** đuôi tệp coi là GHI ÂM (không phải tài liệu) */
export const RECORDING_EXTS: ReadonlySet<string> = new Set(["m4a", "mp3", "wav", "aac", "ogg", "oga", "opus", "amr", "flac", "wma", "3gp"]);
/** ngắn hơn ngần này thì chuyển chữ ngay khi nhận tệp (như tin thoại) */
export const RECORDING_AUTO_MAX_SEC = 5 * 60;
/** dài hơn ngần này thì phải hỏi chủ trước (Q121-31) */
export const RECORDING_CONFIRM_SEC = 60 * 60;
/** trần cứng một lần chuyển chữ (3 giờ) */
export const RECORDING_HARD_MAX_SEC = 3 * 60 * 60;
export const RECORDING_SEGMENT_SEC = 600;
const SEGMENT_TIMEOUT_MS = 180_000;

export function isRecordingExtension(ext: string): boolean {
  return RECORDING_EXTS.has(ext.toLowerCase());
}

/** "m:ss" / "h:mm:ss" (pure) */
export function clockOf(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

function mp4DurationSec(b: Buffer): number | null {
  // "mvhd" · version(1) flags(3) · v0: creation(4) modification(4) timescale(4) duration(4) · v1: creation(8) modification(8) timescale(4) duration(8)
  const i = b.indexOf("mvhd");
  if (i < 0 || i + 24 > b.length) return null;
  if (b[i + 4] === 1) {
    if (i + 36 > b.length) return null;
    const ts = b.readUInt32BE(i + 24);
    return ts > 0 ? Number(b.readBigUInt64BE(i + 28)) / ts : null;
  }
  const ts = b.readUInt32BE(i + 16);
  return ts > 0 ? b.readUInt32BE(i + 20) / ts : null;
}

function wavDurationSec(b: Buffer): number | null {
  if (b.length < 44 || b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WAVE") return null;
  const byteRate = b.readUInt32LE(28);
  return byteRate > 0 ? (b.length - 44) / byteRate : null;
}

const MP3_KBPS_V1L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const MP3_KBPS_V2L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];

function mp3DurationSec(b: Buffer): number | null {
  let off = 0;
  if (b.toString("ascii", 0, 3) === "ID3" && b.length > 10) off = 10 + ((b[6]! & 0x7f) << 21 | (b[7]! & 0x7f) << 14 | (b[8]! & 0x7f) << 7 | (b[9]! & 0x7f));
  for (let i = off; i < Math.min(b.length - 4, off + 64 * 1024); i++) {
    if (b[i] !== 0xff || (b[i + 1]! & 0xe0) !== 0xe0) continue;
    const version = (b[i + 1]! >> 3) & 0x03; // 3 = MPEG1
    const layer = (b[i + 1]! >> 1) & 0x03; // 1 = Layer III
    if (layer !== 1) continue;
    const kbps = (version === 3 ? MP3_KBPS_V1L3 : MP3_KBPS_V2L3)[(b[i + 2]! >> 4) & 0x0f] ?? 0;
    if (kbps > 0) return ((b.length - i) * 8) / (kbps * 1000);
  }
  return null;
}

/**
 * Độ dài ghi âm (pure): `exact` = đọc từ tiêu đề tệp; không đọc được ⇒ ước theo dung lượng ở 64 kbps (`exact:false`, nói "khoảng").
 */
export function recordingDuration(data: Buffer, ext: string): { sec: number; exact: boolean } {
  const e = ext.toLowerCase();
  const d = e === "m4a" || e === "3gp" ? mp4DurationSec(data) : e === "wav" ? wavDurationSec(data) : e === "mp3" ? mp3DurationSec(data) : null;
  if (d !== null && Number.isFinite(d) && d > 0) return { sec: d, exact: true };
  return { sec: data.length / 8000, exact: false };
}

export type FfmpegRun = (args: string[], timeoutMs: number) => Promise<void>;
const runFfmpeg: FfmpegRun = (args, timeoutMs) =>
  new Promise((resolve, reject) => {
    execFile("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { timeout: timeoutMs }, (err, _o, stderr) => {
      if (err) reject(new Error(`ffmpeg: ${(stderr || err.message).toString().slice(0, 300)}`));
      else resolve();
    });
  });

/** Cắt + mã hoá lại thành các đoạn m4a nhỏ, đúng thứ tự. null = ffmpeg không có / lỗi. */
export async function splitRecording(data: Buffer, ext: string, segmentSec = RECORDING_SEGMENT_SEC, run: FfmpegRun = runFfmpeg): Promise<Buffer[] | null> {
  let dir: string | undefined;
  try {
    dir = await mkdtemp(path.join(tmpdir(), "rec-"));
    const inFile = path.join(dir, `in.${ext.replace(/[^a-z0-9]/gi, "") || "bin"}`);
    await writeFile(inFile, data);
    await run(["-i", inFile, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "aac", "-b:a", "32k", "-f", "segment", "-segment_time", String(segmentSec), "-reset_timestamps", "1", path.join(dir, "seg%03d.m4a")], SEGMENT_TIMEOUT_MS);
    const names = (await readdir(dir)).filter((n) => /^seg\d{3}\.m4a$/.test(n)).sort();
    const out: Buffer[] = [];
    for (const n of names) {
      const b = await readFile(path.join(dir, n));
      if (b.length > 0) out.push(b);
    }
    return out.length > 0 ? out : null;
  } catch (err) {
    log.warn({ error: err instanceof Error ? err.message : String(err) }, "Không cắt được tệp ghi âm (ffmpeg)");
    return null;
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export type RecordingTranscript =
  | { ok: true; text: string; sec: number; exact: boolean; segments: number; failedSegments: number }
  | { ok: false; code: "stt_off" | "stt_unavailable" | "too_long" | "split_failed" | "empty"; message: string; sec: number };

export type RecordingDeps = {
  split?: typeof splitRecording;
  transcribe?: (audio: Buffer, filename: string, cfg: SttConfig) => Promise<string>;
};

/**
 * Chuyển chữ một tệp ghi âm theo đoạn 10 phút; mỗi đoạn mở bằng mốc "[m:ss]". Đoạn lỗi ⇒ ghi "[m:ss - đoạn này chưa nghe được]",
 * không bỏ cả tệp. Phí: một dòng tool_usage `stt`, đơn vị giây = độ dài tệp. Không throw.
 */
export async function transcribeRecording(
  scope: ProviderScope,
  input: { data: Buffer; fileName: string; ext: string },
  identity: { accountId: string; threadId?: string; turnId?: number; callId: string },
  deps: RecordingDeps = {},
): Promise<RecordingTranscript> {
  const dur = recordingDuration(input.data, input.ext);
  if (!scope.agent.sttEnabled) return { ok: false, code: "stt_off", message: "Tính năng chuyển giọng nói thành chữ (STT) đang TẮT cho trợ lý này.", sec: dur.sec };
  const capOk = scope.tenantId <= 0 || decideCapability(peekSnapshot(scope.tenantId), "stt", new Date()).ok;
  const resolved = capOk ? resolveStt(scope) : ({ ok: false } as const);
  if (!resolved.ok) return { ok: false, code: "stt_unavailable", message: "Chưa có dịch vụ chuyển giọng nói thành chữ cho số này (gói chưa có hoặc chưa cấu hình).", sec: dur.sec };
  if (dur.sec > RECORDING_HARD_MAX_SEC) return { ok: false, code: "too_long", message: `Ghi âm khoảng ${clockOf(dur.sec)} - dài quá 3 giờ, cắt nhỏ rồi gửi lại.`, sec: dur.sec };
  const parts = await (deps.split ?? splitRecording)(input.data, input.ext);
  if (!parts) return { ok: false, code: "split_failed", message: "Không cắt được tệp ghi âm để chuyển chữ (định dạng lạ hoặc tệp hỏng).", sec: dur.sec };
  const cfg = resolved.settings;
  const tr = deps.transcribe ?? ((a: Buffer, f: string, c: SttConfig) => transcribeAudio(a, f, c));
  const run = async () => {
    const lines: string[] = [];
    let failed = 0;
    for (const [i, part] of parts.entries()) {
      const mark = clockOf(i * RECORDING_SEGMENT_SEC);
      try {
        const t = (await tr(part, `part${String(i).padStart(3, "0")}.m4a`, cfg)).trim();
        lines.push(t ? `[${mark}] ${t}` : `[${mark} - đoạn này không nghe rõ]`);
        if (!t) failed++;
      } catch (err) {
        failed++;
        lines.push(`[${mark} - đoạn này chưa nghe được]`);
        log.warn({ accountId: identity.accountId, segment: i, error: err instanceof Error ? err.message : String(err) }, "Lỗi chuyển chữ một đoạn ghi âm");
      }
    }
    return { text: lines.join("\n"), failed };
  };
  const r = await meterTool(
    { tenantId: scope.tenantId, accountId: identity.accountId, threadId: identity.threadId, turnId: identity.turnId, callId: identity.callId, tool: "stt", provider: "openai-compatible", model: cfg.model, unit: "second" },
    async () => {
      const v = await run();
      return { value: v, units: Math.round(dur.sec), providerCostUsd: null };
    },
  );
  if (r.failed >= parts.length) return { ok: false, code: "empty", message: "Không nghe được đoạn nào trong ghi âm.", sec: dur.sec };
  log.info({ accountId: identity.accountId, sec: Math.round(dur.sec), segments: parts.length, failed: r.failed }, "Đã chuyển chữ tệp ghi âm");
  return { ok: true, text: r.text, sec: dur.sec, exact: dur.exact, segments: parts.length, failedSegments: r.failed };
}
