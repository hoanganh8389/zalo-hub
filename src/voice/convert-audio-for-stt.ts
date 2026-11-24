/**
 * Voice Zalo là AAC "thô" (ADTS, đuôi .aac). Whisper/OpenAI chỉ nhận flac/m4a/mp3/mp4/mpeg/mpga/oga/ogg/wav/webm và đọc
 * theo NỘI DUNG: đổi đuôi .aac thành .m4a vẫn `HTTP 400 Invalid file format` (log thật 2026-10-14). Cách đúng là chạy ffmpeg
 * (có trong image, xem Dockerfile): thử bọc nguyên khung AAC vào m4a (`-c copy`, không mất chất lượng), không được thì mã
 * hoá lại sang wav 16 kHz mono. Dùng FILE TẠM, không dùng pipe: container mp4 cần tua lại để ghi moov.
 *
 * Không throw: không có ffmpeg / ffmpeg lỗi ⇒ trả null, caller gửi nguyên file gốc như cũ (bot vẫn trả lời "lỗi phiên âm").
 * `exec` tiêm được để test không chạm ffmpeg thật.
 */
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const FFMPEG_TIMEOUT_MS = 30_000;

export type FfmpegExec = (args: string[]) => Promise<void>;

const chayFfmpeg: FfmpegExec = (args) =>
  new Promise((resolve, reject) => {
    execFile("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { timeout: FFMPEG_TIMEOUT_MS }, (err, _stdout, stderr) => {
      if (err) reject(new Error(`ffmpeg: ${(stderr || err.message).toString().slice(0, 300)}`));
      else resolve();
    });
  });

export type ConvertedAudio = { data: Buffer; ext: "m4a" | "wav"; via: "copy" | "reencode" };

export async function convertAacForStt(input: Buffer, exec: FfmpegExec = chayFfmpeg): Promise<ConvertedAudio | null> {
  let dir: string | undefined;
  try {
    dir = await mkdtemp(path.join(tmpdir(), "stt-"));
    const inFile = path.join(dir, "in.aac");
    await writeFile(inFile, input);

    const m4a = path.join(dir, "out.m4a");
    try {
      await exec(["-i", inFile, "-c", "copy", m4a]);
      const data = await readFile(m4a);
      if (data.length > 0) return { data, ext: "m4a", via: "copy" };
    } catch {
      // bọc không được (ví dụ ADTS lạ) - rơi xuống mã hoá lại
    }

    const wav = path.join(dir, "out.wav");
    await exec(["-i", inFile, "-ac", "1", "-ar", "16000", wav]);
    const data = await readFile(wav);
    return data.length > 0 ? { data, ext: "wav", via: "reencode" } : null;
  } catch {
    return null;
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
