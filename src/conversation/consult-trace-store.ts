/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 03:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G5 — store `consult_traces` (doc 70 §4.1, doc 25 §3): một dòng = một PHIÊN tư vấn của
// một người trên một số (cùng miền, cập nhật trong 30 phút). Ghi từ móc `bizcityOnConsultPicked`; outcome muộn `chosen` (send_product_card)
// và `ordered` (job_result woo_order_close / order.create trong 24 h). Chỉ băm 16 hex + tên khoá + ref - không UID, tên, SĐT, giá trị nhu cầu.
import { getDb, nowIso } from "../db/index.js";
import type { BizCityConsultTraceEvent } from "../agent/consult/consult-pick.js";
import { bizcityMissingAsk } from "./consult-groups.js";

export const CONSULT_SESSION_MS = 30 * 60_000;
export const CONSULT_LATE_OUTCOME_MS = 24 * 60 * 60_000;
export const CONSULT_TRACE_MAX_CANDIDATES = 5;

export type BizCityConsultOutcome = "chosen" | "ordered" | "scenario_run" | "declined" | "no_match" | "abandoned";
export type BizCityConsultCandidate = { ref: string; score: number; basis: string; excluded: boolean };

export type BizCityConsultTraceRow = {
  id: number;
  tenant_id: number;
  account_id: string;
  person_ref: string;
  domain: string;
  group_ref: string;
  need_keys: string[];
  questions_asked: number;
  rounds: number;
  candidates: BizCityConsultCandidate[];
  suggested: string[];
  chosen: string[];
  outcome: string;
  missing_ask: string[];
  created_at: string;
  updated_at: string;
};

/** Nhóm của lượt + câu hỏi đầu của nhóm (catalog_map) - store dùng để chuẩn hoá `group_ref` và suy `missing_ask` */
export type BizCityConsultGroupInfo = { ref: string; askFirst: string[] };
export type BizCityConsultRecordDeps = { now?: Date; groupOf?: (tenantId: number, accountId: string, groupRef: string) => Promise<BizCityConsultGroupInfo | null> };

/** `p:` / `h:` + 16 hex (ContactOut) hoặc 16 hex trơn ⇒ 16 hex; khác ⇒ "" (không bao giờ lưu UID thô) */
export function bizcityConsultPersonRef(v: unknown): string {
  const m = typeof v === "string" ? /^(?:[a-z]:)?([0-9a-f]{16})$/i.exec(v.trim()) : null;
  return m ? m[1]!.toLowerCase() : "";
}

const arr = (raw: unknown): string[] => {
  try {
    const v = JSON.parse(typeof raw === "string" ? raw : "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

export function bizcityConsultRowOf(r: Record<string, unknown>): BizCityConsultTraceRow {
  let cands: BizCityConsultCandidate[] = [];
  try {
    const v = JSON.parse(String(r.candidates ?? "[]")) as unknown;
    if (Array.isArray(v)) cands = v.filter((c): c is BizCityConsultCandidate => !!c && typeof (c as { ref?: unknown }).ref === "string");
  } catch {
    /* dòng hỏng ⇒ không ứng viên */
  }
  return {
    id: Number(r.id),
    tenant_id: Number(r.tenant_id),
    account_id: String(r.account_id ?? ""),
    person_ref: String(r.person_ref ?? ""),
    domain: String(r.domain ?? ""),
    group_ref: String(r.group_ref ?? ""),
    need_keys: arr(r.need_keys),
    questions_asked: Number(r.questions_asked ?? 0),
    rounds: Number(r.rounds ?? 0),
    candidates: cands,
    suggested: arr(r.suggested),
    chosen: arr(r.chosen),
    outcome: String(r.outcome ?? ""),
    missing_ask: arr(r.missing_ask),
    created_at: String(r.created_at ?? ""),
    updated_at: String(r.updated_at ?? ""),
  };
}

const uni = (a: readonly string[], b: readonly string[]) => [...new Set([...a, ...b])];

/** Ghi một lần chọn (móc S95-G5). Trả id dòng; tenant/số rỗng ⇒ null. Không bao giờ ném ra lượt (caller bọc catch). */
export async function bizcityRecordConsultTrace(e: BizCityConsultTraceEvent, deps: BizCityConsultRecordDeps = {}): Promise<number | null> {
  if (!(e.tenantId > 0) || !e.accountId) return null;
  const now = deps.now ?? new Date();
  const at = now.toISOString();
  const person = bizcityConsultPersonRef(e.personRef);
  const needKeys = [...new Set(e.needKeys.map((k) => String(k).slice(0, 40)))].slice(0, 12);
  const group = e.groupRef && deps.groupOf ? await deps.groupOf(e.tenantId, e.accountId, e.groupRef).catch(() => null) : null;
  const groupRef = (group?.ref || e.groupRef || "").slice(0, 120);
  const missing = bizcityMissingAsk(needKeys, group ? group.askFirst : null);
  const excluded = new Set(e.excluded);
  const cands: BizCityConsultCandidate[] = e.candidates
    .slice(0, CONSULT_TRACE_MAX_CANDIDATES)
    .map((c) => ({ ref: c.ref, score: c.score, basis: c.basis ?? "", excluded: c.excluded ?? excluded.has(c.ref) }));
  const asking = e.belowThreshold && e.askNext.length > 0;
  const noMatch = e.belowThreshold && e.askNext.length === 0;
  const db = getDb();
  const open = person
    ? await db.get<Record<string, unknown>>(
        "SELECT * FROM consult_traces WHERE account_id = ? AND person_ref = ? AND domain = ? AND updated_at >= ? ORDER BY id DESC LIMIT 1",
        [e.accountId, person, e.domain, new Date(now.getTime() - CONSULT_SESSION_MS).toISOString()],
      )
    : undefined;
  const prev = open ? bizcityConsultRowOf(open) : null;
  if (prev && !["chosen", "ordered", "scenario_run"].includes(prev.outcome)) {
    const suggested = uni(prev.suggested, e.suggested);
    const outcome = suggested.length > 0 ? (prev.outcome === "no_match" ? null : prev.outcome || null) : noMatch ? "no_match" : prev.outcome || null;
    await db.run(
      "UPDATE consult_traces SET group_ref = ?, need_keys = ?, questions_asked = ?, rounds = ?, candidates = ?, suggested = ?, outcome = ?, missing_ask = ?, updated_at = ? WHERE id = ?",
      [
        groupRef || prev.group_ref,
        JSON.stringify(uni(prev.need_keys, needKeys)),
        prev.questions_asked + (asking && prev.suggested.length === 0 ? 1 : 0),
        prev.rounds + 1,
        JSON.stringify(cands),
        JSON.stringify(suggested),
        outcome,
        JSON.stringify(uni(prev.missing_ask, missing).slice(0, 6)),
        at,
        prev.id,
      ],
    );
    return prev.id;
  }
  const r = await db.run(
    "INSERT INTO consult_traces (tenant_id, account_id, person_ref, domain, group_ref, need_keys, questions_asked, rounds, candidates, suggested, chosen, outcome, missing_ask, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [e.tenantId, e.accountId, person, e.domain.slice(0, 20), groupRef, JSON.stringify(needKeys), asking ? 1 : 0, 1, JSON.stringify(cands), JSON.stringify(e.suggested), "[]", noMatch ? "no_match" : null, JSON.stringify(missing.slice(0, 6)), at, at],
  );
  return Number(r.lastInsertId ?? 0) || null;
}

/** send_product_card gửi thẻ cho ref đã gợi ý ⇒ `chosen` (phiên mới nhất trong 24 h có gợi ý ref đó). Trả số dòng đổi. */
export async function bizcityMarkConsultChosen(accountId: string, personRef: string, refs: readonly string[], now = new Date()): Promise<number> {
  const person = bizcityConsultPersonRef(personRef);
  if (!accountId || !person || refs.length === 0) return 0;
  const rows = await getDb().all<Record<string, unknown>>(
    "SELECT * FROM consult_traces WHERE account_id = ? AND person_ref = ? AND updated_at >= ? ORDER BY id DESC LIMIT 20",
    [accountId, person, new Date(now.getTime() - CONSULT_LATE_OUTCOME_MS).toISOString()],
  );
  const hit = rows.map(bizcityConsultRowOf).find((r) => r.suggested.some((s) => refs.includes(s)));
  if (!hit) return 0;
  const chosen = uni(hit.chosen, refs.filter((x) => hit.suggested.includes(x)));
  const outcome = hit.outcome === "ordered" ? "ordered" : "chosen";
  return (await getDb().run("UPDATE consult_traces SET chosen = ?, outcome = ?, updated_at = ? WHERE id = ?", [JSON.stringify(chosen), outcome, nowIso(), hit.id])).changes;
}

/** job_result đặt hàng thành công ⇒ mọi phiên của người đó (băm) trên tenant trong 24 h ⇒ `ordered` */
export async function bizcityMarkConsultOrdered(tenantId: number, personRefs: readonly string[], now = new Date()): Promise<number> {
  const refs = [...new Set(personRefs.map(bizcityConsultPersonRef).filter(Boolean))];
  if (!(tenantId > 0) || refs.length === 0) return 0;
  const marks = refs.map(() => "?").join(", ");
  return (
    await getDb().run(`UPDATE consult_traces SET outcome = 'ordered', updated_at = ? WHERE tenant_id = ? AND person_ref IN (${marks}) AND created_at >= ? AND (outcome IS NULL OR outcome <> 'ordered')`, [
      now.toISOString(),
      tenantId,
      ...refs,
      new Date(now.getTime() - CONSULT_LATE_OUTCOME_MS).toISOString(),
    ])
  ).changes;
}

/** Phiên im quá 24 h chưa có kết cục ⇒ có gợi ý: `declined`, không: `abandoned` (nhịp mỗi giờ) */
export async function bizcityFinalizeConsultTraces(now = new Date()): Promise<number> {
  const cut = new Date(now.getTime() - CONSULT_LATE_OUTCOME_MS).toISOString();
  const db = getDb();
  const a = await db.run("UPDATE consult_traces SET outcome = 'declined' WHERE (outcome IS NULL OR outcome = '') AND updated_at < ? AND suggested IS NOT NULL AND suggested <> '[]'", [cut]);
  const b = await db.run("UPDATE consult_traces SET outcome = 'abandoned' WHERE (outcome IS NULL OR outcome = '') AND updated_at < ?", [cut]);
  return a.changes + b.changes;
}

/** Retention (job dọn mỗi giờ của tenant): xoá vết cũ hơn `days` của một số */
export async function bizcityPruneConsultTraces(accountId: string, days: number, now = Date.now()): Promise<number> {
  const cut = new Date(now - days * 24 * 60 * 60_000).toISOString();
  return (await getDb().run("DELETE FROM consult_traces WHERE account_id = ? AND created_at < ?", [accountId, cut])).changes;
}

/** Vết trong cửa sổ (tenant, tuỳ chọn một số) - nguồn của báo cáo khoảng trống và trang Tư vấn */
export async function bizcityListConsultTraces(tenantId: number, sinceIso: string, accountId?: string, limit = 5000): Promise<BizCityConsultTraceRow[]> {
  const rows = accountId
    ? await getDb().all<Record<string, unknown>>("SELECT * FROM consult_traces WHERE tenant_id = ? AND account_id = ? AND created_at >= ? ORDER BY id DESC LIMIT ?", [tenantId, accountId, sinceIso, limit])
    : await getDb().all<Record<string, unknown>>("SELECT * FROM consult_traces WHERE tenant_id = ? AND created_at >= ? ORDER BY id DESC LIMIT ?", [tenantId, sinceIso, limit]);
  return rows.map(bizcityConsultRowOf);
}
