/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 06:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B55/B56 — `gateway_tasks` (migration 037): chủ sở hữu tác vụ video / PiAPI + đã tính tiền chưa + idempotency
import { createHash } from "node:crypto";
import { getDb, nowIso } from "../../db/index.js";

export type TaskRow = {
  task_id: string;
  tenant_id: number;
  area: string;
  op: string;
  provider: string;
  model: string;
  tool: string;
  unit: string;
  units: number;
  billed: number;
  ledger_seq: number | null;
  idem_hash: string | null;
  request_hash: string;
  response_json: string;
  status: string;
  caller: string;
};

/** Khoá idempotency không lưu nguyên văn: băm theo (tenant, khoá) */
export const idemHashOf = (keyId: number, idem: string): string | null => (idem ? createHash("sha256").update(`${keyId}|${idem}`).digest("hex") : null);

export async function findTask(taskId: string): Promise<TaskRow | null> {
  const r = await getDb().get<TaskRow>("SELECT * FROM gateway_tasks WHERE task_id = ?", [taskId]);
  return r ?? null;
}

export async function findByIdem(keyId: number, op: string, idemHash: string): Promise<TaskRow | null> {
  const r = await getDb().get<TaskRow>("SELECT * FROM gateway_tasks WHERE tenant_id = ? AND op = ? AND idem_hash = ?", [keyId, op, idemHash]);
  return r ?? null;
}

export async function insertTask(t: Omit<TaskRow, "billed" | "ledger_seq"> & { billed?: number; ledger_seq?: number | null }): Promise<void> {
  const now = nowIso();
  await getDb().run(
    "INSERT INTO gateway_tasks (task_id, tenant_id, area, op, provider, model, tool, unit, units, billed, ledger_seq, idem_hash, request_hash, response_json, status, caller, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    [t.task_id, t.tenant_id, t.area, t.op, t.provider, t.model, t.tool, t.unit, t.units, t.billed ?? 0, t.ledger_seq ?? null, t.idem_hash, t.request_hash, t.response_json, t.status, t.caller, now, now],
  );
}

export async function markBilled(taskId: string, seq: number | null): Promise<void> {
  await getDb().run("UPDATE gateway_tasks SET billed = 1, ledger_seq = ?, updated_at = ? WHERE task_id = ?", [seq, nowIso(), taskId]);
}

export async function setStatus(taskId: string, status: string): Promise<void> {
  await getDb().run("UPDATE gateway_tasks SET status = ?, updated_at = ? WHERE task_id = ?", [status.slice(0, 16), nowIso(), taskId]);
}
