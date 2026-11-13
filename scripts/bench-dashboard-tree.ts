/**
 * PHASE-0.91 SS-E2 / SP-E1 - đo truy vấn của trang Sessions và Lịch hẹn (cây R-CLIENT-TREE) trên dữ liệu cỡ 1000 client.
 *
 *   node --import tsx scripts/bench-dashboard-tree.ts                 # mặc định 1000 client, 200 thread + 50 lịch mỗi client
 *   node --import tsx scripts/bench-dashboard-tree.ts --tenants 200   # nhỏ hơn, chạy nhanh
 *
 * Chạy trên SQLite TẠM (thư mục tmp, xoá khi xong) - không bao giờ đụng DB thật. Mục tiêu (doc 61/81): p95 của mỗi truy
 * vấn trang Sessions < 300 ms, trang Lịch hẹn < 200 ms. Thoát mã 1 nếu vượt mục tiêu.
 */
import fs from "node:fs";
import { performance } from "node:perf_hooks";
import { setupTestEnv } from "../src/shared/test-env-setup.js";

const arg = (name: string, d: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : d;
};
const TENANTS = arg("tenants", 1000);
const THREADS_PER = arg("threads", 200);
const JOBS_PER = arg("jobs", 50);
const RUNS = arg("runs", 20);

const dataDir = setupTestEnv();

const { getDb } = await import("../src/db/index.js");
const sessions = await import("../src/conversation/session-list-store.js");
const tree = await import("../src/scheduler/schedule-tree-store.js");
const { closeDatabase } = await import("../src/conversation/database.js");

const db = getDb();
const now = new Date();
const iso = (msAgo: number) => new Date(now.getTime() - msAgo).toISOString();

console.log(`Seed: ${TENANTS} client × ${THREADS_PER} thread × ${JOBS_PER} lịch …`);
const t0 = performance.now();
await db.withTx(async (tx) => {
  for (let t = 1; t <= TENANTS; t++) {
    const at = iso(0);
    await tx.run("INSERT INTO tenants (key_id, client_instance_id, callback_url, status, config_version, created_at, updated_at) VALUES (?, ?, ?, 'active', 0, ?, ?)", [t, `ci_${t}`, `https://site${t}.vn/cb`, at, at]);
    await tx.run("INSERT INTO accounts (id, label, agent_id, tenant_id) VALUES (?, ?, 'default', ?)", [`b${t}`, `09${String(t).padStart(8, "0")}`, t]);
    await tx.run("INSERT INTO accounts (id, label, agent_id, tenant_id, enabled) VALUES (?, 'Web', 'default', ?, 0)", [`web-${t}`, t]);
    for (let i = 0; i < THREADS_PER; i++) {
      const kind = i % 10; // 7 zalo, 2 messenger/fb, 1 web
      const platform = kind < 7 ? "zalo" : kind < 9 ? (i % 2 ? "messenger" : "fb") : "wp";
      const channel = platform === "zalo" ? `b${t}` : platform === "wp" ? `ci_${t}` : `page-${t}`;
      const threadId = platform === "wp" ? `web:gpt:${t}-${i}` : `u${t}-${i}`;
      const last = iso((i * 7919) % (30 * 86_400_000));
      await tx.run(
        "INSERT INTO threads (tenant_id, account_id, thread_id, thread_type, display_name, message_count, last_message_at, summary, platform, channel_ref, role, last_turn_status) VALUES (?, ?, ?, ?, '', ?, ?, '', ?, ?, ?, ?)",
        [t, `b${t}`, threadId, i % 13 === 0 ? 1 : 0, (i % 40) + 1, last, platform, channel, i % 50 === 0 ? "owner" : "customer", i % 97 === 0 ? "error" : "ok"],
      );
      if (i % 2 === 0) {
        await tx.run("INSERT INTO agent_turns (tenant_id, account_id, thread_id, input_tokens, output_tokens, total_tokens, steps, created_at) VALUES (?, ?, ?, 800, 200, 1000, 2, ?)", [t, `b${t}`, threadId, last]);
      }
    }
    for (let j = 0; j < JOBS_PER; j++) {
      const enabled = j % 9 === 0 ? 0 : 1;
      const next = enabled ? new Date(now.getTime() + ((j * 3571) % 86_400_000)).toISOString() : null;
      const target = j % 10 === 0 ? ["fb", `page-${t}`] : [null, null];
      await tx.run(
        `INSERT INTO scheduled_jobs (id, tenant_id, account_id, thread_id, thread_type, name, kind, payload, schedule_kind, every_minutes, timezone, enabled, next_run_at, last_status, run_count, created_by, created_at, updated_at, platform, channel_ref, target_platform, target_channel_ref)
         VALUES (?, ?, ?, ?, 0, 'n', 'message', 'p', 'every', 60, '', ?, ?, ?, ?, 'x', ?, ?, 'zalo', ?, ?, ?)`,
        [`j${t}x${j}`, t, `b${t}`, `u${t}-${j}`, enabled, next, j % 23 === 0 ? "error" : "ok", j % 5, iso(0), iso(0), `b${t}`, target[0], target[1]],
      );
    }
  }
});
console.log(`Seed xong trong ${((performance.now() - t0) / 1000).toFixed(1)} s`);

type Row = { query: string; p50: number; p95: number; target: number; ok: boolean };
const rows: Row[] = [];
async function measure(query: string, target: number, fn: (i: number) => Promise<unknown>) {
  const ms: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const s = performance.now();
    await fn(i);
    ms.push(performance.now() - s);
  }
  ms.sort((a, b) => a - b);
  const p = (q: number) => Math.round(ms[Math.min(ms.length - 1, Math.floor(q * ms.length))]! * 10) / 10;
  rows.push({ query, p50: p(0.5), p95: p(0.95), target, ok: p(0.95) < target });
}

const sf = (extra: Partial<Parameters<typeof sessions.sessionWhere>[0]> = {}) => ({ since: iso(7 * 86_400_000), now: now.toISOString(), ...extra });
const pick = (i: number) => ((i * 37) % TENANTS) + 1;

await measure("sessions.summary (mọi client)", 300, () => sessions.sessionsSummary(sf()));
await measure("sessions.tenants trang 1", 300, () => sessions.sessionTenants(sf(), 0));
await measure("sessions.tenants attention", 300, () => sessions.sessionTenants(sf({ attention: true }), 0));
await measure("sessions.tenants tìm số", 300, async () => sessions.sessionTenants(await sessions.withSearch(sf({ q: "0900000537" })), 0));
await measure("sessions.channels 1 client", 300, (i) => sessions.sessionChannels({ ...sf(), tenantId: pick(i) }));
await measure("sessions.list 1 kênh", 300, (i) => sessions.sessionList({ ...sf(), tenantId: pick(i), channelRef: `b${pick(i)}` }, 0));
await measure("schedule.summary", 200, () => tree.scheduleSummary(now.toISOString(), "Asia/Ho_Chi_Minh"));
await measure("schedule.tenants trang 1", 200, () => tree.scheduleTenants({ now: now.toISOString() }, 0));
await measure("schedule.tenants attention", 200, () => tree.scheduleTenants({ now: now.toISOString(), status: "attention" }, 0));
await measure("schedule.channels 1 client", 200, (i) => tree.scheduleChannels({ now: now.toISOString(), tenantId: pick(i) }));
await measure("schedule.tenants tìm số", 200, async () => tree.scheduleTenants(await sessions.withSearch({ now: now.toISOString(), q: "0900000537" }), 0));
await measure("schedule.list 1 kênh", 200, (i) => tree.scheduleJobsOfChannel({ now: now.toISOString(), tenantId: pick(i), channelRef: `b${pick(i)}` }, 0));

console.table(rows);
const failed = rows.filter((r) => !r.ok);
console.log(failed.length === 0 ? "PASS - mọi truy vấn dưới mục tiêu p95" : `FAIL - ${failed.length} truy vấn vượt mục tiêu`);

await closeDatabase();
fs.rmSync(dataDir, { recursive: true, force: true });
process.exit(failed.length === 0 ? 0 : 1);
