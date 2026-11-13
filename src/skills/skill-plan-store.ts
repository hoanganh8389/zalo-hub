/**
 * Bizcity Central Brain - kho `skill_plans` (PHASE-0.101 S102-B9, doc 102 §6.9). Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu),
 * registered No. 8877/2026/QTG. See NOTICE.md / LICENSE.
 *
 * Bộ đệm dẫn xuất theo (tenant, skill): mọi câu SQL khoá `tenant_id` trước. Không lưu thân skill; `plan_json` ≤ 4 KB (skill-plan.ts fitPlan).
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B9 — new file.

import { getDb, nowIso, type DbExecutor } from "../db/index.js";
import type { SqlParam } from "../db/port.js";
import { upsertSql } from "../db/sql.js";
import { parseStoredPlan, type SkillPlan } from "./skill-plan.js";

export type SkillPlanStatus = "queued" | "ready" | "rules_only" | "failed";
export type SkillPlanRow = {
  tenantId: number;
  name: string;
  bodyHash: string;
  version: number;
  status: SkillPlanStatus;
  plan: SkillPlan | null;
  errorCode: string;
  model: string;
  compiledAt: string | null;
  updatedAt: string;
};

type Raw = { tenant_id: number; name: string; body_hash: string; version: number; status: string; plan_json: string; error_code: string; model: string; compiled_at: string | null; updated_at: string };

const COLS = ["tenant_id", "name", "body_hash", "version", "status", "plan_json", "error_code", "model", "compiled_at", "updated_at"];

function toRow(r: Raw): SkillPlanRow {
  return {
    tenantId: Number(r.tenant_id),
    name: r.name,
    bodyHash: r.body_hash,
    version: Number(r.version) || 1,
    status: (["queued", "ready", "rules_only", "failed"].includes(r.status) ? r.status : "failed") as SkillPlanStatus,
    plan: r.plan_json ? parseStoredPlan(r.plan_json) : null,
    errorCode: r.error_code ?? "",
    model: r.model ?? "",
    compiledAt: r.compiled_at ?? null,
    updatedAt: r.updated_at,
  };
}

export async function getSkillPlan(tenantId: number, name: string, x: DbExecutor = getDb()): Promise<SkillPlanRow | null> {
  const r = await x.get<Raw>("SELECT * FROM skill_plans WHERE tenant_id = ? AND name = ?", [tenantId, name]);
  return r ? toRow(r) : null;
}

/** Kế hoạch dùng được của các skill (status ready | rules_only) — một lần đọc cho lượt chat */
export async function listUsableSkillPlans(tenantId: number, names: readonly string[], x: DbExecutor = getDb()): Promise<SkillPlanRow[]> {
  if (tenantId < 0 || names.length === 0) return [];
  const list = names.slice(0, 60);
  const marks = list.map(() => "?").join(", ");
  const rows = await x.all<Raw>(`SELECT * FROM skill_plans WHERE tenant_id = ? AND name IN (${marks}) AND status IN ('ready','rules_only')`, [tenantId, ...list]);
  return rows.map(toRow).filter((r) => r.plan !== null);
}

export async function upsertSkillPlan(
  tenantId: number,
  p: { name: string; bodyHash: string; version: number; status: SkillPlanStatus; plan?: SkillPlan | null; errorCode?: string; model?: string; compiled?: boolean },
  x: DbExecutor = getDb(),
): Promise<void> {
  const now = nowIso();
  const row = {
    tenant_id: tenantId,
    name: p.name.slice(0, 64),
    body_hash: p.bodyHash.slice(0, 32),
    version: Math.max(1, Math.floor(p.version) || 1),
    status: p.status,
    plan_json: p.plan ? JSON.stringify(p.plan) : "",
    error_code: (p.errorCode ?? "").slice(0, 40),
    model: (p.model ?? "").slice(0, 120),
    compiled_at: p.compiled ? now : null,
    updated_at: now,
  };
  await x.run(
    upsertSql(
      { table: "skill_plans", insert: COLS, conflict: ["tenant_id", "name"], update: Object.fromEntries(COLS.filter((c) => c !== "tenant_id" && c !== "name").map((c) => [c, `EXCLUDED.${c}`])) },
      x.dialect,
    ),
    COLS.map((c) => (row as Record<string, SqlParam>)[c]!),
  );
}

