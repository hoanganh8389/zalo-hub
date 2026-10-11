import { computeChecksums, diffChecksums, fixturesDir, guruContextDir, mcpDir, readChecksumManifest, s81Dir, s85Dir, taaDir, writeChecksumManifest } from "../contracts/checksum.js";

/**
 * Sinh / kiểm `CHECKSUMS.json` của MỌI bộ fixture hợp đồng (P-1: các track chung một checksum):
 *   contracts/fixtures/       zalo-hub-bridge/1.0
 *   contracts/guru-context/   bizcity-guru-context/1.0  (R-GURU-SOURCE, doc 24 GS-7)
 *   contracts/fixtures/s81/   PHASE-0.81 C-1…C-10 (01-CONTRACTS, packet X0.1)
 *   contracts/fixtures/s85/   PHASE-0.85 C85-1…C85-7 (01-CONTRACTS, packet Z0)
 *   contracts/fixtures/taa/   PHASE-0.87 Twin Agent Axis
 *   contracts/fixtures/mcp/   PHASE-0.88 bizcity-mcp-bridge@1.0.0 (one MCP standard)
 *
 *   pnpm contracts:checksum          # ghi lại manifest từ fixture hiện tại
 *   pnpm contracts:check             # --check: lệch ⇒ exit 1 (CI)
 *
 * Cùng thuật toán với `contracts/checksum.ts` (sha256, CRLF→LF).
 */
const check = process.argv.includes("--check");
let failed = false;
for (const dir of [fixturesDir(), guruContextDir(), s81Dir(), s85Dir(), taaDir(), mcpDir()]) {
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
