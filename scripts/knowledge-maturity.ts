// [2026-10-22 05:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.129 W3 (B10) — re-score knowledge-maturity@1 when the human sheet is filled AFTER the machine run
// (no model call, no token). Usage, in zalo-hub/:
//   npx tsx scripts/knowledge-maturity.ts --report=evals/out/knowledge-maturity-<ts>.json --sheet=<knowledge-sheet.json>
// Writes evals/out/knowledge-maturity-<new ts>.json and prints the L0–L4 table. Exit 0 always (it is a report, not a gate).
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { humanRowsOf, maturityLines, scoreMaturity, type MachineRow } from "../evals/knowledge-maturity.js";

const arg = (k: string): string => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? "").slice(k.length + 3);
const reportPath = arg("report");
const sheetPath = arg("sheet");
if (!reportPath || !sheetPath) {
  console.log("Dùng: npx tsx scripts/knowledge-maturity.ts --report=<báo cáo máy .json> --sheet=<phiếu người .json>");
  process.exit(0);
}
const prev = JSON.parse(readFileSync(reportPath, "utf8")) as { machine?: MachineRow[]; account?: string };
const machine = Array.isArray(prev.machine) ? prev.machine : [];
const km = scoreMaturity(machine, humanRowsOf(JSON.parse(readFileSync(sheetPath, "utf8"))), new Date().toISOString(), prev.account);
console.log(maturityLines(km).join("\n"));
mkdirSync("evals/out", { recursive: true });
const out = `evals/out/knowledge-maturity-${km.run_at.slice(0, 19).replace(/[:T]/g, "-")}.json`;
writeFileSync(out, JSON.stringify(km, null, 2));
console.log(`báo cáo: ${out}`);
