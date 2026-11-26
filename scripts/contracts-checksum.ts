import { fb017Dir, automationDir, catalogDir, consultDir, cidDir, computeChecksums, diffChecksums, fixturesDir, groupBroadcastDir, guruContextDir, harnessDir, mcpDir, policyDir, readChecksumManifest, s107Dir, s108Dir, s112Dir, s116Dir, fvDir, s125Dir, s127Dir, s128Dir, s130Dir, s133Dir, s140Dir, s143Dir, s145Dir, s81Dir, s85Dir, taaDir, writeChecksumManifest } from "../contracts/checksum.js";

/**
 * Sinh / kiểm `CHECKSUMS.json` của MỌI bộ fixture hợp đồng (P-1: các track chung một checksum):
 *   contracts/fixtures/       zalo-hub-bridge/1.0
 *   contracts/guru-context/   bizcity-guru-context/1.0  (R-GURU-SOURCE, doc 24 GS-7)
 *   contracts/fixtures/s81/   PHASE-0.81 C-1…C-10 (01-CONTRACTS, packet X0.1)
 *   contracts/fixtures/s85/   PHASE-0.85 C85-1…C85-7 (01-CONTRACTS, packet Z0)
 *   contracts/fixtures/s107/  PHASE-0.107 sổ cái token: provider-plane 1.2, ledger-close@1, usage-ledger@1, token-ledger@1
 *   contracts/fixtures/s108/  PHASE-0.108 plan-floor@1 + brain-standing@1 + standing-rules cases
 *   contracts/fixtures/s112/  PHASE-0.112 activity-day@1
 *   contracts/fixtures/s116/  PHASE-0.116 user-workspace@1
 *   contracts/fixtures/taa/   PHASE-0.87 Twin Agent Axis
 *   contracts/fixtures/mcp/   PHASE-0.88 bizcity-mcp-bridge@1.0.0 (one MCP standard)
 *   contracts/fixtures/cid/   PHASE-0.90 contact-identity@1, channel-inbound/outbound@1, channel-declaration@1
 *   contracts/fixtures/catalog/ PHASE-0.89 cell-tool-catalog@1
 *   contracts/fixtures/automation/ PHASE-0.91 automation-scenario@1 (site tools in core/mcp, runner = plugin bizcity-automation)
 *
 *   pnpm contracts:checksum          # ghi lại manifest từ fixture hiện tại
 *   pnpm contracts:check             # --check: lệch ⇒ exit 1 (CI)
 *
 * Cùng thuật toán với `contracts/checksum.ts` (sha256, CRLF→LF).
 */
const check = process.argv.includes("--check");
let failed = false;
// [2026-10-05 10:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-LOC — + contracts/fixtures/automation/ (automation-scenario@1).
for (const dir of [fixturesDir(), guruContextDir(), s81Dir(), s85Dir(), taaDir(), mcpDir(), cidDir(), catalogDir(), automationDir(), consultDir(), harnessDir(), policyDir(), s107Dir(), s108Dir(), s112Dir(), s116Dir(), fvDir(), s125Dir(), s127Dir(), s128Dir(), s130Dir(), s133Dir(), s140Dir(), s143Dir(), s145Dir(), groupBroadcastDir(), fb017Dir()]) { // [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 + fb017/ // [2026-10-28 07:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B1/L5 + group-broadcast/ // // [2026-10-27 09:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 + s145/ // [2026-10-27 10:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.143 + notebook-graph-ask/ // [2026-10-25 11:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 + s140/ // [2026-10-24 06:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 + s133/ // PHASE-0.130 W4 + s130/ // [2026-10-22 01:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 + s128/ // [2026-10-21 09:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B8 + s127/ // [2026-10-19 11:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q0 + s125/ // [2026-10-18 06:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 §13 + fv/ // [2026-10-16 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I4 + s116/ // // [2026-10-15 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B5 + s112/ // [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.108 S108-B2/B3 + s108/ // [2026-10-13 02:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B7 + s107/ // [2026-10-12 12:07 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B1 + policy/ // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101 + harness/ // [2026-10-09 03:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95 + consult/
  const actual = computeChecksums(dir);
  if (check) {
    const drift = diffChecksums(actual, readChecksumManifest(dir));
    if (drift.length === 0) {
      console.log(`contracts:check OK - ${Object.keys(actual.files).length} fixture, ${actual.contract}`);
      continue;
    }
    failed = true;
    console.error(`contracts:check FAILED (${actual.contract}) - ${drift.length} file lệch CHECKSUMS.json (fixture đổi ⇒ tăng version hợp đồng + dòng ở 50 §D, rồi chạy pnpm contracts:checksum):`);
    for (const d of drift) console.error(`  ${d.file}: expected=${d.expected ?? "(missing)"} actual=${d.actual ?? "(deleted)"}`);
    continue;
  }
  const file = writeChecksumManifest(actual, dir);
  console.log(`đã ghi ${file} (${Object.keys(actual.files).length} fixture, ${actual.contract})`);
}
if (failed) process.exit(1);
