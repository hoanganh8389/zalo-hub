/**
 * Lối vào cũ của tầng dữ liệu - GIỮ đường import `conversation/database.js`
 * cho mọi call site và test đã có, nhưng thân đã chuyển sang cổng DB async
 * (`src/db/`, PHASE-0.80 P-4). Không còn `db.prepare()` đồng bộ ở đây: mọi
 * store gọi `getDb().get/all/run`.
 */
export {
  closeDatabase,
  ensureBootstrapped,
  getDb,
  initDatabase,
  nowIso,
  rawSqlite,
  storeDriver,
} from "../db/index.js";
export type { DbExecutor, DbPort, RunResult, SqlParam } from "../db/index.js";
