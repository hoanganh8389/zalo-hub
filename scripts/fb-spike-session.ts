// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 spike — kho phiên của máy thử: cookie + trạng thái thiết bị E2EE,
// mã hoá AES-256-GCM bằng khoá suy từ cụm mật mã người chạy gõ (scrypt). Không lưu mật khẩu Facebook.
// Bản thật trong Cell (Z2) dùng khoá tenant (config/tenant-cipher.ts), không dùng file này.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface SpikeSession {
  uid: string;
  cookies: Record<string, string>;
  nativeSession?: unknown;
  deviceData?: string;
  savedAt: string;
}

function khoa(passphrase: string, salt: Buffer): Buffer {
  return crypto.scryptSync(passphrase, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}

export function ghiPhien(file: string, s: SpikeSession, passphrase: string): void {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", khoa(passphrase, salt), iv);
  const ct = Buffer.concat([c.update(JSON.stringify(s), "utf8"), c.final()]);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, Buffer.concat([Buffer.from("FBS1"), salt, iv, c.getAuthTag(), ct]), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function docPhien(file: string, passphrase: string): SpikeSession {
  const b = fs.readFileSync(file);
  if (b.subarray(0, 4).toString() !== "FBS1") throw new Error("file phiên không đúng định dạng");
  const salt = b.subarray(4, 20), iv = b.subarray(20, 32), tag = b.subarray(32, 48);
  const d = crypto.createDecipheriv("aes-256-gcm", khoa(passphrase, salt), iv);
  d.setAuthTag(tag);
  try {
    return JSON.parse(Buffer.concat([d.update(b.subarray(48)), d.final()]).toString("utf8")) as SpikeSession;
  } catch {
    throw new Error("sai cụm mật mã hoặc file phiên hỏng");
  }
}

/** Hỏi một dòng; `an = true` thì không hiện ký tự gõ (mật khẩu, cụm mật mã). */
export function hoi(cauHoi: string, an = false): Promise<string> {
  return new Promise((resolve) => {
    process.stdout.write(cauHoi);
    const stdin = process.stdin;
    if (!an || !stdin.isTTY) {
      const onData = (d: Buffer) => { stdin.off("data", onData); stdin.pause(); resolve(d.toString("utf8").replace(/\r?\n$/, "")); };
      stdin.resume();
      stdin.on("data", onData);
      return;
    }
    let s = "";
    stdin.setRawMode(true);
    stdin.resume();
    const onData = (d: Buffer) => {
      for (const ch of d.toString("utf8")) {
        if (ch === "\r" || ch === "\n") { stdin.setRawMode(false); stdin.pause(); stdin.off("data", onData); process.stdout.write("\n"); resolve(s); return; }
        if (ch === "\u0003") { stdin.setRawMode(false); process.exit(130); }
        if (ch === "\u007f" || ch === "\b") s = s.slice(0, -1);
        else s += ch;
      }
    };
    stdin.on("data", onData);
  });
}

/** RAM (MB) của một pid — S6. Windows: tasklist; Linux: /proc. */
export function ramMb(pid: number): number | null {
  try {
    if (process.platform === "linux") {
      const m = fs.readFileSync(`/proc/${pid}/status`, "utf8").match(/VmRSS:\s+(\d+)/);
      return m ? Math.round(Number(m[1]) / 1024) : null;
    }
    if (process.platform === "win32") {
      const out = execFileSync("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8" });
      const kb = out.split('","')[4]?.replace(/[^\d]/g, "");
      return kb ? Math.round(Number(kb) / 1024) : null;
    }
  } catch { /* tiến trình đã thoát */ }
  return null;
}
