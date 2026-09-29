// Bộ đo tải mô phỏng (PHASE-0.80 · Track D · 2a-5) - KHÔNG cần Zalo, KHÔNG cần LLM.
//
// Dùng:
//   pnpm bench                                   # N=20, M=5, K=200, LLM giả 8000 ms, callback hỏng 1%, sqlite
//   pnpm bench -- --quick                         # như trên nhưng LLM giả 200 ms (≤ 60 s)
//   pnpm bench -- --driver mysql --accounts 50    # MySQL: đặt MYSQL_* trong .env hoặc env
//   pnpm bench -- --sweep 10,20,40,80             # chạy nhiều N, chọn K = N lớn nhất đạt ngưỡng
//   pnpm bench -- --json out.json                 # ghi JSON ra file (mặc định in stdout)
//
// Tham số: --accounts N --threads-per-account M --messages K --llm-delay-ms MS
//          --callback-fail-rate 0.01 --driver sqlite|mysql --data-dir DIR --keep
//
// SQLite: mặc định dùng thư mục DATA tẠM (không đụng DB thật); --data-dir để chỉ định.
// MySQL: ghi vào CSDL theo MYSQL_DATABASE - dùng CSDL bench riêng (vd zalohub_bench),
//        KHÔNG chạy trên CSDL production. Dữ liệu bench (tiền tố `bench-<runId>-`)
//        được xoá khi xong trừ khi --keep.
//
// Env được đặt TRƯỚC khi import thư viện (env.ts parse lúc import).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

type Args = {
  accounts: number;
  threads: number;
  messages: number;
  llmDelayMs: number;
  failRate: number;
  driver: "sqlite" | "mysql";
  dataDir?: string;
  keep: boolean;
  sweep?: number[];
  json?: string;
};

function parseArgs(argv: string[]): Args {
  const a: Args = { accounts: 20, threads: 5, messages: 200, llmDelayMs: 8000, failRate: 0.01, driver: "sqlite", keep: false };
  const num = (v: string | undefined, ten: string): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) {
      console.error(`${ten} phải là số, nhận: ${v}`);
      process.exit(2);
    }
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i]!;
    const [k, inl] = v.includes("=") ? [v.slice(0, v.indexOf("=")), v.slice(v.indexOf("=") + 1)] : [v, undefined];
    const val = () => inl ?? argv[++i];
    switch (k) {
      case "--accounts":
        a.accounts = num(val(), k);
        break;
      case "--threads-per-account":
        a.threads = num(val(), k);
        break;
      case "--messages":
        a.messages = num(val(), k);
        break;
      case "--llm-delay-ms":
        a.llmDelayMs = num(val(), k);
        break;
      case "--callback-fail-rate":
        a.failRate = num(val(), k);
        break;
      case "--driver": {
        const d = val();
        if (d !== "sqlite" && d !== "mysql") {
          console.error("--driver phải là sqlite hoặc mysql");
          process.exit(2);
        }
        a.driver = d;
        break;
      }
      case "--data-dir":
        a.dataDir = val();
        break;
      case "--keep":
        a.keep = true;
        break;
      case "--quick":
        a.llmDelayMs = 200;
        break;
      case "--sweep":
        a.sweep = (val() ?? "").split(",").map((s) => num(s.trim(), "--sweep")).filter((n) => n > 0);
        break;
      case "--json":
        a.json = val();
        break;
      case "-h":
      case "--help":
        console.log(fs.readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(0, 20).join("\n"));
        process.exit(0);
        break;
      default:
        console.error(`Tham số lạ: ${v}`);
        process.exit(2);
    }
  }
  return a;
}

const args = parseArgs(process.argv.slice(2));

// ----- env trước khi import bất kỳ module nào của src/ -----
process.env.STORE_DRIVER = args.driver;
process.env.NODE_ENV ??= "test";
process.env.LOG_LEVEL = process.env.LOG_LEVEL || "error";
process.env.LOG_FILE_ENABLED = "false";
process.env.CELL_SECRET ||= "bench-secret";
process.env.CREDENTIALS_ENCRYPTION_KEY ||= "0".repeat(64);
process.env.LLM_PROVIDER ||= "anthropic";
process.env.LLM_API_KEY ||= "bench";
process.env.LLM_MODEL ||= "bench";
process.env.SEND_DELAY_MIN_MS = "0";
process.env.SEND_DELAY_MAX_MS = "0";
let tempDataDir: string | undefined;
if (args.dataDir) {
  process.env.DATA_DIR = args.dataDir;
} else if (args.driver === "sqlite" || !process.env.DATA_DIR) {
  tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "zalo-hub-bench-"));
  process.env.DATA_DIR = tempDataDir;
}

const bench = await import("../src/db/bench.js");
const { closeDatabase } = await import("../src/db/index.js");

const ns = args.sweep && args.sweep.length > 0 ? args.sweep : [args.accounts];
const results: import("../src/db/bench.js").BenchResult[] = [];
let exitCode = 0;
try {
  for (const n of ns) {
    console.error(`▶ bench driver=${args.driver} N=${n} M=${args.threads} K=${args.messages} llm=${args.llmDelayMs}ms fail=${args.failRate}`);
    const r = await bench.runBench({
      accounts: n,
      threadsPerAccount: args.threads,
      messages: args.messages,
      llmDelayMs: args.llmDelayMs,
      callbackFailRate: args.failRate,
      runId: `${Date.now().toString(36)}-${n}`,
      cleanup: !args.keep,
      log: (l) => console.error(`  ${l}`),
    });
    results.push(r);
    if (!r.pass.outboxOk) exitCode = 1;
  }
} finally {
  await closeDatabase();
  if (tempDataDir) fs.rmSync(tempDataDir, { recursive: true, force: true });
}

const suggestion = bench.suggestK(results);
const out = { generatedAt: new Date().toISOString(), driver: args.driver, results, suggestedK: suggestion };
const json = JSON.stringify(out, null, 2);
if (args.json) {
  fs.writeFileSync(args.json, json);
  console.error(`JSON ghi ra ${args.json}`);
} else {
  console.log(json);
}
console.log("");
for (const r of results) console.log(formatWithSuggestion(r));
console.log("");
console.log(`K đề xuất ${suggestion.label}: ${suggestion.value ?? "chưa xác định"} — ${suggestion.basis}`);
if (exitCode) console.error("CẢNH BÁO: outbox có lost/dead/pending ≠ 0 - xem bảng trên");
process.exit(exitCode);

function formatWithSuggestion(r: import("../src/db/bench.js").BenchResult): string {
  return bench.formatBenchMarkdown(r, results.length > 1 ? suggestion : r.suggestedK);
}
