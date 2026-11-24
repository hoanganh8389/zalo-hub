/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 02:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B9 — CLI ops: kiểm chuỗi băm sổ cái token của cell
//
// Chỉ đọc. Dùng đúng CSDL của cell (STORE_DRIVER / MYSQL_* hoặc DATA_DIR như tiến trình chính). Không in hàng sổ, chỉ kết quả.
// Thoát 0 = mọi tenant đã kiểm đều ok, 1 = có tenant hỏng, 2 = sai tham số.
//
//   pnpm ledger:verify                        # mọi tenant có sổ
//   pnpm ledger:verify --tenant 37            # một tenant, cả sổ
//   pnpm ledger:verify --tenant 37 --from 100 --to 900
//   # trong container: docker compose exec zalo-hub node dist/scripts/ledger-verify.js --tenant 37
import { closeDatabase, getDb, initDatabase } from "../src/db/index.js";
import { verifyChain } from "../src/brain-core/ledger/verify-chain.js";

function parseArgs(argv: string[]): { tenant?: number; from?: number; to?: number } {
  const a: { tenant?: number; from?: number; to?: number } = {};
  const num = (v: string | undefined, name: string): number => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0) {
      console.error(`--${name} phải là số nguyên ≥ 0`);
      process.exit(2);
    }
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i]!;
    if (v === "--tenant") a.tenant = num(argv[++i], "tenant");
    else if (v === "--from") a.from = num(argv[++i], "from");
    else if (v === "--to") a.to = num(argv[++i], "to");
    else if (v === "-h" || v === "--help") {
      console.log("Dùng: ledger-verify [--tenant <key_id>] [--from <seq>] [--to <seq>]");
      process.exit(0);
    } else {
      console.error(`Tham số lạ: ${v}`);
      process.exit(2);
    }
  }
  return a;
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  await initDatabase();
  try {
    const tenants =
      args.tenant !== undefined ? [args.tenant] : (await getDb().all<{ t: number }>("SELECT tenant_id AS t FROM token_ledger_heads ORDER BY tenant_id")).map((r) => Number(r.t));
    let bad = 0;
    for (const t of tenants) {
      const r = await verifyChain(t, args.from ?? null, args.to ?? null);
      if (!r.ok) bad++;
      console.log(JSON.stringify(r));
    }
    console.log(`ledger-verify: ${tenants.length} tenant, ${bad} hỏng`);
    return bad > 0 ? 1 : 0;
  } finally {
    await closeDatabase();
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  },
);
