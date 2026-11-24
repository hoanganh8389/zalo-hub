/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 01:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B5/B12 — mốc chính sách token (60 §3.1, 62 §4)
//
// Mỗi lần chỉnh token bonus / tỷ giá cell = MỘT mốc mới (`INSERT`), có hiệu lực từ `effective_from` (≥ lúc tạo, không lùi
// ngày). Không có hàm sửa / xoá: mốc cũ và mọi hàng sổ đã ghi là bất biến. Phạm vi: `global` (mọi tenant) và `tenant`
// (thắng global). `account` để dành - bị từ chối. "Theo chung" của một tenant = một mốc tenant mới `follow_global = 1`:
// resolve trả mốc CHUNG đang chạy TẠI THỜI ĐIỂM LƯỢT (không phải lúc bấm). Chưa có mốc nào ⇒ 0 %, hàng sổ vẫn ghi.
import { getDb } from "../../db/index.js";
import { brainLogger } from "../log.js";
import { pctToBp } from "./ledger-math.js";

const log = brainLogger("token-policy");

export type PolicyScope = "global" | "tenant";

export type TokenPolicy = {
  id: number;
  scope: PolicyScope;
  /** 0 = global */
  tenantId: number;
  tenantLabel: string;
  followGlobal: boolean;
  markupBp: number;
  /** tỷ giá cell × 100; null khi mốc "theo chung" (lấy của mốc chung) */
  usdVndRateC: number | null;
  effectiveFrom: string;
  createdAt: string;
  createdBy: string;
  note: string;
};

export type ResolvedPolicy = {
  /** mốc có số thật được dùng (mốc chung khi tenant "theo chung"); null ⇒ chưa có mốc */
  policy: TokenPolicy | null;
  source: "tenant" | "global" | "none";
  /** mốc tenant `follow_global` đã đưa lượt về mốc chung (để UI ghi "theo chung từ …") */
  via: TokenPolicy | null;
  policyId: number | null;
  markupBp: number;
  usdVndRateC: number | null;
};

type Row = {
  id: number;
  scope: string;
  tenant_id: number;
  tenant_label: string;
  follow_global: number;
  markup_bp: number;
  usd_vnd_rate_c: number | null;
  effective_from: string;
  created_at: string;
  created_by: string;
  note: string;
};

const CACHE_MS = 60_000;
let cache: { at: number; list: TokenPolicy[] } | null = null;

function toPolicy(r: Row): TokenPolicy {
  return {
    id: Number(r.id),
    scope: r.scope === "tenant" ? "tenant" : "global",
    tenantId: Number(r.tenant_id),
    tenantLabel: r.tenant_label ?? "",
    followGlobal: Number(r.follow_global) === 1,
    markupBp: Number(r.markup_bp),
    usdVndRateC: r.usd_vnd_rate_c === null || r.usd_vnd_rate_c === undefined ? null : Number(r.usd_vnd_rate_c),
    effectiveFrom: r.effective_from,
    createdAt: r.created_at,
    createdBy: r.created_by ?? "",
    note: r.note ?? "",
  };
}

/** Mọi mốc, cũ trước (cache 60 s; xoá ngay khi tạo mốc). Đọc TRƯỚC giao dịch ghi sổ - SQLite chặn getDb() bên trong withTx. */
export async function loadPolicies(force = false): Promise<TokenPolicy[]> {
  if (!force && cache && Date.now() - cache.at < CACHE_MS) return cache.list;
  const rows = await getDb().all<Row>("SELECT * FROM token_policies WHERE scope IN ('global', 'tenant') ORDER BY effective_from ASC, id ASC");
  cache = { at: Date.now(), list: rows.map(toPolicy) };
  return cache.list;
}

export function clearPolicyCache(): void {
  cache = null;
}

function latest(list: readonly TokenPolicy[], pick: (p: TokenPolicy) => boolean, atIso: string): TokenPolicy | null {
  let best: TokenPolicy | null = null;
  for (const p of list) {
    if (!pick(p) || p.effectiveFrom > atIso) continue;
    if (!best || p.effectiveFrom > best.effectiveFrom || (p.effectiveFrom === best.effectiveFrom && p.id > best.id)) best = p;
  }
  return best;
}

/** Thuần: mốc của một lượt lúc `atIso` - tenant (`effective_from ≤ at` mới nhất) thắng chung; `follow_global` ⇒ chung tại `at` */
export function resolvePolicyFrom(list: readonly TokenPolicy[], tenantId: number, atIso: string): ResolvedPolicy {
  const t = tenantId > 0 ? latest(list, (p) => p.scope === "tenant" && p.tenantId === tenantId, atIso) : null;
  if (t && !t.followGlobal) return { policy: t, source: "tenant", via: null, policyId: t.id, markupBp: t.markupBp, usdVndRateC: t.usdVndRateC };
  const g = latest(list, (p) => p.scope === "global", atIso);
  if (g) return { policy: g, source: "global", via: t, policyId: g.id, markupBp: g.markupBp, usdVndRateC: g.usdVndRateC };
  return { policy: null, source: "none", via: t, policyId: null, markupBp: 0, usdVndRateC: null };
}

export async function resolvePolicy(tenantId: number, at: Date | string = new Date()): Promise<ResolvedPolicy> {
  return resolvePolicyFrom(await loadPolicies(), tenantId, typeof at === "string" ? at : at.toISOString());
}

export type CreatePolicyInput = {
  scope: string;
  tenantId?: number | null;
  /** 0…200, tối đa 2 số lẻ */
  markupPct?: number | null;
  usdVndRate?: number | null;
  followGlobal?: boolean;
  /** ISO; vắng ⇒ bây giờ. Phải ≥ bây giờ (không lùi ngày). */
  effectiveFrom?: string | null;
  createdBy?: string;
  note?: string;
  /** chụp clientRef lúc tạo (domain · k-key) để lịch sử đọc được khi domain đổi */
  tenantLabel?: string;
};

export type CreatePolicyResult =
  | { ok: true; policy: TokenPolicy }
  | { ok: false; status: 400 | 409; code: string; message: string };

/** S107-C5: bấm hai lần ⇒ một mốc (server từ chối mốc cùng phạm vi tạo trong 5 s) */
export const DUPLICATE_WINDOW_MS = 5_000;
/** Đồng hồ hai máy lệch nhẹ: `effective_from` sớm hơn bây giờ tối đa chừng này vẫn coi là "bây giờ" */
const CLOCK_SKEW_MS = 2_000;

/** Chỉ INSERT. Từ chối: phạm vi lạ / account, tenant thiếu, pct ngoài 0…200, tỷ giá ≤ 0, lùi ngày, trùng mốc, bấm hai lần. */
export async function createPolicy(i: CreatePolicyInput, now: Date = new Date()): Promise<CreatePolicyResult> {
  if (i.scope === "account") return { ok: false, status: 400, code: "scope_not_open", message: "Mốc theo account chưa mở (để dành)." };
  if (i.scope !== "global" && i.scope !== "tenant") return { ok: false, status: 400, code: "invalid_scope", message: "scope phải là global hoặc tenant." };
  const tenantId = i.scope === "tenant" ? Number(i.tenantId ?? 0) : 0;
  if (i.scope === "tenant" && !(Number.isInteger(tenantId) && tenantId > 0)) return { ok: false, status: 400, code: "tenant_required", message: "Mốc tenant cần tenant_id > 0." };
  const follow = i.scope === "tenant" && i.followGlobal === true;
  let bp = 0;
  let rateC: number | null = null;
  if (follow) {
    // Số của mốc "theo chung" chỉ để đọc lịch sử (chụp mốc chung lúc bấm); resolve luôn lấy mốc chung TẠI THỜI ĐIỂM LƯỢT
    const g = resolvePolicyFrom(await loadPolicies(true), 0, now.toISOString());
    if (!g.policy) return { ok: false, status: 400, code: "no_global_policy", message: "Chưa có mốc chung để theo - tạo mốc chung trước." };
    bp = g.markupBp;
    rateC = g.usdVndRateC;
  } else {
    const b = i.markupPct === null || i.markupPct === undefined ? null : pctToBp(i.markupPct);
    if (b === null || Math.abs(Number(i.markupPct) * 100 - b) > 1e-6) return { ok: false, status: 400, code: "invalid_markup", message: "Token bonus phải trong 0…200 %, tối đa 2 số lẻ." };
    const rate = Number(i.usdVndRate);
    if (!Number.isFinite(rate) || rate <= 0) return { ok: false, status: 400, code: "invalid_rate", message: "Tỷ giá USD→VND phải > 0." };
    bp = b;
    rateC = Math.round(rate * 100);
  }
  const nowIsoStr = now.toISOString();
  let eff = nowIsoStr;
  if (i.effectiveFrom) {
    const t = Date.parse(i.effectiveFrom);
    if (!Number.isFinite(t)) return { ok: false, status: 400, code: "invalid_effective_from", message: "effective_from không phải ISO-8601." };
    if (t < now.getTime() - CLOCK_SKEW_MS) return { ok: false, status: 400, code: "backdated", message: "Mốc chỉ có hiệu lực từ bây giờ trở đi (không lùi ngày)." };
    eff = new Date(Math.max(t, now.getTime())).toISOString();
  }
  const db = getDb();
  const same = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM token_policies WHERE scope = ? AND tenant_id = ? AND account_id = '' AND effective_from = ?", [i.scope, tenantId, eff]);
  if (Number(same?.n ?? 0) > 0) return { ok: false, status: 409, code: "duplicate_epoch", message: "Đã có mốc cùng phạm vi và cùng thời điểm hiệu lực." };
  const recentFrom = new Date(now.getTime() - DUPLICATE_WINDOW_MS).toISOString();
  const recent = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM token_policies WHERE scope = ? AND tenant_id = ? AND created_at >= ?", [i.scope, tenantId, recentFrom]);
  if (Number(recent?.n ?? 0) > 0) return { ok: false, status: 409, code: "duplicate_recent", message: "Vừa tạo một mốc cùng phạm vi trong 5 giây - bỏ qua lần bấm thứ hai." };
  try {
    const r = await db.run(
      "INSERT INTO token_policies (scope, tenant_id, account_id, tenant_label, follow_global, markup_bp, usd_vnd_rate_c, effective_from, created_at, created_by, note) VALUES (?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?)",
      [i.scope, tenantId, (i.tenantLabel ?? "").slice(0, 255), follow ? 1 : 0, bp, rateC, eff, nowIsoStr, (i.createdBy ?? "").slice(0, 64), (i.note ?? "").slice(0, 500)],
    );
    clearPolicyCache();
    const row = await db.get<Row>("SELECT * FROM token_policies WHERE id = ?", [r.lastInsertId]);
    log.info({ scope: i.scope, tenantId, followGlobal: follow, markupBp: bp, effectiveFrom: eff }, "Mốc chính sách token mới");
    return { ok: true, policy: toPolicy(row!) };
  } catch (err) {
    // UNIQUE (scope, tenant, account, effective_from): hai yêu cầu cùng lúc - một thắng
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Không tạo được mốc chính sách");
    return { ok: false, status: 409, code: "duplicate_epoch", message: "Đã có mốc cùng phạm vi và cùng thời điểm hiệu lực." };
  }
}

/** Mốc cho API (`/api/ledger/policies`): tenant_id null = chung; số % và tỷ giá là số (selfcheck B5) */
export function policyView(p: TokenPolicy): Record<string, unknown> {
  return {
    id: p.id,
    scope: p.scope,
    tenant_id: p.scope === "global" ? null : p.tenantId,
    account_id: null,
    tenant_label: p.tenantLabel,
    follow_global: p.followGlobal,
    markup_pct: p.markupBp / 100,
    usd_vnd_rate: p.usdVndRateC === null ? null : p.usdVndRateC / 100,
    effective_from: p.effectiveFrom,
    created_at: p.createdAt,
    created_by: p.createdBy,
    note: p.note,
  };
}
