/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 07:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B33 — đối soát NHÀ CUNG CẤP (OpenRouter) với sổ cái token: chứng minh sổ cái phủ đủ mọi lời gọi LLM.
//
// Nhịp: mỗi `provider_reconcile_interval_min` phút (mặc định 60, tối thiểu 5) và ít nhất một mốc trong 15 phút đầu của mỗi ngày UTC, worker chụp
// `GET {origin của base URL}/api/v1/key` bằng KEY LLM HIỆU LỰC của cell (getEffectiveLlmSettings) - chỉ khi base URL là OpenRouter. Mỗi mốc ghi vào
// `provider_key_snapshots`; cặp (mốc ok liền trước, mốc này) ghi một dòng `provider_reconcile` theo quy tắc ở provider-reconcile-core.ts.
// Key KHÔNG bao giờ vào log / DB / phản hồi: chỉ `label` mà nhà cung cấp trả.
//
// Cài đặt (bảng runtime_settings, đọc đồng bộ từ cache; ghi bằng SQL, chưa có ô giao diện):
//   provider_reconcile_enabled       auto (mặc định: bật khi base URL là OpenRouter) | on | off
//   provider_reconcile_interval_min  số phút giữa hai mốc, 5..1440 (mặc định 60)
//   openrouter_management_key        TUỲ CHỌN, dành cho GET /api/v1/activity (theo ngày / model) - chưa dùng; có hay không chỉ hiện ở `management_key_set`
//
// Cảnh báo cho người đọc kết quả: nhà cung cấp tính tiền MỌI nơi dùng cùng key này. Nếu key còn được dùng ngoài cell (site, thử tay, công cụ khác)
// thì cửa sổ ra `under` dù sổ cell đủ - độ phủ chỉ đúng khi key này dành riêng cho cell.
import { getEffectiveLlmSettings } from "../../config/runtime-llm-settings.js";
import { readSetting, writeSetting } from "../../config/settings-cache.js";
import { getDb } from "../../db/index.js";
import { nowIso } from "../../db/port.js";
import { brainLogger } from "../log.js";
import {
  aggregate,
  COVERAGE_TARGET_PCT,
  isEnabled,
  isOpenRouterBase,
  parseIntervalMin,
  parseKeyResponse,
  parseSharedKey, // [2026-10-13 09:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B58
  reconcileWindow,
  shouldSnapshot,
  type KeySnapshot,
  type ReconcileResult,
  type SnapPoint,
  type WindowRow,
} from "./provider-reconcile-core.js";

const log = brainLogger("provider-reconcile");

const TICK_MS = 5 * 60_000;
const FETCH_TIMEOUT_MS = 15_000;

export type FetchLike = (url: string, init: { headers: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

/** Có thể so khớp không? `ok:false` ⇒ `reason` là câu tiếng Việt hiện nguyên văn sau "chưa so khớp được:" */
export type KeyAvailability = { ok: true; apiKey: string; url: string } | { ok: false; reason: string };

export function keyAvailability(): KeyAvailability {
  const llm = getEffectiveLlmSettings();
  if (llm.apiKeyHong) return { ok: false, reason: "không giải mã được API key LLM (CREDENTIALS_ENCRYPTION_KEY đã đổi)" };
  if (!isOpenRouterBase(llm.baseUrl)) return { ok: false, reason: "base URL của cell không phải OpenRouter" };
  if (!llm.apiKey) return { ok: false, reason: "cell chưa có API key LLM" };
  return { ok: true, apiKey: llm.apiKey, url: new URL("/api/v1/key", llm.baseUrl).href };
}

export function reconcileEnabled(): boolean {
  return isEnabled(readSetting("provider_reconcile_enabled"), isOpenRouterBase(getEffectiveLlmSettings().baseUrl));
}

const HTTP_REASON = (status: number): string => (status === 401 || status === 403 ? `nhà cung cấp từ chối key (HTTP ${status})` : `nhà cung cấp trả HTTP ${status}`);

/** Gọi `/api/v1/key`. Không ném, không log key. */
export async function fetchKeySnapshot(av: Extract<KeyAvailability, { ok: true }>, fetchImpl: FetchLike = fetch as unknown as FetchLike): Promise<KeySnapshot> {
  const bad = (error: string): KeySnapshot => ({ ok: false, error, label: "", usage_total: null, usage_daily: null, usage_weekly: null, usage_monthly: null, byok_total: null });
  try {
    const res = await fetchImpl(av.url, { headers: { authorization: `Bearer ${av.apiKey}`, accept: "application/json" }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) return bad(HTTP_REASON(res.status));
    return parseKeyResponse(await res.json().catch(() => null));
  } catch (err) {
    return bad(`lỗi mạng khi gọi nhà cung cấp (${err instanceof Error ? err.name : "unknown"})`);
  }
}

type SnapRow = {
  id: number;
  taken_at: string;
  key_label: string;
  usage_total_usd: number | string | null;
  usage_daily_usd: number | string | null;
  usage_weekly_usd: number | string | null;
  usage_monthly_usd: number | string | null;
  byok_usage_total_usd: number | string | null;
  raw_ok: number;
  error: string | null;
};

const n = (v: number | string | null | undefined): number | null => (v === null || v === undefined ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const point = (r: SnapRow): SnapPoint => ({ id: Number(r.id), taken_at: r.taken_at, key_label: r.key_label, usage_total: n(r.usage_total_usd), raw_ok: Number(r.raw_ok) === 1 });

/** Σ giá vốn LLM (USD) của sổ trong (from, to] - quy tắc ở provider-reconcile-core.ts. cost_e8 NULL = 0. */
export async function ledgerLlmCostUsd(from: string, to: string): Promise<number> {
  const r = await getDb().get<{ s: number | string | null }>("SELECT COALESCE(SUM(cost_e8), 0) AS s FROM token_ledger WHERE entry_kind = 'llm' AND occurred_at > ? AND occurred_at <= ?", [from, to]);
  return Number(r?.s ?? 0) / 1e8;
}

export type RunOutcome =
  | { ran: false; reason: string }
  | { ran: true; snapshot_id: number; snapshot_ok: boolean; error?: string; reconcile: (ReconcileResult & { window_start: string; window_end: string }) | null };

let inflight: Promise<RunOutcome> | null = null;

/** Chụp một mốc + (nếu có mốc ok liền trước) ghi dòng đối soát. Dùng chung cho worker và POST /run. */
export function runProviderReconcile(opts: { fetchImpl?: FetchLike; now?: Date } = {}): Promise<RunOutcome> {
  if (inflight) return inflight;
  inflight = doRun(opts).finally(() => {
    inflight = null;
  });
  return inflight;
}

async function doRun(opts: { fetchImpl?: FetchLike; now?: Date }): Promise<RunOutcome> {
  const av = keyAvailability();
  if (!av.ok) return { ran: false, reason: av.reason };
  const db = getDb();
  const snap = await fetchKeySnapshot(av, opts.fetchImpl);
  const takenAt = (opts.now ?? new Date()).toISOString();
  const ins = await db.run(
    "INSERT INTO provider_key_snapshots (taken_at, key_label, usage_total_usd, usage_daily_usd, usage_weekly_usd, usage_monthly_usd, byok_usage_total_usd, raw_ok, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [takenAt, snap.label, snap.usage_total, snap.usage_daily, snap.usage_weekly, snap.usage_monthly, snap.byok_total, snap.ok ? 1 : 0, snap.error ?? null],
  );
  const id = Number(ins.lastInsertId);
  if (!snap.ok) {
    log.warn({ reason: snap.error }, "Chụp /api/v1/key thất bại - không so khớp lượt này");
    return { ran: true, snapshot_id: id, snapshot_ok: false, error: snap.error, reconcile: null };
  }
  const prevRow = await db.get<SnapRow>("SELECT * FROM provider_key_snapshots WHERE raw_ok = 1 AND id < ? ORDER BY id DESC LIMIT 1", [id]);
  if (!prevRow) return { ran: true, snapshot_id: id, snapshot_ok: true, reconcile: null };
  const prev = point(prevRow);
  const next: SnapPoint = { id, taken_at: takenAt, key_label: snap.label, usage_total: snap.usage_total, raw_ok: true };
  const cost = await ledgerLlmCostUsd(prev.taken_at, takenAt);
  const res = reconcileWindow(prev, next, cost, sharedKeyOn()); // [2026-10-13 09:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B58
  await db.run(
    "INSERT INTO provider_reconcile (snapshot_id, window_start, window_end, provider_delta_usd, ledger_cost_usd, diff_usd, coverage_pct, unrecorded_estimate_usd, status, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [id, prev.taken_at, takenAt, res.provider_delta_usd, res.ledger_cost_usd, res.diff_usd, res.coverage_pct, res.unrecorded_estimate_usd, res.status, res.note, nowIso()],
  );
  if (res.status === "under" || res.status === "over") log.warn({ status: res.status, provider: res.provider_delta_usd, ledger: res.ledger_cost_usd, coverage: res.coverage_pct }, "Đối soát nhà cung cấp lệch");
  return { ran: true, snapshot_id: id, snapshot_ok: true, reconcile: { ...res, window_start: prev.taken_at, window_end: takenAt } };
}

/** Một nhịp worker (export cho test): chụp khi tới hạn và đang bật */
export async function providerReconcileTick(now: Date = new Date(), fetchImpl?: FetchLike): Promise<RunOutcome | null> {
  if (!reconcileEnabled()) return null;
  const last = await getDb().get<{ taken_at: string }>("SELECT taken_at FROM provider_key_snapshots ORDER BY id DESC LIMIT 1");
  if (!shouldSnapshot(now, last?.taken_at ?? null, parseIntervalMin(readSetting("provider_reconcile_interval_min")))) return null;
  return runProviderReconcile({ now, fetchImpl });
}

export type ReconcileView = {
  available: boolean;
  /** Có khi available=false - hiện "chưa so khớp được: <reason>" */
  reason: string | null;
  enabled: boolean;
  interval_min: number;
  coverage_target_pct: number;
  management_key_set: boolean;
  /** [2026-10-13 09:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B58: khoá LLM dùng chung với Hub ⇒ không báo `under` */
  shared_key: boolean;
  last_snapshot: { taken_at: string; key_label: string; ok: boolean; error: string | null; usage_total_usd: number | null; usage_daily_usd: number | null; byok_usage_total_usd: number | null } | null;
  rolling_24h: ReturnType<typeof aggregate>;
  windows: (WindowRow & { id: number; provider_delta_usd: number | null; diff_usd: number | null; coverage_pct: number | null; unrecorded_estimate_usd: number; note: string })[];
};

type WinRow = { id: number; window_start: string; window_end: string; provider_delta_usd: number | string | null; ledger_cost_usd: number | string; diff_usd: number | string | null; coverage_pct: number | string | null; unrecorded_estimate_usd: number | string; status: string; note: string };

/** Dữ liệu cho khối "Độ phủ nhà cung cấp". Không bao giờ ném vì thiếu key / key hỏng: trả available=false + lý do. */
export async function providerReconcileView(days = 7): Promise<ReconcileView> {
  const d = Number.isFinite(days) ? Math.min(60, Math.max(1, Math.floor(days))) : 7;
  const db = getDb();
  const av = keyAvailability();
  const enabled = reconcileEnabled();
  const last = await db.get<SnapRow>("SELECT * FROM provider_key_snapshots ORDER BY id DESC LIMIT 1");
  const since = new Date(Date.now() - d * 86_400_000).toISOString();
  const rows = await db.all<WinRow>("SELECT * FROM provider_reconcile WHERE window_end > ? ORDER BY id DESC LIMIT 500", [since]);
  const windows = rows.map((r) => ({
    id: Number(r.id),
    window_start: r.window_start,
    window_end: r.window_end,
    provider_delta_usd: n(r.provider_delta_usd),
    ledger_cost_usd: Number(r.ledger_cost_usd),
    diff_usd: n(r.diff_usd),
    coverage_pct: n(r.coverage_pct),
    unrecorded_estimate_usd: Number(r.unrecorded_estimate_usd),
    status: r.status as ReconcileResult["status"],
    note: r.note,
  }));
  let reason: string | null = null;
  if (!av.ok) reason = av.reason;
  else if (!enabled) reason = "đối soát đang tắt (provider_reconcile_enabled = off)";
  else if (last && Number(last.raw_ok) !== 1) reason = last.error ?? "lần chụp gần nhất thất bại";
  else if (!last) reason = "chưa có mốc nào - bấm \"Đối soát ngay\" hoặc chờ nhịp tiếp theo";
  else if (windows.length === 0) reason = "mới có một mốc - cần ít nhất hai mốc để so";
  return {
    available: reason === null,
    reason,
    enabled,
    interval_min: parseIntervalMin(readSetting("provider_reconcile_interval_min")),
    coverage_target_pct: COVERAGE_TARGET_PCT,
    management_key_set: Boolean(readSetting("openrouter_management_key")),
    last_snapshot: last
      ? { taken_at: last.taken_at, key_label: last.key_label, ok: Number(last.raw_ok) === 1, error: last.error, usage_total_usd: n(last.usage_total_usd), usage_daily_usd: n(last.usage_daily_usd), byok_usage_total_usd: n(last.byok_usage_total_usd) }
      : null,
    rolling_24h: aggregate(windows, new Date(Date.now() - 86_400_000).toISOString(), sharedKeyOn()),
    shared_key: sharedKeyOn(), // [2026-10-13 09:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B58
    windows,
  };
}

let timer: NodeJS.Timeout | undefined;

export function startProviderReconcileWorker(): void {
  if (timer) return;
  const tick = () => void providerReconcileTick().catch((err) => log.warn({ err }, "Nhịp đối soát nhà cung cấp lỗi - bỏ qua lượt này"));
  timer = setInterval(tick, TICK_MS);
  timer.unref();
  setTimeout(tick, 30_000).unref(); // chờ cache cài đặt / DB ổn định rồi mới chụp mốc đầu
  log.info({ tickEveryMs: TICK_MS }, "Đối soát nhà cung cấp: worker đã khởi động (bật khi base URL là OpenRouter)");
}

export function stopProviderReconcileWorker(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}

// [2026-10-13 09:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B58 — `provider_reconcile_shared_key` (on|off, mặc định off): khoá LLM của cell cũng được Hub / nơi khác dùng ⇒ so với sổ cell luôn "thiếu"
// nên KHÔNG kết luận `under`; trạng thái `shared`, vẫn lưu số và hiện Δ nhà cung cấp so với phần của cell. Độ phủ tổng tính ở Hub.
export function sharedKeyOn(): boolean {
  return parseSharedKey(readSetting("provider_reconcile_shared_key"));
}

export async function setSharedKey(on: boolean): Promise<void> {
  await writeSetting("provider_reconcile_shared_key", on ? "on" : "off");
}
