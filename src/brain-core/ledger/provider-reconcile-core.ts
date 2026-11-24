/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 06:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B33 — phần THUẦN của đối soát nhà cung cấp (không DB, không mạng): đọc phản hồi `GET /api/v1/key`,
// phép tính Δ / độ phủ, quy tắc trạng thái, khi nào chụp, cộng dồn 24 giờ.
//
// QUY TẮC ĐỐI SOÁT (cố định, ghi ở đây và ở provider-reconcile.ts):
//   provider_delta = usage_total(mốc sau) − usage_total(mốc trước)       - `usage` của OpenRouter là credit tiêu (USD), BYOK nằm ở trường RIÊNG
//                                                                         (`byok_usage*`) nên KHÔNG bao giờ cộng vào; ta chỉ lưu để hiển thị.
//   ledger_cost    = Σ token_ledger.cost_e8 / 1e8 của hàng entry_kind = 'llm' (mọi tenant, gồm tenant 0), occurred_at ∈ (mốc trước, mốc sau]
//                    - reversal / adjust KHÔNG tính: chúng là bút toán phía tính tiền khách, nhà cung cấp vẫn đã thu đủ tiền cuộc gọi gốc.
//                    - tool: không phải LLM. cost_e8 NULL (thiếu giá) tính 0 - phần đó hiện ở khối "thiếu giá vốn" (S107-B35), không phải ở đây.
//   coverage_pct   = ledger_cost / provider_delta × 100 (null khi provider_delta ≤ 0)
//   under          = ledger < provider quá 2 % VÀ quá $0.05 (cả hai)        → có lời gọi LLM không vào sổ
//   over           = ledger > provider quá 2 % VÀ quá $0.01                 → sổ ghi nhiều hơn nhà cung cấp thu (giá vốn ước tính cao / ghi trùng)
//   ok             = còn lại. Cửa sổ ngắn hơn 10 phút KHÔNG bao giờ ra under/over (lời gọi đang bay, nhà cung cấp cập nhật usage trễ): ok + ghi chú.
//   no_data        = thiếu / hỏng một trong hai mốc, usage giảm (đổi / reset key), đổi key_label giữa hai mốc.
//   Mục tiêu độ phủ ≥ 99 %.

export const COVERAGE_TARGET_PCT = 99;
export const TOLERANCE_PCT = 2;
export const UNDER_FLOOR_USD = 0.05;
export const OVER_FLOOR_USD = 0.01;
export const SHORT_WINDOW_MS = 10 * 60_000;
export const DEFAULT_INTERVAL_MIN = 60;
export const MIN_INTERVAL_MIN = 5;

export type KeySnapshot = {
  ok: boolean;
  error?: string;
  label: string;
  usage_total: number | null;
  usage_daily: number | null;
  usage_weekly: number | null;
  usage_monthly: number | null;
  /** BYOK tích luỹ - chỉ hiển thị, không bao giờ cộng vào Δ */
  byok_total: number | null;
};

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

/** Đọc thân JSON của `/api/v1/key` ({data:{…}} hoặc phẳng). Thiếu trường ⇒ null; thiếu `usage` ⇒ ok=false. Không bao giờ ném. */
export function parseKeyResponse(body: unknown): KeySnapshot {
  const root = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const d = root.data && typeof root.data === "object" ? (root.data as Record<string, unknown>) : root;
  const usage = num(d.usage);
  const snap: KeySnapshot = {
    ok: usage !== null,
    label: typeof d.label === "string" ? d.label : "",
    usage_total: usage,
    usage_daily: num(d.usage_daily),
    usage_weekly: num(d.usage_weekly),
    usage_monthly: num(d.usage_monthly),
    byok_total: num(d.byok_usage),
  };
  if (usage === null) snap.error = "phản hồi không có trường usage";
  return snap;
}

/** Máy chủ OpenRouter? (chỉ so tên miền - không gọi mạng) */
export function isOpenRouterBase(baseUrl: string | undefined | null): boolean {
  if (!baseUrl) return false;
  try {
    const h = new URL(baseUrl).hostname.toLowerCase();
    return h === "openrouter.ai" || h.endsWith(".openrouter.ai");
  } catch {
    return false;
  }
}

export type SnapPoint = { id: number; taken_at: string; key_label: string; usage_total: number | null; raw_ok: boolean };

// [2026-10-13 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B58 — `shared`: key LLM dùng chung với Hub/nơi khác ⇒ KHÔNG kết luận `under` (phần ngoài cell không nằm trong sổ cell); độ phủ tổng tính ở Hub
export type ReconcileStatus = "ok" | "under" | "over" | "no_data" | "shared";
export const SHARED_KEY_NOTE = "khoá dùng chung — độ phủ tổng được tính ở Hub: tab Khoá & độ phủ";
export type ReconcileResult = {
  provider_delta_usd: number | null;
  ledger_cost_usd: number;
  diff_usd: number | null;
  coverage_pct: number | null;
  unrecorded_estimate_usd: number;
  status: ReconcileStatus;
  note: string;
};

const r8 = (n: number) => Math.round(n * 1e8) / 1e8;

/** Có thể so hai mốc không? trả lý do vì sao không (hoặc null) */
export function pairProblem(prev: SnapPoint, next: SnapPoint): string | null {
  if (!prev.raw_ok || prev.usage_total === null) return "mốc trước hỏng";
  if (!next.raw_ok || next.usage_total === null) return "mốc sau hỏng";
  if (prev.key_label !== next.key_label) return "đổi key giữa hai mốc";
  if (next.usage_total < prev.usage_total - 1e-9) return "usage giảm (key bị đổi / reset)";
  if (next.taken_at <= prev.taken_at) return "mốc không tăng dần";
  return null;
}

/** Trạng thái từ hai con số + độ dài cửa sổ (ms) - quy tắc ở đầu file */
export function classify(providerDelta: number, ledgerCost: number, windowMs: number, sharedKey = false): { status: ReconcileStatus; note: string } {
  const r = classifyPlain(providerDelta, ledgerCost, windowMs);
  // [2026-10-13 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B58 — khoá dùng chung: `under`/`ok` ⇒ `shared`; `over` giữ nguyên (sổ cell KHÔNG thể lớn hơn tổng nhà cung cấp thu)
  if (sharedKey && r.status !== "over") return { status: "shared", note: SHARED_KEY_NOTE };
  return r;
}

function classifyPlain(providerDelta: number, ledgerCost: number, windowMs: number): { status: ReconcileStatus; note: string } {
  const diff = ledgerCost - providerDelta;
  const tol = (providerDelta * TOLERANCE_PCT) / 100;
  const under = -diff > tol + 1e-12 && -diff > UNDER_FLOOR_USD;
  const over = diff > tol + 1e-12 && diff > OVER_FLOOR_USD;
  if (windowMs < SHORT_WINDOW_MS) {
    return { status: "ok", note: under || over ? "cửa sổ < 10 phút - chưa kết luận lệch (lời gọi đang bay / usage nhà cung cấp trễ)" : "" };
  }
  if (under) return { status: "under", note: "sổ cái thấp hơn nhà cung cấp - có lời gọi LLM chưa vào sổ" };
  if (over) return { status: "over", note: "sổ cái cao hơn nhà cung cấp - giá vốn ước tính cao hoặc ghi trùng" };
  return { status: "ok", note: "" };
}

/** Đối soát một cửa sổ. `ledgerCost` = Σ cost USD của sổ trong (prev, next]. */
export function reconcileWindow(prev: SnapPoint, next: SnapPoint, ledgerCost: number, sharedKey = false): ReconcileResult {
  const bad = pairProblem(prev, next);
  const ledger = r8(ledgerCost);
  if (bad) return { provider_delta_usd: null, ledger_cost_usd: ledger, diff_usd: null, coverage_pct: null, unrecorded_estimate_usd: 0, status: "no_data", note: bad };
  const delta = r8(next.usage_total! - prev.usage_total!);
  const windowMs = Date.parse(next.taken_at) - Date.parse(prev.taken_at);
  const { status, note } = classify(delta, ledger, windowMs, sharedKey);
  return {
    provider_delta_usd: delta,
    ledger_cost_usd: ledger,
    diff_usd: r8(ledger - delta),
    coverage_pct: delta > 0 ? Math.round((ledger / delta) * 10000) / 100 : null,
    unrecorded_estimate_usd: delta > ledger ? r8(delta - ledger) : 0,
    status,
    note,
  };
}

export type WindowRow = Pick<ReconcileResult, "provider_delta_usd" | "ledger_cost_usd" | "status"> & { window_start: string; window_end: string };

/** Cộng dồn các cửa sổ có số liệu (status ≠ no_data) có window_end > since. Trạng thái xét lại bằng cùng quy tắc trên TỔNG (đủ dài ⇒ không áp ngoại lệ <10 phút). */
export function aggregate(rows: WindowRow[], since: string, sharedKey = false): ReconcileResult & { windows: number; no_data_windows: number } {
  const used = rows.filter((r) => r.window_end > since && r.status !== "no_data" && r.provider_delta_usd !== null);
  const noData = rows.filter((r) => r.window_end > since && r.status === "no_data").length;
  if (used.length === 0) {
    return { provider_delta_usd: null, ledger_cost_usd: 0, diff_usd: null, coverage_pct: null, unrecorded_estimate_usd: 0, status: "no_data", note: "chưa có cửa sổ đối soát nào trong khoảng", windows: 0, no_data_windows: noData };
  }
  const provider = r8(used.reduce((s, r) => s + (r.provider_delta_usd ?? 0), 0));
  const ledger = r8(used.reduce((s, r) => s + r.ledger_cost_usd, 0));
  const { status, note } = classify(provider, ledger, 24 * 3_600_000, sharedKey);
  return {
    provider_delta_usd: provider,
    ledger_cost_usd: ledger,
    diff_usd: r8(ledger - provider),
    coverage_pct: provider > 0 ? Math.round((ledger / provider) * 10000) / 100 : null,
    unrecorded_estimate_usd: provider > ledger ? r8(provider - ledger) : 0,
    status,
    note,
    windows: used.length,
    no_data_windows: noData,
  };
}

/** Giờ UTC 00:00–00:15 là "quanh ranh giới ngày" */
const BOUNDARY_MS = 15 * 60_000;

/** Đến lúc chụp chưa? Mỗi `intervalMin` phút, và ít nhất một mốc trong 15 phút đầu của mỗi ngày UTC (để usage_daily có điểm cắt ngày). */
export function shouldSnapshot(now: Date, lastTakenAt: string | null, intervalMin: number): boolean {
  if (!lastTakenAt) return true;
  const last = Date.parse(lastTakenAt);
  if (!Number.isFinite(last)) return true;
  const every = Math.max(MIN_INTERVAL_MIN, intervalMin) * 60_000;
  if (now.getTime() - last >= every) return true;
  const dayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return now.getTime() - dayStart < BOUNDARY_MS && last < dayStart;
}

/** Cài đặt `provider_reconcile_enabled`: auto (mặc định) | on | off - "auto" bật khi base URL là OpenRouter */
export function isEnabled(setting: string | undefined, baseIsOpenRouter: boolean): boolean {
  const s = (setting ?? "auto").trim().toLowerCase();
  if (s === "off" || s === "0" || s === "false") return false;
  if (s === "on" || s === "1" || s === "true") return true;
  return baseIsOpenRouter;
}

/** [2026-10-13 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B58 — `provider_reconcile_shared_key`: on|off, mặc định off */
export function parseSharedKey(setting: string | undefined): boolean {
  const s = (setting ?? "off").trim().toLowerCase();
  return s === "on" || s === "1" || s === "true";
}

export function parseIntervalMin(setting: string | undefined): number {
  const n = Number(setting);
  return Number.isFinite(n) && n >= MIN_INTERVAL_MIN ? Math.min(Math.floor(n), 24 * 60) : DEFAULT_INTERVAL_MIN;
}
