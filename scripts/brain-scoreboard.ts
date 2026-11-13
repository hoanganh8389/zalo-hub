/**
 * Bizcity Central Brain - scoreboard của cell (R-BCB-16).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-18 02:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 — khung Central Brain phía cell: một bảng điểm đo từ CHÍNH mã nguồn, không tụt.
//
//   corepack pnpm brain:scoreboard            # in bảng điểm
//   corepack pnpm brain:scoreboard --write    # ghi mốc docs/framework/scoreboard.json + bảng trong docs/framework/SCOREBOARD.md
//   corepack pnpm brain:scoreboard --check    # tụt so với mốc ⇒ exit 1 (chạy trước deploy, cùng typecheck/contracts:check)
//
// Chỉ đọc tệp (không DB, không mạng, không khoá) ⇒ chạy được ở mọi máy. Chỉ số lúc chạy thật (tỉ lệ dừng ở T1, p50/p95, tool lỗi)
// đọc ở GET /wp/brain/usage?group=ladder và tool_usage - xem SCOREBOARD.md §2.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE = path.join(ROOT, "docs", "framework", "scoreboard.json");
const BOARD_MD = path.join(ROOT, "docs", "framework", "SCOREBOARD.md");

export type Direction = "up" | "down" | "info";
export type Metric = { id: string; label: string; value: number; direction: Direction; how: string };

function walk(dir: string, keep: (f: string) => boolean, out: string[] = []): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.name === "node_modules" || e.name === "dist" || e.name.startsWith(".")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, keep, out);
    else if (keep(p)) out.push(p);
  }
  return out;
}
const read = (p: string): string => fs.readFileSync(p, "utf8");
const count = (s: string, re: RegExp): number => (s.match(re) ?? []).length;

/** Pure over a file reader (tests pass a fake tree). */
export function measure(root = ROOT): Metric[] {
  const r = (...p: string[]) => path.join(root, ...p);

  // 1. tests
  const tests = ["src", "web/src", "evals", "scripts"].flatMap((d) => walk(r(d), (f) => f.endsWith(".test.ts")));
  const testCases = tests.reduce((n, f) => n + count(read(f), /^\s*it\(/gm), 0);

  // 2. contracts (fixture sets with a CHECKSUMS.json, and their files)
  const manifests = walk(r("contracts"), (f) => path.basename(f) === "CHECKSUMS.json");
  let fixtures = 0;
  const contractNames = new Set<string>();
  for (const m of manifests) {
    try {
      const j = JSON.parse(read(m)) as { contract?: string; files?: Record<string, string> };
      fixtures += Object.keys(j.files ?? {}).length;
      if (j.contract) contractNames.add(j.contract);
    } catch {
      /* broken manifest is caught by contracts:check */
    }
  }

  // 3. real platform payloads (R-BCB-15)
  const real = walk(r("contracts", "real-payloads"), (f) => f.endsWith(".json"));

  // 4. executors + evidence
  const execFiles = walk(r("contracts", "executors"), (f) => f.endsWith(".json"));
  const execs = execFiles.map((f) => JSON.parse(read(f)) as { status?: string; cell_tools?: string[]; intents?: { examples?: string[] } });
  const withGroup = execs.filter((e) => typeof (e as { group?: unknown }).group === "string").length; // [2026-10-19 03:06 PM Johnny Chu - Chu Hoàng Anh] doc 122 R-REGISTRY-V2
  const withIntents = execs.filter((e) => (e.intents?.examples ?? []).length > 0).length; // [2026-10-18 09:53 PM Johnny Chu - Chu Hoàng Anh] TOOL-ROUTER v1
  const verified = execs.filter((e) => e.status === "verified").length;
  const covered = new Set(execs.flatMap((e) => e.cell_tools ?? []));

  // 5. tools the model can be given (catalog keys) and how many have an executor contract
  const catalogs = walk(r("src", "agent", "tools"), (f) => /tool-catalog-[a-z-]+\.ts$/.test(f) && !f.endsWith(".test.ts") && !f.endsWith("tool-catalog-export.ts")); // export = nhóm cho UI, không phải tool
  const keys = new Set<string>();
  for (const f of catalogs) for (const m of read(f).matchAll(/\bkey:\s*"([a-z0-9_]+)"/g)) keys.add(m[1]!);
  const noExecutor = [...keys].filter((k) => !covered.has(k)).length;

  // 6. persona rules (tools taught how to be used)
  const rulesSrc = fs.existsSync(r("src", "agent", "persona-tool-rules.ts")) ? read(r("src", "agent", "persona-tool-rules.ts")) : "";
  const taught = new Set<string>();
  for (const m of rulesSrc.matchAll(/tools:\s*\[([^\]]*)\]/g)) for (const t of m[1]!.matchAll(/"([a-z0-9_]+)"/g)) taught.add(t[1]!);

  // 7. evals
  const evalFiles = walk(r("evals"), (f) => /eval-cases[a-z-]*\.ts$/.test(f));
  const evalCases = evalFiles.reduce((n, f) => n + count(read(f), /^\s*ten:\s*"/gm), 0);

  // 9. [2026-10-21 09:22 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B9 (R-AGENTIC-CELL AC-12, doc 30 §2) — the agentic block: counted from code, never from a runtime DB
  const ag = agenticOf(r, tests);

  // 8. migrations
  const mig = fs.existsSync(r("src", "db", "migrations", "index.ts")) ? count(read(r("src", "db", "migrations", "index.ts")), /^\s*name:\s*"\d{3}_/gm) : 0;

  return [
    { id: "test_files", label: "Tệp test", value: tests.length, direction: "up", how: "*.test.ts trong src, web/src, evals, scripts" },
    { id: "test_cases", label: "Ca test (it)", value: testCases, direction: "up", how: "số dòng it( trong các tệp test" },
    { id: "contract_sets", label: "Bộ hợp đồng có checksum", value: contractNames.size, direction: "up", how: "CHECKSUMS.json dưới contracts/" },
    { id: "contract_fixtures", label: "Fixture hợp đồng", value: fixtures, direction: "up", how: "tệp trong các CHECKSUMS.json" },
    { id: "real_payloads", label: "Payload thật của nền tảng (R-BCB-15)", value: real.length, direction: "up", how: "contracts/real-payloads/*.json (đã che UID/SĐT/URL)" },
    { id: "executors", label: "Executor khai báo", value: execs.length, direction: "up", how: "contracts/executors/*.json" },
    { id: "executors_with_intents", label: "Executor có câu mẫu cho bộ chọn tool (TOOL-ROUTER)", value: withIntents, direction: "up", how: "intents.examples trong contracts/executors/*.json" },
    { id: "executors_with_group", label: "Executor có nhóm việc (doc 122 R-REGISTRY-V2)", value: withGroup, direction: "up", how: "group trong contracts/executors/*.json" },
    { id: "executors_verified", label: "Executor có bằng chứng chạy thật", value: verified, direction: "up", how: 'status "verified" (evidence/ có ca thật)' },
    { id: "catalog_tools", label: "Tool trong catalog của cell", value: keys.size, direction: "info", how: 'key: "…" trong tool-catalog-*.ts' },
    { id: "tools_without_executor", label: "Tool chưa có hợp đồng executor", value: noExecutor, direction: "down", how: "key catalog không nằm trong cell_tools của executor nào" },
    { id: "tools_taught", label: "Tool có luật dùng trong persona", value: taught.size, direction: "up", how: "tools: [...] trong persona-tool-rules.ts" },
    { id: "eval_cases", label: "Ca eval (hành vi model)", value: evalCases, direction: "up", how: 'ten: "…" trong evals/eval-cases*.ts' },
    { id: "migrations", label: "Migration DB của cell", value: mig, direction: "info", how: "MIGRATIONS trong src/db/migrations/index.ts" },
    { id: "agentic_flags", label: "Năng lực agentic có mã (cờ AGENTIC_STATIC = true)", value: ag.flagsTrue, direction: "up", how: "src/ops/ops-level.ts AGENTIC_STATIC (cờ bool true)" },
    { id: "tool_drop_reasons", label: "Cổng lọc tool có ghi lý do (G127-12)", value: ag.dropGates, direction: "up", how: "TOOL_DROP_GATES trong tool-registry.ts" },
    { id: "gate_codes", label: "Mã lỗi của cổng mã giữa mắt xích (PC-4)", value: ag.gateCodes, direction: "up", how: 'out.push("…") trong gateOfStep (quest-chain.ts)' },
    { id: "contracts_agentic_schema", label: "Hợp đồng agentic có fixture (s127)", value: ag.s127, direction: "up", how: "tệp trong contracts/fixtures/s127/CHECKSUMS.json" },
    { id: "orch_kinds", label: "Kind điều phối tách được trong sổ (D127-17)", value: ag.orchKinds, direction: "up", how: "ORCH_SIDE_KINDS trong orch-kind.ts" },
    // [2026-10-24 05:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S3 (doc 55 §4) — code checks of "the answer sticks to the Turn Context" (TCA_IDS in adherence.ts)
    { id: "tc_adherence_checks", label: "Kiểm tra bám Turn Context bằng mã (tc-adherence@1)", value: ((/export const TCA_IDS = \[([^\]]*)\]/.exec(fs.existsSync(r("src", "agent", "turn-context", "adherence.ts")) ? read(r("src", "agent", "turn-context", "adherence.ts")) : "")?.[1] ?? "").match(/"TCA-\d+"/g) ?? []).length, direction: "up", how: "TCA_IDS trong src/agent/turn-context/adherence.ts" },
    { id: "agentic_flags_untested", label: "Cờ agentic = true mà thiếu test gắn nhãn @scoreboard:<cờ>", value: ag.untested, direction: "down", how: "cờ true của replan_handled / review_fail_closed / session_compact không có test nhãn" },
  ];
}

/** [2026-10-21 09:22 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B9 — the static agentic block (pure over the tree; the dashboard reads the same flags from AGENTIC_STATIC at runtime) */
export function agenticOf(r: (...p: string[]) => string, tests: readonly string[]): { flagsTrue: number; dropGates: number; gateCodes: number; s127: number; orchKinds: number; untested: number } {
  const src = (f: string): string => (fs.existsSync(f) ? read(f) : "");
  const lvl = src(r("src", "ops", "ops-level.ts"));
  const block = /export const AGENTIC_STATIC[^=]*=\s*\{([\s\S]*?)\};/.exec(lvl)?.[1] ?? "";
  const trueFlags = [...block.matchAll(/(\w+):\s*true\b/g)].map((m) => m[1]!);
  const gates = /export const TOOL_DROP_GATES = \[([^\]]*)\]/.exec(src(r("src", "agent", "tools", "tool-registry.ts")))?.[1] ?? "";
  const chain = src(r("src", "jobs", "quest-chain.ts"));
  const gateFn = /export function gateOfStep[\s\S]*?\n}\n/.exec(chain)?.[0] ?? "";
  const codes = new Set([...gateFn.matchAll(/out\.push\("([a-z_]+)"\)/g)].map((m) => m[1]!));
  let s127 = 0;
  try {
    s127 = Object.keys((JSON.parse(src(r("contracts", "fixtures", "s127", "CHECKSUMS.json")) || "{}") as { files?: Record<string, string> }).files ?? {}).length;
  } catch {
    s127 = 0;
  }
  const kinds = /export const ORCH_SIDE_KINDS = \[([^\]]*)\]/.exec(src(r("src", "brain-core", "usage", "orch-kind.ts")))?.[1] ?? "";
  const tagged = new Set(tests.flatMap((f) => [...read(f).matchAll(/@scoreboard:([a-z_]+)/g)].map((m) => m[1]!)));
  const mustTag = ["replan_handled", "review_fail_closed", "session_compact"];
  return {
    flagsTrue: trueFlags.length,
    dropGates: (gates.match(/"[a-z_]+"/g) ?? []).length,
    gateCodes: codes.size,
    s127,
    orchKinds: (kinds.match(/"[a-z_]+"/g) ?? []).length,
    untested: trueFlags.filter((f) => mustTag.includes(f) && !tagged.has(f)).length,
  };
}

export function regressions(now: readonly Metric[], base: Record<string, number>): string[] {
  const out: string[] = [];
  for (const m of now) {
    const b = base[m.id];
    if (b === undefined || m.direction === "info") continue;
    if (m.direction === "up" && m.value < b) out.push(`${m.id}: ${b} → ${m.value} (không được giảm)`);
    if (m.direction === "down" && m.value > b) out.push(`${m.id}: ${b} → ${m.value} (không được tăng)`);
  }
  return out;
}

function table(ms: readonly Metric[], base: Record<string, number>): string {
  const arrow = (d: Direction) => (d === "up" ? "↑" : d === "down" ? "↓" : "·");
  return [
    "| Chỉ số | Giá trị | Mốc | Hướng | Đo bằng |",
    "|---|---|---|---|---|",
    ...ms.map((m) => `| ${m.label} | **${m.value}** | ${base[m.id] ?? "—"} | ${arrow(m.direction)} | ${m.how} |`),
  ].join("\n");
}

function main(): void {
  const ms = measure();
  const base: Record<string, number> = fs.existsSync(BASELINE) ? ((JSON.parse(read(BASELINE)) as { metrics: Record<string, number> }).metrics ?? {}) : {};
  console.log(table(ms, base));
  if (process.argv.includes("--write")) {
    const metrics = Object.fromEntries(ms.map((m) => [m.id, m.value]));
    fs.mkdirSync(path.dirname(BASELINE), { recursive: true });
    fs.writeFileSync(BASELINE, JSON.stringify({ contract: "brain-scoreboard@1", written_at: new Date().toISOString(), metrics }, null, 2) + "\n");
    if (fs.existsSync(BOARD_MD)) {
      const md = read(BOARD_MD);
      const a = "<!-- scoreboard:start -->";
      const b = "<!-- scoreboard:end -->";
      if (md.includes(a) && md.includes(b)) {
        fs.writeFileSync(BOARD_MD, md.slice(0, md.indexOf(a) + a.length) + "\n" + table(ms, metrics) + "\n" + md.slice(md.indexOf(b)));
      }
    }
    console.log(`\nđã ghi mốc ${path.relative(ROOT, BASELINE)}`);
    return;
  }
  if (process.argv.includes("--check")) {
    const bad = regressions(ms, base);
    if (bad.length) {
      console.error(`\nbrain:scoreboard FAILED - ${bad.length} chỉ số tụt so với mốc:\n  ${bad.join("\n  ")}`);
      process.exit(1);
    }
    console.log("\nbrain:scoreboard OK - không chỉ số nào tụt so với mốc");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
