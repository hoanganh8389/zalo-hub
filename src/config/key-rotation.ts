import fs from "node:fs";
import path from "node:path";
import { getDb, nowIso } from "../db/index.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";
import { credentialsPath, readCredentialsBlob, saveCredentials, type StoredCredentials } from "../zalo/zalo-credential-store.js";
import { dataDir, env } from "./env.js";
import { decryptWith, encryptWith } from "./secret-cipher-core.js";
import { tenantKeyHex } from "./tenant-cipher.js";

/**
 * Xoay khoá mã hoá (1c-1): mã hoá lại MỌI thứ đang khoá bằng khoá CŨ
 * (`CREDENTIALS_ENCRYPTION_KEY_PREVIOUS`) sang khoá MỚI (`CREDENTIALS_ENCRYPTION_KEY`):
 *   - `data/accounts/<id>/credentials.enc` (cookie Zalo) - khoá theo tenant
 *     (HKDF từ khoá gốc, `tenant-cipher.ts`; tenant 0 = khoá gốc).
 *   - cột bí mật trong `agents` (model_api_key, apify_token, tts/music/video/stt
 *     _api_key) và mọi giá trị trong `runtime_settings` - các store này dùng
 *     `encryptSecret` = khoá gốc (tương đương tenant 0).
 *
 * Nhận diện bằng CHÍNH phép giải mã (AES-GCM có auth tag): giá trị mở được
 * bằng khoá mới ⇒ đã hiện hành; chỉ mở được bằng khoá cũ ⇒ cần xoay; không mở
 * được bằng cả hai ⇒ không phải bí mật đã mã hoá (chuỗi thường trong
 * runtime_settings, cookie hỏng…) ⇒ bỏ qua và đếm riêng để người vận hành thấy.
 * Nhờ vậy không cần danh sách khoá "bí mật" nào - thêm khoá mới sau này vẫn xoay
 * đủ.
 *
 * Mặc định dry-run; `apply=true` mới ghi. Ghi từng dòng/từng file (không giao
 * dịch bao trùm) - chạy lại giữa chừng an toàn vì mỗi giá trị đã xoay được
 * nhận là "hiện hành" ở lần sau.
 */

export const AGENT_SECRET_COLUMNS = ["model_api_key", "apify_token", "tts_api_key", "music_api_key", "video_api_key", "stt_api_key"] as const;

export type RotateCounts = { scanned: number; current: number; rotated: number; skipped: number };

export type RotateReport = {
  apply: boolean;
  agents: RotateCounts;
  settings: RotateCounts;
  credentials: RotateCounts;
  /** Chi tiết dòng bị bỏ qua (không mở được bằng khoá nào) - để vận hành soát */
  skippedDetails: string[];
};

export type RotateOptions = {
  apply: boolean;
  /** hex 64 - mặc định env.CREDENTIALS_ENCRYPTION_KEY_PREVIOUS */
  previousKeyHex?: string;
  /** hex 64 - mặc định env.CREDENTIALS_ENCRYPTION_KEY */
  currentKeyHex?: string;
  log?: (line: string) => void;
};

type Trang = "current" | "rotated" | "skipped";

/** Thử khoá mới rồi khoá cũ; trả trạng thái + bản rõ (nếu mở được bằng khoá cũ) */
function phanLoai(payloadB64: string, curHex: string, prevHex: string): { state: Trang; plaintext?: string } {
  try {
    decryptWith(curHex, payloadB64);
    return { state: "current" };
  } catch {
    /* thử khoá cũ */
  }
  try {
    return { state: "rotated", plaintext: decryptWith(prevHex, payloadB64) };
  } catch {
    return { state: "skipped" };
  }
}

function dem(c: RotateCounts, s: Trang): void {
  c.scanned++;
  c[s]++;
}

const counts = (): RotateCounts => ({ scanned: 0, current: 0, rotated: 0, skipped: 0 });

export async function rotateKeys(opts: RotateOptions): Promise<RotateReport> {
  const prev = opts.previousKeyHex ?? env.CREDENTIALS_ENCRYPTION_KEY_PREVIOUS;
  const cur = opts.currentKeyHex ?? env.CREDENTIALS_ENCRYPTION_KEY;
  if (!prev) throw new Error("Thiếu khoá cũ: đặt CREDENTIALS_ENCRYPTION_KEY_PREVIOUS (hex 64) rồi chạy lại");
  if (!/^[0-9a-fA-F]{64}$/.test(prev) || !/^[0-9a-fA-F]{64}$/.test(cur)) throw new Error("Khoá phải là hex 64 ký tự");
  if (prev.toLowerCase() === cur.toLowerCase()) throw new Error("Khoá cũ và khoá mới trùng nhau - không có gì để xoay");
  const log = opts.log ?? (() => {});
  const db = getDb();
  const report: RotateReport = { apply: opts.apply, agents: counts(), settings: counts(), credentials: counts(), skippedDetails: [] };

  // 1. agents - khoá gốc (tenant 0)
  const agentRows = await db.all<Record<string, string | null> & { id: string }>(
    `SELECT id, ${AGENT_SECRET_COLUMNS.join(", ")} FROM agents ORDER BY id`,
  );
  for (const row of agentRows) {
    for (const col of AGENT_SECRET_COLUMNS) {
      const v = row[col];
      if (!v) continue;
      const r = phanLoai(v, cur, prev);
      dem(report.agents, r.state);
      if (r.state === "skipped") report.skippedDetails.push(`agents.${col} (${row.id})`);
      if (r.state === "rotated" && opts.apply) {
        await db.run(`UPDATE agents SET ${col} = ? WHERE id = ?`, [encryptWith(cur, r.plaintext!), row.id]);
        log(`xoay agents.${col} của ${row.id}`);
      }
    }
  }

  // 2. runtime_settings - mọi giá trị; chuỗi thường tự rơi vào "skipped"
  const settingRows = await db.all<{ key: string; value: string }>("SELECT `key`, value FROM runtime_settings ORDER BY `key`");
  for (const row of settingRows) {
    if (!row.value) continue;
    const r = phanLoai(row.value, cur, prev);
    dem(report.settings, r.state);
    if (r.state === "skipped") report.skippedDetails.push(`runtime_settings.${row.key} (chuỗi thường hoặc không mở được)`);
    if (r.state === "rotated" && opts.apply) {
      await db.run("UPDATE runtime_settings SET value = ?, updated_at = ? WHERE `key` = ?", [encryptWith(cur, r.plaintext!), nowIso(), row.key]);
      log(`xoay runtime_settings.${row.key}`);
    }
  }

  // 3. credentials.enc - khoá theo tenant của account (tenant lấy từ DB, không từ tên thư mục)
  const accDir = path.join(dataDir, "accounts");
  const ids = fs.existsSync(accDir) ? fs.readdirSync(accDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : [];
  for (const accountId of ids.sort()) {
    const blob = readCredentialsBlob(accountId);
    if (!blob) continue;
    const tenantId = tenantIdOf(accountId);
    const r = phanLoai(blob.toString("base64"), tenantKeyHex(tenantId, cur), tenantKeyHex(tenantId, prev));
    dem(report.credentials, r.state);
    if (r.state === "skipped") report.skippedDetails.push(`credentials ${credentialsPath(accountId)} (tenant ${tenantId})`);
    if (r.state === "rotated" && opts.apply) {
      // saveCredentials dùng khoá HIỆN HÀNH theo tenant (env) - đúng khoá mới khi CLI chạy với env mới
      saveCredentials(accountId, JSON.parse(r.plaintext!) as StoredCredentials);
      log(`xoay credentials.enc của ${accountId} (tenant ${tenantId})`);
    }
  }

  return report;
}

export function formatRotateReport(r: RotateReport): string {
  const row = (ten: string, c: RotateCounts) => `| ${ten} | ${c.scanned} | ${c.current} | ${c.rotated} | ${c.skipped} |`;
  const lines = [
    `Xoay khoá ${r.apply ? "(ĐÃ GHI)" : "(dry-run - chưa ghi gì, thêm --apply để ghi)"}`,
    "",
    "| Nơi | quét | đã hiện hành | xoay | bỏ qua |",
    "|---|---:|---:|---:|---:|",
    row("agents (6 cột bí mật)", r.agents),
    row("runtime_settings", r.settings),
    row("credentials.enc", r.credentials),
  ];
  if (r.skippedDetails.length) {
    lines.push("", "Bỏ qua (không mở được bằng khoá mới lẫn khoá cũ - chuỗi thường hoặc mã hoá bằng khoá khác):");
    for (const d of r.skippedDetails) lines.push(`  - ${d}`);
  }
  return lines.join("\n");
}
