/**
 * `npm run contracts:selfcheck` - the live tool catalog against `contracts/fixtures/catalog/cell-tool-catalog.json`
 * (the same check the cell runs at boot and shows at `GET /wp/contracts/selfcheck`). Exit 1 on any failing check.
 * The check touches no secret: a placeholder key only lets `env.ts` validate on a machine with no `.env`.
 */
export {};
process.env.CREDENTIALS_ENCRYPTION_KEY ??= "0".repeat(64);
const { runCatalogSelfCheck } = await import("../src/contracts/catalog-selfcheck.js");
const r = runCatalogSelfCheck();
for (const c of r.checks) console.log(`${c.ok ? "OK  " : "FAIL"} ${c.id} - ${c.detail}`);
console.log(`${r.ok ? "contracts:selfcheck OK" : "contracts:selfcheck FAILED"} (${r.contract}, ${r.catalog_rev})`);
if (!r.ok) process.exit(1);
