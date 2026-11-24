// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-28 05:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B4/B6 — sổ lần chạy `broadcast_runs` (migration 063, doc 21 §4).
// Một dòng = một BR-…: cờ điều khiển (runner đọc TRƯỚC mỗi lần gửi), trạng thái, đếm, gói đã dùng. Chỉ SQL, không gửi gì.
import { getDb, nowIso, type SqlParam } from "../db/index.js";
import { broadcastPackSchema, type BroadcastPack } from "./broadcast-pack.js";

export type BroadcastRunState = "queued" | "running" | "paused" | "completed" | "completed_partial" | "failed" | "cancelled" | "skipped_late";
export type BroadcastRunControl = "run" | "pause" | "cancel";
export type BroadcastRunOrigin = "now" | "schedule" | "retry";
export type BroadcastCounts = { total: number; ok: number; failed: number; skipped: number; pending: number };

export const FINAL_RUN_STATES: readonly BroadcastRunState[] = ["completed", "completed_partial", "failed", "cancelled", "skipped_late"];

export type BroadcastRun = {
  runRef: string;
  tenantId: number;
  accountId: string;
  broadcastRef: string;
  rev: number;
  jobId: string;
  ownerUserRef: string;
  origin: BroadcastRunOrigin;
  control: BroadcastRunControl;
  state: BroadcastRunState;
  stopCode: string;
  title: string;
  scheduledFor: string | null;
  reportThreadId: string;
  counts: BroadcastCounts;
  pack: BroadcastPack | null;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  endedAt: string | null;
};

type Row = {
  run_ref: string;
  tenant_id: number;
  account_id: string;
  broadcast_ref: string;
  rev: number;
  job_id: string;
  owner_user_ref: string;
  origin: string;
  control: string;
  state: string;
  stop_code: string;
  title: string;
  scheduled_for: string | null;
  report_thread_id: string;
  counts_json: string;
  pack_json: string;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  ended_at: string | null;
};

function parseCounts(raw: string): BroadcastCounts {
  try {
    const o = JSON.parse(raw) as Partial<BroadcastCounts>;
    return { total: Number(o.total ?? 0), ok: Number(o.ok ?? 0), failed: Number(o.failed ?? 0), skipped: Number(o.skipped ?? 0), pending: Number(o.pending ?? 0) };
  } catch {
    return { total: 0, ok: 0, failed: 0, skipped: 0, pending: 0 };
  }
}

function parsePack(raw: string): BroadcastPack | null {
  try {
    const p = broadcastPackSchema.safeParse(JSON.parse(raw));
    return p.success ? p.data : null;
  } catch {
    return null;
  }
}

function mapRow(r: Row): BroadcastRun {
  return {
    runRef: r.run_ref,
    tenantId: Number(r.tenant_id),
    accountId: r.account_id,
    broadcastRef: r.broadcast_ref,
    rev: Number(r.rev),
    jobId: r.job_id,
    ownerUserRef: r.owner_user_ref,
    origin: (r.origin as BroadcastRunOrigin) || "now",
    control: (r.control as BroadcastRunControl) || "run",
    state: (r.state as BroadcastRunState) || "queued",
    stopCode: r.stop_code ?? "",
    title: r.title ?? "",
    scheduledFor: r.scheduled_for ?? null,
    reportThreadId: r.report_thread_id ?? "",
    counts: parseCounts(r.counts_json),
    pack: parsePack(r.pack_json),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    startedAt: r.started_at ?? null,
    endedAt: r.ended_at ?? null,
  };
}

export type NewRun = {
  runRef: string;
  tenantId: number;
  pack: BroadcastPack;
  ownerUserRef: string;
  origin: BroadcastRunOrigin;
  scheduledFor?: string | null;
  reportThreadId?: string;
  title?: string;
  state?: BroadcastRunState;
  stopCode?: string;
};

/** Ghi dòng nếu chưa có (cùng run_ref = cùng lần chạy - không ghi đè); trả dòng hiện có */
export async function ensureRun(n: NewRun): Promise<{ run: BroadcastRun; created: boolean }> {
  const had = await getRun(n.runRef);
  if (had) return { run: had, created: false };
  const t = nowIso();
  const total = n.pack.recipients.length;
  const state = n.state ?? "queued";
  const final = FINAL_RUN_STATES.includes(state);
  // [2026-10-28 07:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B4 - hai tick cùng giờ hẹn cùng chen vào đây: người đến sau đụng khoá chính ⇒ đọc lại dòng của người đến trước, KHÔNG ném (không gửi đôi, không mất lần chạy)
  try {
  await getDb().run(
    `INSERT INTO broadcast_runs (run_ref, tenant_id, account_id, broadcast_ref, rev, job_id, owner_user_ref, origin, control, state, stop_code, title,
       scheduled_for, report_thread_id, counts_json, pack_json, created_at, updated_at, started_at, ended_at)
     VALUES (?, ?, ?, ?, ?, '', ?, ?, 'run', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
    [
      n.runRef,
      n.tenantId,
      n.pack.accountId,
      n.pack.broadcastRef,
      n.pack.rev,
      n.ownerUserRef,
      n.origin,
      state,
      n.stopCode ?? "",
      (n.title ?? n.pack.title ?? "").slice(0, 180),
      n.scheduledFor ?? null,
      n.reportThreadId ?? "",
      JSON.stringify(final ? { total, ok: 0, failed: 0, skipped: total, pending: 0 } : { total, ok: 0, failed: 0, skipped: 0, pending: total }),
      JSON.stringify(n.pack),
      t,
      t,
      final ? t : null,
    ],
  );
  } catch (err) {
    const raced = await getRun(n.runRef);
    if (raced) return { run: raced, created: false };
    throw err;
  }
  return { run: (await getRun(n.runRef))!, created: true };
}

export async function getRun(runRef: string): Promise<BroadcastRun | null> {
  const r = await getDb().get<Row>("SELECT * FROM broadcast_runs WHERE run_ref = ?", [runRef]);
  return r ? mapRow(r) : null;
}

/** Đọc CÓ phạm vi: run thuộc đúng (tenant, số) - đường của route */
export async function getRunScoped(tenantId: number, accountId: string, runRef: string): Promise<BroadcastRun | null> {
  const r = await getDb().get<Row>("SELECT * FROM broadcast_runs WHERE run_ref = ? AND tenant_id = ? AND account_id = ?", [runRef, tenantId, accountId]);
  return r ? mapRow(r) : null;
}

export async function listRuns(tenantId: number, accountId: string, broadcastRef: string, limit: number): Promise<BroadcastRun[]> {
  const n = Math.max(1, Math.min(50, limit));
  const rows = broadcastRef
    ? await getDb().all<Row>("SELECT * FROM broadcast_runs WHERE tenant_id = ? AND account_id = ? AND broadcast_ref = ? ORDER BY created_at DESC LIMIT ?", [tenantId, accountId, broadcastRef, n])
    : await getDb().all<Row>("SELECT * FROM broadcast_runs WHERE tenant_id = ? AND account_id = ? ORDER BY created_at DESC LIMIT ?", [tenantId, accountId, n]);
  return rows.map(mapRow);
}

/** Các lần chạy CHƯA xong của một chiến dịch (để tạm dừng / huỷ cùng lịch) */
export async function listOpenRunsOf(tenantId: number, broadcastRef: string): Promise<BroadcastRun[]> {
  const rows = await getDb().all<Row>("SELECT * FROM broadcast_runs WHERE tenant_id = ? AND broadcast_ref = ? AND state IN ('queued', 'running', 'paused')", [tenantId, broadcastRef]);
  return rows.map(mapRow);
}

/** Các lần chạy CHƯA xong của một số (chủ nhắn "liệt kê" mà không nhớ mã) - mới nhất trước */
export async function listOpenRunsOfAccount(tenantId: number, accountId: string): Promise<BroadcastRun[]> {
  const rows = await getDb().all<Row>("SELECT * FROM broadcast_runs WHERE tenant_id = ? AND account_id = ? AND state IN ('queued', 'running', 'paused') ORDER BY created_at DESC LIMIT 20", [tenantId, accountId]);
  return rows.map(mapRow);
}

/** Lần chạy cần chạy tiếp sau restart: đang chạy dở, hoặc đã được bấm Tiếp nhưng runner chưa nhặt */
export async function listResumableRuns(): Promise<BroadcastRun[]> {
  const rows = await getDb().all<Row>("SELECT * FROM broadcast_runs WHERE state IN ('queued', 'running') AND control = 'run' ORDER BY created_at ASC LIMIT 200", []);
  return rows.map(mapRow);
}

export async function setRunControl(runRef: string, control: BroadcastRunControl): Promise<void> {
  await getDb().run("UPDATE broadcast_runs SET control = ?, updated_at = ? WHERE run_ref = ?", [control, nowIso(), runRef]);
}

export async function readRunControl(runRef: string): Promise<BroadcastRunControl> {
  const r = await getDb().get<{ control: string }>("SELECT control FROM broadcast_runs WHERE run_ref = ?", [runRef]);
  return (r?.control as BroadcastRunControl) || "run";
}

export async function updateRun(
  runRef: string,
  patch: Partial<{ jobId: string; state: BroadcastRunState; stopCode: string; counts: BroadcastCounts; started: boolean; ended: boolean }>,
): Promise<void> {
  const sets: string[] = [];
  const vals: SqlParam[] = [];
  const t = nowIso();
  if (patch.jobId !== undefined) (sets.push("job_id = ?"), vals.push(patch.jobId));
  if (patch.state !== undefined) (sets.push("state = ?"), vals.push(patch.state));
  if (patch.stopCode !== undefined) (sets.push("stop_code = ?"), vals.push(patch.stopCode));
  if (patch.counts !== undefined) (sets.push("counts_json = ?"), vals.push(JSON.stringify(patch.counts)));
  if (patch.started) (sets.push("started_at = COALESCE(started_at, ?)"), vals.push(t));
  if (patch.ended) (sets.push("ended_at = ?"), vals.push(t));
  sets.push("updated_at = ?");
  vals.push(t);
  await getDb().run(`UPDATE broadcast_runs SET ${sets.join(", ")} WHERE run_ref = ?`, [...vals, runRef]);
}
