import { cachedCatalogSelfCheck, type CatalogSelfCheckResult } from "./catalog-selfcheck.js";

type Log = { info: (o: object, m: string) => void; warn: (o: object, m: string) => void };

/** One boot-time line `catalog_selfcheck ok|fail` (+ failing check ids). A failure never stops the cell; never throws. */
export function bootCatalogSelfCheck(log: Log, run: () => CatalogSelfCheckResult = () => cachedCatalogSelfCheck()): CatalogSelfCheckResult | null {
  try {
    const r = run();
    const failed = r.checks.filter((c) => !c.ok).map((c) => c.id);
    if (r.ok) log.info({ catalog_rev: r.catalog_rev, checks: r.checks.length }, "catalog_selfcheck ok");
    else log.warn({ catalog_rev: r.catalog_rev, failed }, "catalog_selfcheck fail");
    return r;
  } catch (err) {
    try {
      log.warn({ failed: ["selfcheck_crashed"], err: err instanceof Error ? err.message : String(err) }, "catalog_selfcheck fail");
    } catch {
      /* logging must not stop the cell either */
    }
    return null;
  }
}
