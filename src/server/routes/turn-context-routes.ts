/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 03:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-C2 (doc 20 §7, TC-11/TC-12) — /api/tuning/context: the "Ngữ cảnh & Trí nhớ" page of the cell dashboard.
// config (GET/PATCH, tuning group `context`, cell default → number override) · turns (the redacted diagnostic in agent_turns.meta.turn_context) · turns/:id (+ a READ-ONLY
// rebuild) · preview (read-only rebuild) · eval (pure fixtures S4–S6). No table, no job, no message, no meta write here; every error carries code/message/hint/help_code.
// Permission: the dashboard cookie is the cell-admin role (one role, no per-operator tenant ACL exists on the cell); a tenant/number on the query is only a filter that must
// exist and match — never a permission by itself (TC-4).
import { Hono, type Context } from "hono";
import { z } from "zod";
import { getAccount, listAccounts, type AccountConfig } from "../../config/account-store.js";
import { getCellTuning, getTuningForAccount, setAccountTuning, setTuning, validateTuning, type TuningValue } from "../../config/runtime-tuning-settings.js";
import { readAccountSetting } from "../../config/settings-cache.js";
import { TUNING_DEFS, type TuningKey } from "../../config/tuning-definitions.js";
import { env } from "../../config/env.js";
import { getDb } from "../../db/index.js";
import { previewTurnContext, TurnContextPreviewError, validateTurnContextXml, type TurnContextDiag } from "../../agent/turn-context/index.js";
import { createLogger } from "../../shared/logger.js";
import { checkPassword } from "../dashboard-auth.js";
import { clientRefs } from "../client-ref.js";
import { resolveClientIp } from "../client-ip.js";
import { anCuaAccount } from "../tenant-redact.js";
import { runTurnContextEval } from "../turn-context-eval.js";
// [2026-10-24 05:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S4 — "Tra lượt" (doc 35): the read-only support routes support/search · thread · turn/:id · adherence
import { resolveThreadRef, supportAdherence, supportScope, supportScopeDay, supportSearch, supportTurnByHash, normalizeTurnHash, supportThread, supportTurn, threadRef, type SupportTurnRow } from "../turn-context-support.js";
import { startOfDayUtc } from "../../shared/zone-time.js"; // [2026-10-25 12:01 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 — day window in BOT_TIMEZONE
import { kiemKhoangGiaTri } from "./tuning-routes.js";

const log = createLogger("turn-context-routes");
const HELP = "turn_context";
/** the 8 keys of doc 20 §5, in display order */
export const TC_KEYS = ["TURN_CONTEXT_ENABLED", "TURN_CONTEXT_MAX_RECENT", "TURN_CONTEXT_PRESERVE_LATEST", "TURN_CONTEXT_TOKEN_BUDGET", "TURN_CONTEXT_JOB_LIMIT", "TURN_CONTEXT_REVIVE_H", "TURN_CONTEXT_SNAPSHOT_H", "TURN_CONTEXT_INCLUDE_JOBS", "TURN_CONTEXT_DIAG_RETENTION_H", "TURN_CONTEXT_DIAG_REDACT"] as const satisfies readonly TuningKey[];
type TcKey = (typeof TC_KEYS)[number];
const PREFIX = "tuning_";
/** rows scanned per list request (the diagnostic lives ≤ DIAG_RETENTION_H, so this is a guard, not a page) */
const SCAN_CAP = 2000;

type Status = 400 | 401 | 403 | 404 | 409 | 500;
function fail(c: Context, status: Status, code: string, message: string, hint: string) {
  return c.json({ error: { code, message, hint, help_code: HELP } }, status);
}

/** a number as the dashboard may show it: a tenant's number is never printed by its label (R-GURU-PRIVATE / tenant-redact) */
function accountLabel(acc: Pick<AccountConfig, "id" | "label"> | null, id: string): string {
  if (!acc) return `Số ${id}`;
  return anCuaAccount(id) ? `Số …${id.slice(-4)}` : acc.label || id;
}
const threadLabel = (t: string): string => {
  const tail = t.replace(/[^0-9A-Za-z]/g, "").slice(-4);
  return tail ? `…${tail}` : "—";
};

// ---------- config ----------
type ConfigItem = { key: TcKey; label: string; hint: string; kind: "number" | "boolean"; min: number | null; max: number | null; unit: string | null; read_only: boolean; value: TuningValue; cell_value: TuningValue; source: "tenant default" | "number override"; updated_at: string | null };

async function updatedAtOf(accountId: string | null): Promise<Map<string, string>> {
  const keys = TC_KEYS.map((k) => PREFIX + k);
  const ph = keys.map(() => "?").join(",");
  const out = new Map<string, string>();
  try {
    const cell = await getDb().all<{ key: string; updated_at: string }>(`SELECT \`key\`, updated_at FROM runtime_settings WHERE \`key\` IN (${ph})`, keys);
    for (const r of cell) out.set(`cell:${r.key}`, String(r.updated_at ?? ""));
    if (accountId) {
      const acc = await getDb().all<{ key: string; updated_at: string }>(`SELECT \`key\`, updated_at FROM account_settings WHERE account_id = ? AND \`key\` IN (${ph})`, [accountId, ...keys]);
      for (const r of acc) out.set(`acc:${r.key}`, String(r.updated_at ?? ""));
    }
  } catch {
    /* updated_at is a courtesy: unknown ⇒ null */
  }
  return out;
}

async function configView(acc: AccountConfig | null) {
  const at = await updatedAtOf(acc?.id ?? null);
  const items: ConfigItem[] = TC_KEYS.map((key) => {
    const def = TUNING_DEFS[key]!;
    const cellValue = getCellTuning(key) as TuningValue;
    const override = acc ? readAccountSetting(acc.id, PREFIX + key) !== undefined : false;
    const value = (acc ? getTuningForAccount(acc.id, key) : cellValue) as TuningValue;
    return {
      key,
      label: def.label,
      hint: def.hint,
      kind: def.kind === "number" ? "number" : "boolean",
      min: def.kind === "number" ? def.min : null,
      max: def.kind === "number" ? def.max : null,
      unit: def.kind === "number" ? (def.unit ?? null) : null,
      read_only: !!def.readOnly,
      value,
      cell_value: cellValue,
      source: override ? "number override" : "tenant default",
      updated_at: (override ? at.get(`acc:${PREFIX}${key}`) : at.get(`cell:${PREFIX}${key}`)) || null,
    };
  });
  const v = (k: TcKey) => Number(items.find((i) => i.key === k)!.value);
  const warnings: string[] = [];
  if (v("TURN_CONTEXT_PRESERVE_LATEST") > v("TURN_CONTEXT_MAX_RECENT")) warnings.push("preserve_gt_max");
  if (v("TURN_CONTEXT_TOKEN_BUDGET") < 500) warnings.push("budget_lt_500");
  return {
    scope: acc ? "number" : "tenant_default",
    account: acc ? { account_id: acc.id, label: accountLabel(acc, acc.id), tenant_id: Number(acc.tenantId) } : null,
    items,
    invariants: { include_file_content: false, diag_redact: true },
    warnings,
  };
}

const patchSchema = z.object({
  account: z.union([z.string().min(1).max(64), z.number().int().transform(String)]).optional().nullable(),
  values: z.record(z.string(), z.union([z.number(), z.boolean(), z.null()])),
  validate_only: z.boolean().optional(),
});

// ---------- turns ----------
type TurnRow = { id: number; tenant_id: number; account_id: string; thread_id: string; created_at: string; meta: string | null };
export type TurnContextListRow = Omit<TurnContextDiag, "contract"> & { turn_db_id: number; created_at: string; tenant_id: number; account_id: string; account_label: string; thread_id: string; thread_label: string };

function diagOf(meta: string | null): TurnContextDiag | null {
  if (!meta || !meta.includes('"turn_context"')) return null;
  try {
    const m = JSON.parse(meta) as { turn_context?: TurnContextDiag };
    const d = m?.turn_context;
    return d && typeof d === "object" && typeof d.turn_id === "string" ? d : null;
  } catch {
    return null;
  }
}

function listRow(r: TurnRow, d: TurnContextDiag, accs: Map<string, AccountConfig>): TurnContextListRow {
  return {
    turn_db_id: Number(r.id),
    created_at: String(r.created_at),
    tenant_id: Number(r.tenant_id),
    account_id: String(r.account_id),
    account_label: accountLabel(accs.get(String(r.account_id)) ?? null, String(r.account_id)),
    thread_id: String(r.thread_id),
    thread_label: threadLabel(String(r.thread_id)),
    turn_id: String(d.turn_id),
    built_at: String(d.built_at ?? ""),
    message_count: Number(d.message_count) || 0,
    truncated: !!d.truncated,
    job_count: Number(d.job_count) || 0,
    jobs_complete: d.jobs_complete !== false,
    ref_count: Number(d.ref_count) || 0,
    refs: Array.isArray(d.refs) ? d.refs.filter((x) => typeof x === "string").slice(0, 20) : [],
    source_checks: Array.isArray(d.source_checks) ? d.source_checks.slice(0, 8) : [],
    token_estimate: Number(d.token_estimate) || 0,
    build_ms: Number(d.build_ms) || 0,
    policy_version: String(d.policy_version ?? ""),
    route: typeof d.route === "string" ? d.route : null,
    valid: d.valid !== false,
    ...(Array.isArray(d.errors) && d.errors.length ? { errors: d.errors.slice(0, 5) } : {}),
  };
}

const isDirect = (route: string | null): boolean => !!route && (route.startsWith("direct") || route.startsWith("status"));
const ISO = /^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/;

/** tenant/account of a filter: must exist and match each other; null ⇒ no filter. A Response ⇒ refused. */
async function scopeFilter(c: Context, tenantRaw: string | undefined, accountRaw: string | undefined): Promise<{ tenantId: number | null; account: AccountConfig | null } | Response> {
  let tenantId: number | null = null;
  if (tenantRaw !== undefined && tenantRaw !== "") {
    tenantId = Number(tenantRaw);
    if (!Number.isInteger(tenantId) || tenantId < 0) return fail(c, 400, "query_invalid", "Mã doanh nghiệp không hợp lệ.", "Chọn lại doanh nghiệp ở thanh lọc.");
  }
  let account: AccountConfig | null = null;
  if (accountRaw) {
    account = await getAccount(accountRaw);
    if (!account) return fail(c, 404, "account_not_found", "Không thấy số Zalo này trên cell.", "Chọn lại số ở thanh lọc.");
    if (tenantId !== null && Number(account.tenantId) !== tenantId) return fail(c, 404, "account_not_in_tenant", "Số này không thuộc doanh nghiệp đang chọn.", "Chọn số của đúng doanh nghiệp.");
  }
  if (tenantId !== null && tenantId > 0 && !account) {
    const known = await getDb().get<{ n: number }>("SELECT 1 AS n FROM tenants WHERE key_id = ?", [tenantId]).catch(() => undefined);
    const hasAcc = (await listAccounts()).some((a) => Number(a.tenantId) === tenantId);
    if (!known && !hasAcc) return fail(c, 404, "tenant_not_found", "Không có doanh nghiệp này trên cell.", "Chọn doanh nghiệp trong danh sách.");
  }
  return { tenantId, account };
}

// [2026-10-24 09:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-W6 — real XML only through POST /xml-real (password + pledge on EVERY use, no XML in preview / turns). Neutral denial; failures limited per IP.
const XML_DENIED = { code: "xml_real_denied", message: "Mật khẩu không đúng hoặc chưa cam kết.", hint: "Nhập lại mật khẩu quản trị và tick cam kết.", help_code: HELP };
const XML_FAIL_MAX = 5;
const XML_FAIL_WINDOW_MS = 15 * 60_000;
const xmlFailures = new Map<string, number[]>();
function xmlFailuresOf(ip: string, now: number): number[] {
  const list = (xmlFailures.get(ip) ?? []).filter((t) => now - t < XML_FAIL_WINDOW_MS);
  if (list.length) xmlFailures.set(ip, list);
  else xmlFailures.delete(ip);
  return list;
}
/** exported for tests: the audit lines never carry text or the password */
export function realXmlLogLine(a: { kind: string; ip: string; account: string; tenant?: number; turnId?: number; preview?: boolean; at?: Date }) {
  return { event: "turn_context_xml_real", kind: a.kind, who: "dashboard", ip: a.ip, ...(a.tenant !== undefined ? { tenant: a.tenant } : {}), ...(a.turnId !== undefined ? { turn_id: a.turnId } : {}), ...(a.preview ? { preview: true } : {}), account: a.account, at: (a.at ?? new Date()).toISOString() };
}
/** test hook */
export function resetXmlRealLimiter(): void {
  xmlFailures.clear();
}

const PREVIEW_ERR: Record<string, { status: 400 | 404; message: string; hint: string }> = {
  account_not_found: { status: 404, message: "Không thấy số Zalo này trên cell.", hint: "Chọn lại số ở thanh lọc." },
  account_not_in_tenant: { status: 404, message: "Số này không thuộc doanh nghiệp đang chọn.", hint: "Chọn số của đúng doanh nghiệp." },
  thread_invalid: { status: 400, message: "Mã cuộc trò chuyện không hợp lệ.", hint: "Chọn một cuộc trò chuyện trong danh sách." },
};

async function rebuild(tenantId: number, accountId: string, threadId: string) {
  const now = new Date();
  try {
    const p = await previewTurnContext({ tenantId, accountId, threadId, now });
    const v = validateTurnContextXml(p.xml_redacted);
    return { ok: true as const, xml_real: p.xml, xml_redacted: p.xml_redacted, diag: p.diag, validation: { valid: v.valid, errors: v.errors.slice(0, 5) }, rebuilt_at: now.toISOString(), label: `tái dựng lúc ${now.toISOString()}` };
  } catch (e) {
    const code = e instanceof TurnContextPreviewError ? e.code : "preview_failed";
    const m = PREVIEW_ERR[code] ?? { status: 400 as const, message: "Chưa tái dựng được Turn Context.", hint: "Thử lại; nếu lặp, xem log cell (event turn_context)." };
    return { ok: false as const, code, status: m.status, message: m.message, hint: m.hint };
  }
}

// [2026-10-24 05:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S4 — support range: [from, to), default the last `hours`; bad ISO ⇒ a 4-field 400
const THREAD_ID = /^[\w.:@-]{1,64}$/;
function rangeOf(c: Context, fromRaw: string | undefined, toRaw: string | undefined, hours: number): { from: string; to: string } | Response {
  const from = (fromRaw ?? "").trim();
  const to = (toRaw ?? "").trim();
  if ((from && !ISO.test(from)) || (to && !ISO.test(to))) return fail(c, 400, "query_invalid", "Khoảng thời gian không hợp lệ.", "Chọn lại khoảng thời gian.");
  const now = Date.now();
  return { from: from || new Date(now - hours * 3_600_000).toISOString(), to: to || new Date(now + 60_000).toISOString() };
}
const retentionH = (): number => Number(getCellTuning("TURN_CONTEXT_DIAG_RETENTION_H")) || 0;
const supportReadFailed = (c: Context) => fail(c, 500, "support_read_failed", "Chưa đọc được lượt của cell.", "Thử lại sau ít phút; nếu lặp, xem log cell.");

const previewSchema = z.union([
  z.object({ turnDbId: z.number().int().positive() }),
  z.object({ tenantId: z.number().int().min(0), accountId: z.union([z.string().min(1).max(64), z.number().int().transform(String)]), threadId: z.string().min(1).max(64) }),
]);

export const turnContextRoutes = new Hono()
  // [2026-10-24 03:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-C3 — filter ①: tenants and their numbers (labels redacted per tenant-redact)
  .get("/scope", async (c) => {
    const accs = await listAccounts();
    const ids = [...new Set(accs.map((a) => Number(a.tenantId)))].sort((a, b) => a - b);
    const refs = await clientRefs(ids.filter((t) => t > 0));
    return c.json({
      tenants: ids.map((t) => ({
        tenant_id: t,
        label: t === 0 ? "Cell (số riêng)" : (refs.get(t)?.label ?? `k-${t}`),
        accounts: accs.filter((a) => Number(a.tenantId) === t).map((a) => ({ account_id: a.id, label: accountLabel(a, a.id) })),
      })),
    });
  })

  .get("/config", async (c) => {
    const id = (c.req.query("account") ?? "").trim();
    let acc: AccountConfig | null = null;
    if (id) {
      acc = await getAccount(id);
      if (!acc) return fail(c, 404, "account_not_found", "Không thấy số Zalo này trên cell.", "Chọn lại số ở thanh lọc.");
    }
    return c.json(await configView(acc));
  })

  // [2026-10-24 03:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-C2 — PATCH: same range/readOnly law as /api/tuning, cross rule preserve ≤ max on the MERGED values of this scope, audit line
  .patch("/config", async (c) => {
    const parsed = patchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return fail(c, 400, "body_invalid", "Dữ liệu gửi lên không hợp lệ.", "Tải lại trang rồi sửa lại.");
    const { values, validate_only } = parsed.data;
    const accountId = parsed.data.account ? String(parsed.data.account) : "";
    const acc = accountId ? await getAccount(accountId) : null;
    if (accountId && !acc) return fail(c, 404, "account_not_found", "Không thấy số Zalo này trên cell.", "Chọn lại số ở thanh lọc.");
    const unknown = Object.keys(values).filter((k) => !(TC_KEYS as readonly string[]).includes(k));
    if (unknown.length) return fail(c, 400, "key_unknown", `Không có tham số Turn Context: ${unknown.join(", ").slice(0, 80)}.`, "Chỉ sửa 8 khoá của nhóm Turn Context.");
    if (!Object.keys(values).length) return fail(c, 400, "body_invalid", "Chưa có thay đổi nào.", "Sửa một ô rồi bấm Lưu.");
    const readOnly = Object.keys(values).filter((k) => TUNING_DEFS[k as TcKey]?.readOnly);
    if (readOnly.length) return fail(c, 400, "key_read_only", "Che chẩn đoán luôn bật ở bản này, không đổi được.", "Bỏ thay đổi ô \"Che chẩn đoán\" rồi lưu lại.");
    const range = kiemKhoangGiaTri(values);
    if (range.length) return fail(c, 400, "value_out_of_range", range.join(" · ").slice(0, 120), "Sửa ô bị báo về đúng khoảng cho phép.");
    // the merged values of THIS scope: number ⇒ effective number values, cell ⇒ cell values; null = drop the override ⇒ the value underneath
    const merged = Object.fromEntries(
      TC_KEYS.map((k) => {
        const v = values[k];
        const under = (acc ? getCellTuning(k) : env[k]) as TuningValue;
        const now = (acc ? getTuningForAccount(acc.id, k) : getCellTuning(k)) as TuningValue;
        return [k, v === undefined ? now : v === null ? under : v];
      }),
    ) as Record<string, TuningValue>;
    const cross = validateTuning(merged);
    if (cross.length) return fail(c, 400, "cross_rule", cross[0]!.slice(0, 120), "Giảm \"Luôn giữ tin mới nhất\" hoặc tăng \"Số tin trong Turn Context\".");
    if (validate_only) return c.json({ ok: true, validate_only: true, ...(await configView(acc)) });
    for (const [k, v] of Object.entries(values)) {
      if (acc) await setAccountTuning(acc.id, Number(acc.tenantId), k as TuningKey, v);
      else await setTuning(k as TuningKey, v);
    }
    log.info({ event: "turn_context_config", actor: "dashboard_admin", ip: resolveClientIp(c), scope: acc ? "number" : "tenant_default", account: acc?.id ?? null, keys: Object.keys(values) }, "Đã đổi cấu hình Turn Context từ dashboard");
    return c.json({ ok: true, ...(await configView(acc)) });
  })

  .get("/turns", async (c) => {
    const q = c.req.query();
    const sc = await scopeFilter(c, q.tenant, q.account);
    if (sc instanceof Response) return sc;
    const from = q.from ?? "";
    const to = q.to ?? "";
    if ((from && !ISO.test(from)) || (to && !ISO.test(to))) return fail(c, 400, "query_invalid", "Khoảng thời gian không hợp lệ.", "Chọn lại khoảng thời gian.");
    const limit = Math.min(100, Math.max(1, Number(q.limit ?? 25) || 25));
    const offset = Math.max(0, Number(q.offset ?? 0) || 0);
    const where = ["meta LIKE ?"];
    const args: (string | number)[] = ['%"turn_context"%'];
    if (sc.tenantId !== null) (where.push("tenant_id = ?"), args.push(sc.tenantId));
    if (sc.account) (where.push("account_id = ?"), args.push(sc.account.id));
    if (from) (where.push("created_at >= ?"), args.push(from));
    if (to) (where.push("created_at < ?"), args.push(to));
    let rows: TurnRow[];
    try {
      rows = await getDb().all<TurnRow>(`SELECT id, tenant_id, account_id, thread_id, created_at, meta FROM agent_turns WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT ${SCAN_CAP}`, args);
    } catch {
      return fail(c, 500, "turn_context_unreadable", "Chưa đọc được danh sách lượt.", "Bấm tải lại; nếu lặp, xem log cell.");
    }
    const accs = new Map((await listAccounts()).map((a) => [a.id, a]));
    const all = rows.flatMap((r) => {
      const d = diagOf(r.meta);
      return d ? [listRow(r, d, accs)] : [];
    });
    const threads = new Map<string, { thread_id: string; label: string; turns: number }>();
    for (const r of all) {
      const t = threads.get(r.thread_id) ?? { thread_id: r.thread_id, label: r.thread_label, turns: 0 };
      t.turns++;
      threads.set(r.thread_id, t);
    }
    const thread = (q.thread ?? "").trim();
    const needle = (q.q ?? "").trim().toLowerCase();
    const filtered = all.filter((r) => (!thread || r.thread_id === thread) && (!needle || r.turn_id.toLowerCase().includes(needle) || String(r.turn_db_id) === needle));
    const newest = filtered[0];
    return c.json({
      total: filtered.length,
      limit,
      offset,
      scan_capped: rows.length >= SCAN_CAP,
      counters: {
        turns: filtered.length,
        jobs_latest: newest ? newest.job_count : 0,
        jobs_incomplete: filtered.filter((r) => !r.jobs_complete).length,
        direct: filtered.filter((r) => isDirect(r.route)).length,
        truncated: filtered.filter((r) => r.truncated).length,
        invalid: filtered.filter((r) => !r.valid).length,
        file_content_bytes: 0,
      },
      threads: [...threads.values()].sort((a, b) => b.turns - a.turns).slice(0, 50),
      items: filtered.slice(offset, offset + limit),
    });
  })

  .get("/turns/:id", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0) return fail(c, 400, "query_invalid", "Mã lượt không hợp lệ.", "Chọn một lượt trong danh sách.");
    const r = await getDb().get<TurnRow>("SELECT id, tenant_id, account_id, thread_id, created_at, meta FROM agent_turns WHERE id = ?", [id]).catch(() => undefined);
    if (!r) return fail(c, 404, "turn_not_found", "Không thấy lượt này.", "Chọn lại một lượt trong danh sách.");
    const d = diagOf(r.meta);
    if (!d) return fail(c, 404, "turn_context_missing", "Lượt này không có chẩn đoán Turn Context (đã quá thời gian giữ hoặc Turn Context đang tắt).", "Chọn một lượt mới hơn.");
    const accs = new Map((await listAccounts()).map((a) => [a.id, a]));
    const item = listRow(r, d, accs);
    // the historic XML is not stored (TC-11): this is a fresh read-only rebuild of the same number + conversation, labelled as such
    const rb = await rebuild(Number(r.tenant_id), String(r.account_id), String(r.thread_id));
    return c.json({ item, xml_redacted: rb.ok ? rb.xml_redacted : "", rebuild: rb.ok ? { ok: true, rebuilt_at: rb.rebuilt_at, label: rb.label, diag: rb.diag, validation: rb.validation } : { ok: false, error: { code: rb.code, message: rb.message, hint: rb.hint, help_code: HELP } } });
  })

  // [2026-10-24 05:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S4 (doc 35 ①) — find conversations by tenant + phone digits / number label / customer name, failed-turn counts by tc-adherence@1
  .get("/support/search", async (c) => {
    const q = c.req.query();
    const sc = await scopeFilter(c, q.tenant, undefined);
    if (sc instanceof Response) return sc;
    const range = rangeOf(c, q.from, q.to, 24);
    if (range instanceof Response) return range;
    const text = (q.q ?? "").trim().slice(0, 80);
    const accounts = (await listAccounts()).filter((a) => sc.tenantId === null || Number(a.tenantId) === sc.tenantId);
    try {
      const r = await supportSearch({ accounts, tenantId: sc.tenantId, q: text, from: range.from, to: range.to, failOnly: q.fail === "1" });
      return c.json({ ...r, from: range.from, to: range.to, retention_h: retentionH() });
    } catch {
      return supportReadFailed(c);
    }
  })

  // [2026-10-24 05:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S4 (doc 35 ②) — one conversation's timeline (default the last 7 days = the longest diagnostic retention)
  .get("/support/thread", async (c) => {
    const q = c.req.query();
    if (!q.account) return fail(c, 400, "query_invalid", "Thiếu số Zalo của cuộc trò chuyện.", "Chọn một cuộc trò chuyện trong kết quả tìm.");
    const sc = await scopeFilter(c, q.tenant, q.account);
    if (sc instanceof Response) return sc;
    const thread = (q.thread ?? "").trim();
    if (!THREAD_ID.test(thread)) return fail(c, 400, "thread_invalid", "Mã cuộc trò chuyện không hợp lệ.", "Chọn một cuộc trò chuyện trong kết quả tìm.");
    const range = rangeOf(c, q.from, q.to, 168);
    if (range instanceof Response) return range;
    try {
      // [2026-10-24 05:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S4 — the URL carries th-<ref>, never the raw uid
      const threadId = await resolveThreadRef(sc.account!.id, thread);
      if (!threadId) return fail(c, 404, "thread_not_found", "Không thấy cuộc trò chuyện này (hoặc đã hết hạn giữ chẩn đoán).", "Tìm lại số / tên khách rồi chọn cuộc trò chuyện.");
      const r = await supportThread({ accountId: sc.account!.id, threadId, from: range.from, to: range.to });
      return c.json({ ...r, account_id: sc.account!.id, thread_ref: threadRef(sc.account!.id, threadId), from: range.from, to: range.to, retention_h: retentionH() });
    } catch {
      return supportReadFailed(c);
    }
  })

  // [2026-10-24 05:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S4 (doc 35 ③) — Đã thấy · Đã làm · Đã nói · Chấm + case code; ?full=1 ("Hiện đầy đủ tin") leaves an audit line
  .get("/support/turn/:id", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0) return fail(c, 400, "query_invalid", "Mã lượt không hợp lệ.", "Chọn một lượt trong dòng thời gian.");
    let r: SupportTurnRow | undefined;
    try {
      r = await getDb().get<SupportTurnRow>("SELECT id, tenant_id, account_id, thread_id, created_at, meta, input_tokens FROM agent_turns WHERE id = ?", [id]);
    } catch {
      return supportReadFailed(c);
    }
    if (!r) return fail(c, 404, "turn_not_found", "Không thấy lượt này.", "Chọn lại một lượt trong dòng thời gian.");
    const tenantRaw = c.req.query("tenant");
    if (tenantRaw !== undefined && tenantRaw !== "" && Number(tenantRaw) !== Number(r.tenant_id)) return fail(c, 404, "turn_not_in_tenant", "Lượt này không thuộc doanh nghiệp đang chọn.", "Chọn đúng doanh nghiệp rồi mở lại lượt.");
    const full = c.req.query("full") === "1";
    if (full) log.info({ event: "turn_context_support_full", who: "dashboard", ip: resolveClientIp(c), turn: id, at: new Date().toISOString() }, "Hiện đầy đủ tin của một lượt (Tra lượt)");
    const acc = await getAccount(String(r.account_id));
    const out = await supportTurn(r, acc, full, HELP);
    if (!out) return fail(c, 404, "turn_context_missing", `Lượt này không còn chẩn đoán Turn Context (giữ ${retentionH()} giờ, hoặc Turn Context đang tắt).`, "Tăng \"Giữ chẩn đoán\" ở tab Cấu hình (tối đa 168 giờ) rồi chọn một lượt mới hơn.");
    return c.json({ ...out, retention_h: retentionH() });
  })

  // [2026-10-24 05:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S4 (doc 35 ④, doc 55 §4) — tc-adherence@1 over the last N days: summary, per day, per number, per check, failed turns
  .get("/support/adherence", async (c) => {
    const q = c.req.query();
    const sc = await scopeFilter(c, q.tenant, q.account);
    if (sc instanceof Response) return sc;
    const days = Math.min(30, Math.max(1, Math.trunc(Number(q.days ?? 7)) || 7));
    const accs = new Map((await listAccounts()).map((a) => [a.id, a]));
    const r = await supportAdherence({ tenantId: sc.tenantId, accountId: sc.account?.id ?? null }, days, accs);
    return c.json({ ...r, retention_h: retentionH() });
  })

  // [2026-10-25 12:01 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 B4 (doc 50 §9) — "Tra phạm vi": one turn as six steps + candidates / pass-B reads / tokens; same auth, tenant check and redaction as /support/turn
  .get("/support/scope/:id", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0) return fail(c, 400, "query_invalid", "Mã lượt không hợp lệ.", "Chọn một lượt trong danh sách.");
    let r: SupportTurnRow | undefined;
    try {
      r = await getDb().get<SupportTurnRow>("SELECT id, tenant_id, account_id, thread_id, created_at, meta, input_tokens FROM agent_turns WHERE id = ?", [id]);
    } catch {
      return supportReadFailed(c);
    }
    if (!r) return fail(c, 404, "turn_not_found", "Không thấy lượt này.", "Chọn lại một lượt trong danh sách.");
    const tenantRaw = c.req.query("tenant");
    if (tenantRaw !== undefined && tenantRaw !== "" && Number(tenantRaw) !== Number(r.tenant_id)) return fail(c, 404, "turn_not_in_tenant", "Lượt này không thuộc doanh nghiệp đang chọn.", "Chọn đúng doanh nghiệp rồi mở lại lượt.");
    const out = await supportScope(r, await getAccount(String(r.account_id)), HELP);
    if (!out) return fail(c, 404, "turn_context_missing", `Lượt này không còn chẩn đoán Turn Context (giữ ${retentionH()} giờ, hoặc Turn Context đang tắt).`, "Chọn một lượt mới hơn.");
    return c.json({ ...out, retention_h: retentionH() });
  })
  // [2026-10-25 01:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C8 — "Dán mã lượt": the 12-hex turn_hash the site prints ⇒ the turn (scan of the diagnostic window); 400 bad code · 404 not in the window
  .get("/support/scope-by-hash", async (c) => {
    const hash = normalizeTurnHash(c.req.query("hash") ?? "");
    if (!hash) return fail(c, 400, "turn_hash_invalid", "Mã lượt không hợp lệ.", "Dán đúng 12 ký tự 0-9 a-f mà website hiện ở dòng Phạm vi tri thức.");
    const q = c.req.query();
    const sc = await scopeFilter(c, q.tenant, q.account);
    if (sc instanceof Response) return sc;
    try {
      const r = await supportTurnByHash(hash, sc.tenantId, retentionH());
      if ("not_found" in r) return fail(c, 404, "turn_not_found", `Không thấy lượt có mã này trong ${r.window_h} giờ chẩn đoán gần nhất.`, r.capped ? "Chọn đúng doanh nghiệp (hoặc số) để thu hẹp rồi dán lại." : "Lượt cũ hơn thời gian giữ chẩn đoán thì không còn; chọn doanh nghiệp đúng rồi thử lại.");
      return c.json({ ...r, retention_h: retentionH() });
    } catch {
      return supportReadFailed(c);
    }
  })
  // one day (BOT_TIMEZONE) of turns: candidates → picked → read by pass B; ?date=YYYY-MM-DD (default today)
  .get("/support/scope-day", async (c) => {
    const q = c.req.query();
    const sc = await scopeFilter(c, q.tenant, q.account);
    if (sc instanceof Response) return sc;
    const date = q.date ?? "";
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail(c, 400, "query_invalid", "Ngày không hợp lệ.", "Chọn ngày dạng YYYY-MM-DD.");
    const anchor = date ? new Date(`${date}T12:00:00Z`) : new Date();
    const from = startOfDayUtc(env.BOT_TIMEZONE, anchor);
    const to = new Date(Date.parse(from) + 86_400_000).toISOString();
    try {
      const accs = new Map((await listAccounts()).map((a) => [a.id, a]));
      const r = await supportScopeDay({ tenantId: sc.tenantId, accountId: sc.account?.id ?? null }, from, to, accs);
      return c.json({ ...r, date: date || null, retention_h: retentionH() });
    } catch {
      return supportReadFailed(c);
    }
  })

  .post("/preview", async (c) => {
    const parsed = previewSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return fail(c, 400, "body_invalid", "Thiếu số Zalo hoặc cuộc trò chuyện.", "Chọn số và một cuộc trò chuyện rồi bấm Tái dựng.");
    let tenantId: number;
    let accountId: string;
    let threadId: string;
    if ("turnDbId" in parsed.data) {
      const r = await getDb().get<TurnRow>("SELECT id, tenant_id, account_id, thread_id, created_at, meta FROM agent_turns WHERE id = ?", [parsed.data.turnDbId]).catch(() => undefined);
      if (!r) return fail(c, 404, "turn_not_found", "Không thấy lượt này.", "Chọn lại một lượt trong danh sách.");
      tenantId = Number(r.tenant_id);
      accountId = String(r.account_id);
      threadId = String(r.thread_id);
    } else {
      tenantId = parsed.data.tenantId;
      accountId = String(parsed.data.accountId);
      threadId = parsed.data.threadId;
    }
    const rb = await rebuild(tenantId, accountId, threadId);
    if (!rb.ok) return fail(c, rb.status as Status, rb.code, rb.message, rb.hint);
    return c.json({ ok: true, xml_redacted: rb.xml_redacted, diag: rb.diag, validation: rb.validation, rebuilt_at: rb.rebuilt_at, label: rb.label });
  })

  // [2026-10-24 09:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-W6 — the ONLY door of the real XML
  .post("/xml-real", async (c) => {
    const ip = resolveClientIp(c);
    const now = Date.now();
    if (xmlFailuresOf(ip, now).length >= XML_FAIL_MAX) return c.json({ error: XML_DENIED }, 429);
    const denied = () => {
      const list = xmlFailuresOf(ip, now);
      list.push(now);
      xmlFailures.set(ip, list);
      log.warn({ event: "turn_context_xml_real_denied", ip, at: new Date(now).toISOString() }, "Từ chối XML thật của Turn Context");
      return c.json({ error: XML_DENIED }, 403);
    };
    const body = (await c.req.json().catch(() => null)) as { kind?: unknown; turn_id?: unknown; preview?: unknown; password?: unknown; pledge?: unknown } | null;
    if (!body || body.pledge !== true || typeof body.password !== "string" || !body.password || !checkPassword(body.password)) return denied();
    const kind = body.kind === "copy" || body.kind === "export" || body.kind === "view" ? body.kind : null;
    const target = z.union([z.object({ turnDbId: z.number().int().positive() }), z.object({ tenantId: z.number().int().min(0), accountId: z.union([z.string(), z.number()]), threadId: z.string().min(1).max(64) })]).safeParse(body.turn_id !== undefined ? { turnDbId: body.turn_id } : body.preview);
    if (!kind || !target.success) return fail(c, 400, "body_invalid", "Thiếu loại thao tác hoặc lượt cần lấy XML.", "Chọn một lượt hoặc bản dựng rồi thử lại.");
    let tenantId: number;
    let accountId: string;
    let threadId: string;
    let ref: { turnId?: number; preview?: boolean };
    if ("turnDbId" in target.data) {
      const r = await getDb().get<TurnRow>("SELECT id, tenant_id, account_id, thread_id, created_at, meta FROM agent_turns WHERE id = ?", [target.data.turnDbId]).catch(() => undefined);
      if (!r) return fail(c, 404, "turn_not_found", "Không thấy lượt này.", "Chọn lại một lượt trong danh sách.");
      tenantId = Number(r.tenant_id);
      accountId = String(r.account_id);
      threadId = String(r.thread_id);
      ref = { turnId: target.data.turnDbId };
    } else {
      tenantId = target.data.tenantId;
      accountId = String(target.data.accountId);
      threadId = target.data.threadId;
      ref = { preview: true };
    }
    // [2026-10-24 09:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-W6b — chủ: "đã cam kết, nhập mật khẩu admin rồi thì nên mở" (cả số của TENANT); mật khẩu + cam kết + giới hạn 5/15 phút + dòng audit (có tenant) giữ nguyên
    // (no tenant block here any more: once the admin password and the pledge passed, the real XML opens for tenant numbers too; the support trace and the masked views are unchanged)
    const rb = await rebuild(tenantId, accountId, threadId);
    if (!rb.ok) return fail(c, rb.status as Status, rb.code, rb.message, rb.hint);
    log.info(realXmlLogLine({ kind, ip, account: accountId, tenant: tenantId, ...ref }), "Hiện XML thật của Turn Context (không lưu)");
    return c.json({ ok: true, xml: rb.xml_real });
  })

  .post("/eval", async (c) => {
    const parsed = z.object({ case: z.enum(["S1", "S2", "S3", "S4", "S5", "S6"]) }).safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return fail(c, 400, "body_invalid", "Không có kịch bản này.", "Chọn một kịch bản S1–S6.");
    return c.json({ ok: true, result: await runTurnContextEval(parsed.data.case) });
  });

