import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Checksum của fixture hợp đồng `zalo-hub-bridge/1.0` (00 §2 P-1, 40 §1 T1):
 * 4 track (A vitest/node:test, D vitest, B PHPUnit, C PHPUnit) đọc CÙNG file
 * `contracts/fixtures/*.json` và so `CHECKSUMS.json` - lệch là CI đỏ ở mọi
 * track, không track nào tự sửa fixture mà track khác không biết.
 *
 * Chuẩn hoá CRLF → LF trước khi băm: checkout Windows với `core.autocrlf`
 * không được làm checksum khác Linux CI. Phía PHP băm cùng cách:
 * `hash('sha256', str_replace("\r\n", "\n", file_get_contents($f)))`.
 *
 * Module THUẦN (không đụng env/DB) để script CLI và test cùng dùng.
 */

export const CHECKSUMS_FILE = "CHECKSUMS.json";

export type ChecksumManifest = {
  contract: string;
  algorithm: "sha256";
  normalization: "crlf-to-lf";
  files: Record<string, string>;
};

export function fixturesDir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
}

/** R-GURU-SOURCE: fixtures of the separate contract `bizcity-guru-context/1.0` (own CHECKSUMS.json, same algorithm). */
export function guruContextDir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "guru-context");
}

/** PHASE-0.81 (02 §7 X0.1): fixtures of the C-1…C-10 contracts, shared by cell, Hub and site tests (own CHECKSUMS.json). */
export function s81Dir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "s81");
}

/** The s81 folder mixes several contracts (provider-plane, guru-context 1.2, bridge 1.1) - its manifest carries a fixed label. */
export const S81_MANIFEST_CONTRACT = "phase-0.81/s81";

/** PHASE-0.85 (01-CONTRACTS §Z0): fixtures of the C85-1…C85-7 contracts, shared by cell, Hub and site tests (own CHECKSUMS.json). */
export function s85Dir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "s85");
}

/** The s85 folder mixes several contracts (provider-plane 1.1, usage-read, bridge 1.2, alerts, crm-ai-usage) - fixed label like s81. */
export const S85_MANIFEST_CONTRACT = "phase-0.85/s85";

// @axis twin-agent-axis@1 seam SEAM-1..7
/** PHASE-0.87 (BC-0 / CL-0): fixtures of the Twin Agent Axis contracts, shared by cell, Hub and site tests (own CHECKSUMS.json). */
export function taaDir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "taa");
}

/** The taa folder mixes the axis contracts (twin-agent-turn, projection-pack, owner-agent-block, owner-capture) - fixed label. */
export const TAA_MANIFEST_CONTRACT = "phase-0.87/taa";

// @mcp bizcity-mcp-standard@1 cell-client
/** PHASE-0.88 (40-CONTRACTS-AND-FIXTURES): fixtures of the one MCP standard (bridge, confirm, inventory, resources), shared by cell, Hub and site tests (own CHECKSUMS.json). */
export function mcpDir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "mcp");
}

/** The mcp folder mixes bizcity-mcp-bridge@1, bizcity-mcp-tool@1 and bizcity-resource-uri@1 - its manifest carries the bridge label. */
export const MCP_MANIFEST_CONTRACT = "bizcity-mcp-bridge@1.0.0";

export function sha256Normalized(bytes: Buffer | string): string {
  const text = (typeof bytes === "string" ? bytes : bytes.toString("utf8")).replace(/\r\n/g, "\n");
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** Tên file fixture (chỉ `*.json`, trừ manifest), sắp xếp theo mã ký tự để ổn định trên mọi OS */
export function listFixtureFiles(dir = fixturesDir()): string[] {
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json") && f !== CHECKSUMS_FILE)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export function computeChecksums(dir = fixturesDir()): ChecksumManifest {
  const files: Record<string, string> = {};
  let contract = "";
  for (const name of listFixtureFiles(dir)) {
    const raw = fs.readFileSync(path.join(dir, name));
    files[name] = sha256Normalized(raw);
    if (!contract) {
      try {
        const parsed = JSON.parse(raw.toString("utf8")) as { contract?: unknown };
        if (typeof parsed.contract === "string") contract = parsed.contract;
      } catch {
        /* file không phải JSON hợp lệ - test fixture sẽ bắt */
      }
    }
  }
  if (path.resolve(dir) === s81Dir()) contract = S81_MANIFEST_CONTRACT;
  if (path.resolve(dir) === s85Dir()) contract = S85_MANIFEST_CONTRACT;
  if (path.resolve(dir) === taaDir()) contract = TAA_MANIFEST_CONTRACT;
  if (path.resolve(dir) === mcpDir()) contract = MCP_MANIFEST_CONTRACT;
  return { contract: contract || "zalo-hub-bridge/1.0", algorithm: "sha256", normalization: "crlf-to-lf", files };
}

export function readChecksumManifest(dir = fixturesDir()): ChecksumManifest | null {
  const file = path.join(dir, CHECKSUMS_FILE);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, "utf8")) as ChecksumManifest;
}

export function writeChecksumManifest(manifest: ChecksumManifest, dir = fixturesDir()): string {
  const file = path.join(dir, CHECKSUMS_FILE);
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return file;
}

export type ChecksumDrift = { file: string; expected: string | null; actual: string | null };

/** So manifest đã ghi với fixture hiện tại; rỗng = khớp */
export function diffChecksums(actual: ChecksumManifest, expected: ChecksumManifest | null): ChecksumDrift[] {
  const drift: ChecksumDrift[] = [];
  const names = new Set([...Object.keys(actual.files), ...Object.keys(expected?.files ?? {})]);
  for (const file of [...names].sort()) {
    const a = actual.files[file] ?? null;
    const e = expected?.files[file] ?? null;
    if (a !== e) drift.push({ file, expected: e, actual: a });
  }
  return drift;
}
