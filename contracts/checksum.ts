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

// [2026-10-13 02:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B7 — fixtures of the token-ledger contracts (provider-plane 1.2, ledger-close@1,
// usage-ledger@1, token-ledger@1, unit-prices read), shared by cell, Hub and site tests (own CHECKSUMS.json). Mixed contracts - fixed label like s85.
export function s107Dir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "s107");
}
export const S107_MANIFEST_CONTRACT = "phase-0.107/s107";

// [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.108 S108-B2/B3 — plan-floor@1 (cell → Hub → site) + brain-standing@1 (cell → Hub) + the shared counting cases; shared by cell, Hub and site tests (own CHECKSUMS.json).
export function s108Dir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "s108");
}
export const S108_MANIFEST_CONTRACT = "phase-0.108/s108";

// [2026-10-15 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B5 — activity-day@1 (cell → Hub → site): số ĐẾM hoạt động theo ngày, không tiền / token; shared by cell, Hub and site tests (own CHECKSUMS.json).
export function s112Dir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "s112");
}
export const S112_MANIFEST_CONTRACT = "phase-0.112/s112";

// [2026-10-16 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I4 — user-workspace@1 (site → Hub → cell): gói workspace của MỘT user (trợ lý, kết nối, notebook, skill, workflow, cài đặt); shared by cell, Hub and site tests (own CHECKSUMS.json).
export function s116Dir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "s116");
}
export const S116_MANIFEST_CONTRACT = "phase-0.116/s116";

// [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §13 (R-FILE-VERSION v1) — file-version@1 (sổ phiên bản nội bộ cell) + cell-output@1.1.0 `version` (cell → site, dòng sổ web); own CHECKSUMS.json.
export function fvDir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "fv");
}
export const FV_MANIFEST_CONTRACT = "phase-0.120/file-version";

// [2026-10-19 11:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q0 — plan@1, job-contract@1.1.0, step-output@1, review@1, quest-view@1, identity@1 (src/jobs/quest-contracts.ts); own CHECKSUMS.json.
export function s125Dir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "s125");
}
export const S125_MANIFEST_CONTRACT = "phase-0.125/quest";

// [2026-10-21 09:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B8 — link-trace@1, quest-view@1.3.0, ops-day@1 (src/jobs/agentic-contracts.ts, src/ops/ops-day.ts); own CHECKSUMS.json.
export function s127Dir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "s127");
}
export const S127_MANIFEST_CONTRACT = "phase-0.127/agentic";

// [2026-10-22 01:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-B14 / D3 — registry-view@1 (src/ops/ops-registry.ts) + the W2 contracts (agent-task, step-output@2, gate-report, plan@2, bridge-log, final-output, worker-registry); own CHECKSUMS.json.
export function s128Dir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "s128");
}
export const S128_MANIFEST_CONTRACT = "phase-0.128/gate-bridge";
// [2026-10-24 12:44 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W4 — quest-view@1.10 (dispatch labels per step)
export function s130Dir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "s130");
}
export const S130_MANIFEST_CONTRACT = "phase-0.130/dispatch";
// [2026-10-24 06:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-V3/Mb/E2/E3 — entry-meta@1 · find v2 expansion · external-publication-evidence@1 + delivery-evidence@1 (copied from core/kg-hub/contracts examples); own CHECKSUMS.json
export function s133Dir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "s133");
}
export const S133_MANIFEST_CONTRACT = "phase-0.133/vault-source-first";
// [2026-10-25 11:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B11 — entry-meta@1.1 (doc · read · points), shared with the site test EntryMetaV11S140Test; own CHECKSUMS.json
export function s140Dir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "s140");
}
export const S140_MANIFEST_CONTRACT = "phase-0.140/doc-understanding";
// [2026-10-27 10:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.143 S143-L2 — notebook-graph-ask@1 (graph · vector_fallback · empty), shared with the site test GraphAskS143Test; own CHECKSUMS.json
export function s143Dir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "notebook-graph-ask");
}
export const S143_MANIFEST_CONTRACT = "phase-0.143/notebook-graph-ask";
// [2026-10-27 09:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B3/B12 — journal-find@2.145 · owner-capture batch · journal pipeline batch · vault-tags · case-feedback (shared with the site / UI lanes); own CHECKSUMS.json
export function s145Dir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "s145");
}
export const S145_MANIFEST_CONTRACT = "phase-0145-fixtures/1";
// [2026-10-28 07:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B1/L5 — group-broadcast@1: thư job_upsert kind broadcast · gói dạng dây · route brain/broadcast (shared with the site tests CrmAnnounceS146Test); own CHECKSUMS.json
export function groupBroadcastDir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "group-broadcast");
}
export const GROUP_BROADCAST_MANIFEST_CONTRACT = "phase-0.146/group-broadcast";
// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z10 — zalo-hub-bridge/1.3: Facebook cá nhân (platform, accepts_platforms); shared with Hub / site tests; own CHECKSUMS.json
export function fb017Dir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "fb017");
}
export const FB017_MANIFEST_CONTRACT = "phase-017/fb-personal";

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

/** PHASE-0.90 S90-C1/F3/G1 (doc 20): contact-identity@1, channel-inbound/outbound@1, channel-declaration@1 - shared by cell, Hub and site tests (own CHECKSUMS.json). */
export function cidDir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "cid");
}

/** The cid folder mixes the contact/channel contracts of PHASE-0.90 - fixed label. */
export const CID_MANIFEST_CONTRACT = "phase-0.90/cid";

/** PHASE-0.89 S89-C1: cell-tool-catalog@1 (the cell's whole tool catalog, read by the Hub plan form) - shared by cell and Hub tests (own CHECKSUMS.json). */
export function catalogDir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "catalog");
}

/** The catalog folder holds cell-tool-catalog@1 - fixed label. */
export const CATALOG_MANIFEST_CONTRACT = "phase-0.89/catalog";

// [2026-10-05 10:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-LOC — automation-scenario@1 §9 item 2: the scenario fixtures the
// contract promised (list / run / refusals / pack). Produced by the site tools in bizcity-twin-ai core/mcp, executed by the
// sibling plugin bizcity-automation; shared by cell and site tests (own CHECKSUMS.json).
export function automationDir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "automation");
}

// [2026-10-09 03:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G1 — consult fixtures shared by cell and site: score (D95-16), pick, catalog_map scope (D95-20), Guru profile (D95-18), consult-result@1, product-advice@1.
export function consultDir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "consult");
}

/** The consult folder holds PHASE-0.95 consult shapes - fixed label. */
export const CONSULT_MANIFEST_CONTRACT = "phase-0.95/consult";

// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-W3 — harness fixtures: harness-job@1 (request / result analysis·equivalence·draft / failed / capped)
// + harness-mcp-registry@1 (tools/list slice, error catalog). Shared by cell (src/harness, routes/harness-mcp) and site tests; own CHECKSUMS.json.
export function harnessDir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "harness");
}
export const HARNESS_MANIFEST_CONTRACT = "phase-0.101/harness";

// [2026-10-12 12:07 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B1 — brain-policy@1 fixtures (understanding score, doc 20 §3 U3); own CHECKSUMS.json
export function policyDir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "policy");
}
export const POLICY_MANIFEST_CONTRACT = "phase-0.100/policy";

/** The automation folder holds automation-scenario@1 - fixed label. */
// [2026-10-08 02:54 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-2 — the automation fixture set now holds 1.3 / 1.4 shapes and scenario-decide@1 (label was frozen at 1.0.0)
// [2026-10-09 03:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-A1 — + scenario.run.contact / scenario.ask (1.5.0)
export const AUTOMATION_MANIFEST_CONTRACT = "automation-scenario@1.5.0";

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
  if (path.resolve(dir) === s107Dir()) contract = S107_MANIFEST_CONTRACT; // [2026-10-13 02:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B7
  if (path.resolve(dir) === s108Dir()) contract = S108_MANIFEST_CONTRACT; // [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.108 S108-B2/B3
  if (path.resolve(dir) === s116Dir()) contract = S116_MANIFEST_CONTRACT; // [2026-10-16 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I4
  if (path.resolve(dir) === s125Dir()) contract = S125_MANIFEST_CONTRACT; // [2026-10-19 11:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q0
  if (path.resolve(dir) === s130Dir()) contract = S130_MANIFEST_CONTRACT; // PHASE-0.130 W4
  if (path.resolve(dir) === s133Dir()) contract = S133_MANIFEST_CONTRACT; // [2026-10-24 06:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133
  if (path.resolve(dir) === fb017Dir()) contract = FB017_MANIFEST_CONTRACT; // [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z10
  if (path.resolve(dir) === groupBroadcastDir()) contract = GROUP_BROADCAST_MANIFEST_CONTRACT; // [2026-10-28 07:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B1/L5
  if (path.resolve(dir) === s145Dir()) contract = S145_MANIFEST_CONTRACT; // [2026-10-27 09:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145
  if (path.resolve(dir) === s143Dir()) contract = S143_MANIFEST_CONTRACT; // [2026-10-27 10:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.143
  if (path.resolve(dir) === s140Dir()) contract = S140_MANIFEST_CONTRACT; // [2026-10-25 11:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140
  if (path.resolve(dir) === s128Dir()) contract = S128_MANIFEST_CONTRACT; // [2026-10-22 01:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128
  if (path.resolve(dir) === s127Dir()) contract = S127_MANIFEST_CONTRACT; // [2026-10-21 09:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B8
  if (path.resolve(dir) === fvDir()) contract = FV_MANIFEST_CONTRACT; // [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §13
  if (path.resolve(dir) === s112Dir()) contract = S112_MANIFEST_CONTRACT; // [2026-10-15 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B5
  if (path.resolve(dir) === taaDir()) contract = TAA_MANIFEST_CONTRACT;
  if (path.resolve(dir) === cidDir()) contract = CID_MANIFEST_CONTRACT;
  if (path.resolve(dir) === catalogDir()) contract = CATALOG_MANIFEST_CONTRACT;
  if (path.resolve(dir) === mcpDir()) contract = MCP_MANIFEST_CONTRACT;
  if (path.resolve(dir) === consultDir()) contract = CONSULT_MANIFEST_CONTRACT; // [2026-10-09 03:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G1
  if (path.resolve(dir) === harnessDir()) contract = HARNESS_MANIFEST_CONTRACT; // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-W3
  if (path.resolve(dir) === policyDir()) contract = POLICY_MANIFEST_CONTRACT; // [2026-10-12 12:07 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B1
  if (path.resolve(dir) === automationDir()) contract = AUTOMATION_MANIFEST_CONTRACT; // [2026-10-05 10:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-LOC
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
