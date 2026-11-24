/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.108 S108-B2 — giá sàn gói số Zalo (20-REVENUE-PER-NUMBER.md §5, Q108-R2/R7 chủ duyệt 2026-10-13).
//
// Chủ đặt hai số ở dashboard cell (Cấu hình › Giá sàn gói số Zalo): phí duy trì sàn / số / tháng và đơn giá sàn / 1 triệu token tính phí. Cell đẩy lên Hub
// (`plan-floor@1`, cùng đường và cùng cách với `token-policy@1`), site đọc từ Hub rồi chặn lưu / tạo đơn dưới sàn (chặn MỀM ở site, 20 §5.4).
// Cell KHÔNG biết site bán bao nhiêu và không lưu gói (R-CELL-METER-ONLY): nó chỉ phát một ĐƠN GIÁ, như phát tỷ giá và % tăng token.
//
// Một cấu hình duy nhất, toàn cục (không theo tenant — Q108-R4 để sau), lưu ở `runtime_settings` khoá `plan_floor`. Mỗi lần lưu tăng `version` (số nguyên):
// Hub giữ bản `version` lớn nhất, bản cũ hơn ⇒ `stale`. `effective_from` ở tương lai ⇒ CHƯA gửi (Hub giữ bản cũ tới khi tới giờ, như mốc token).
// Chưa đặt ⇒ KHÔNG gửi gì (không gửi số 0): site sẽ thấy "chưa có giá sàn" và vẫn bán được (D108-R2).
import { env } from "../../config/env.js";
import { readSetting, writeSetting } from "../../config/settings-cache.js";
import { nowIso } from "../../db/index.js";
import { createLogger } from "../../shared/logger.js";
import { loadPolicies, resolvePolicyFrom } from "./token-policy.js";

const log = createLogger("plan-floor");

export const PLAN_FLOOR_CONTRACT = "plan-floor@1";
export const PLAN_FLOOR_KEY = "plan_floor";
const TIMEOUT_MS = 10_000;
const MAX_VND = 100_000_000;
const MAX_REF_MTOK = 100_000;
/** Giá vốn tham chiếu / 1 triệu token thật (USD) — cùng số mặc định `bizcity_plan_ref_price_per_mtok` của site (0.107/66 §10). Chỉ để GỢI Ý, chủ vẫn gõ tay. */
export const REF_USD_PER_MTOK = 1.2;
/** Gói "không giới hạn token" tính sàn như bấy nhiêu triệu token mỗi tháng (đặt được; mặc định 20). */
export const DEFAULT_UNLIMITED_REF_MTOK = 20;

export type PlanFloorConfig = {
  version: number;
  fee_per_number_month: number;
  vnd_per_mtok_billed: number;
  unlimited_reference_mtok: number;
  effective_from: string;
  updated_at: string;
};

export type PlanFloorBody = {
  contract: typeof PLAN_FLOOR_CONTRACT;
  cell_id: string;
  floor: { version: number; currency: "VND"; fee_per_number_month: number; vnd_per_mtok_billed: number; unlimited_reference_mtok: number; effective_from: string };
};

export type PlanFloorInput = { fee_per_number_month?: unknown; vnd_per_mtok_billed?: unknown; unlimited_reference_mtok?: unknown; effective_from?: unknown };
export type Validated = { ok: true; value: Omit<PlanFloorConfig, "version" | "updated_at"> } | { ok: false; message: string };

const isMoney = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Number.isInteger(v) && v >= 0 && v <= MAX_VND;

/** Thuần: kiểm số chủ nhập. Số nguyên đồng, không âm, tối thiểu một trong hai số > 0 (hai số 0 = "chưa đặt", không phải một mức sàn). */
export function validatePlanFloorInput(b: PlanFloorInput | null | undefined, now: string): Validated {
  if (!b || typeof b !== "object") return { ok: false, message: "Thân JSON không hợp lệ" };
  const num = (v: unknown): unknown => (typeof v === "string" && v.trim() !== "" ? Number(v.replace(/[.\s]/g, "").replace(",", ".")) : v);
  const fee = num(b.fee_per_number_month);
  const rate = num(b.vnd_per_mtok_billed);
  if (!isMoney(fee)) return { ok: false, message: "Phí duy trì sàn phải là số đồng nguyên từ 0 đến 100.000.000" };
  if (!isMoney(rate)) return { ok: false, message: "Đơn giá sàn / triệu token phải là số đồng nguyên từ 0 đến 100.000.000" };
  if (fee + rate <= 0) return { ok: false, message: "Cần ít nhất một trong hai số lớn hơn 0 (hai số 0 nghĩa là chưa đặt giá sàn)" };
  const refRaw = num(b.unlimited_reference_mtok);
  const ref = refRaw === undefined || refRaw === null || refRaw === "" ? DEFAULT_UNLIMITED_REF_MTOK : refRaw;
  if (typeof ref !== "number" || !Number.isFinite(ref) || ref < 0 || ref > MAX_REF_MTOK) return { ok: false, message: "Số triệu token quy chiếu cho gói không giới hạn phải từ 0 đến 100.000" };
  let from = now;
  if (b.effective_from !== undefined && b.effective_from !== null && b.effective_from !== "") {
    const t = Date.parse(String(b.effective_from));
    if (!Number.isFinite(t)) return { ok: false, message: "effective_from phải là ngày giờ ISO hợp lệ" };
    from = new Date(t).toISOString();
  }
  return { ok: true, value: { fee_per_number_month: fee, vnd_per_mtok_billed: rate, unlimited_reference_mtok: ref, effective_from: from } };
}

/** Thuần: JSON đã lưu ⇒ cấu hình, hoặc null khi hỏng / chưa đặt (không bao giờ ném: đọc nền không được làm chết tiến trình). */
export function parsePlanFloor(raw: string | undefined | null): PlanFloorConfig | null {
  if (!raw) return null;
  try {
    const j = JSON.parse(raw) as Partial<PlanFloorConfig>;
    if (!isMoney(j.fee_per_number_month) || !isMoney(j.vnd_per_mtok_billed) || j.fee_per_number_month + j.vnd_per_mtok_billed <= 0) return null;
    if (typeof j.version !== "number" || !Number.isInteger(j.version) || j.version < 1) return null;
    if (typeof j.effective_from !== "string" || !Number.isFinite(Date.parse(j.effective_from))) return null;
    return {
      version: j.version,
      fee_per_number_month: j.fee_per_number_month,
      vnd_per_mtok_billed: j.vnd_per_mtok_billed,
      unlimited_reference_mtok: typeof j.unlimited_reference_mtok === "number" && j.unlimited_reference_mtok >= 0 ? j.unlimited_reference_mtok : DEFAULT_UNLIMITED_REF_MTOK,
      effective_from: j.effective_from,
      updated_at: typeof j.updated_at === "string" ? j.updated_at : j.effective_from,
    };
  } catch {
    return null;
  }
}

export function loadPlanFloor(): PlanFloorConfig | null {
  return parsePlanFloor(readSetting(PLAN_FLOOR_KEY));
}

/** Lưu một bản mới: `version` = bản trước + 1 (Hub dùng nó để loại bản cũ đến muộn). Trả cấu hình đã lưu. */
export async function savePlanFloor(value: Omit<PlanFloorConfig, "version" | "updated_at">, now: string = nowIso(), prev: PlanFloorConfig | null = loadPlanFloor()): Promise<PlanFloorConfig> {
  const cfg: PlanFloorConfig = { ...value, version: (prev?.version ?? 0) + 1, updated_at: now };
  await writeSetting(PLAN_FLOOR_KEY, JSON.stringify(cfg));
  return cfg;
}

/**
 * Thuần: thân gửi Hub, hoặc null khi chưa đặt / chưa tới giờ hiệu lực (không gửi số 0 hay số bịa).
 * Lý do chờ giờ: bản cũ vẫn là sàn đang chạy ở Hub cho tới lúc bản mới có hiệu lực.
 */
export function buildPlanFloorBody(cfg: PlanFloorConfig | null, nowIsoStr: string, cellId = env.CELL_ID): PlanFloorBody | null {
  if (!cfg) return null;
  if (Date.parse(cfg.effective_from) > Date.parse(nowIsoStr)) return null;
  return {
    contract: PLAN_FLOOR_CONTRACT,
    cell_id: cellId,
    floor: {
      version: cfg.version,
      currency: "VND",
      fee_per_number_month: cfg.fee_per_number_month,
      vnd_per_mtok_billed: cfg.vnd_per_mtok_billed,
      unlimited_reference_mtok: cfg.unlimited_reference_mtok,
      effective_from: cfg.effective_from,
    },
  };
}

/**
 * Thuần: gợi ý đơn giá sàn / triệu token = giá vốn tham chiếu (USD) × tỷ giá, làm tròn tới 1.000 ₫. null khi chưa có tỷ giá.
 * Đây là GỢI Ý hiển thị cạnh ô nhập — chủ gõ số thật (Q108-R2).
 */
export function suggestFloorPerMtok(usdVndRate: number | null, refUsdPerMtok: number = REF_USD_PER_MTOK): number | null {
  if (usdVndRate === null || !(usdVndRate > 0) || !(refUsdPerMtok > 0)) return null;
  return Math.round((refUsdPerMtok * usdVndRate) / 1000) * 1000;
}

/** Tỷ giá USD→VND đang chạy của mốc chung cell (cùng nguồn đã đẩy cho Hub), hoặc null. */
export async function currentUsdVndRate(now: string = nowIso()): Promise<number | null> {
  const g = resolvePolicyFrom(await loadPolicies(true), 0, now);
  return g.source === "global" && g.usdVndRateC !== null && g.usdVndRateC > 0 ? g.usdVndRateC / 100 : null;
}

export type PlanFloorPushResult = "sent" | "not_set" | "not_yet" | "no_hub" | "rejected" | "failed";
type Deps = { fetch?: typeof fetch; baseUrl?: string; cellSecret?: string; now?: () => Date; config?: PlanFloorConfig | null };

export function planFloorUrl(baseUrl = env.HUB_BASE_URL): string {
  return `${baseUrl.replace(/\/+$/, "")}/zalo-hub/plan-floor`;
}

let lastPush: { at: string; result: PlanFloorPushResult } | null = null;
/** Lần đẩy gần nhất (để dashboard hiện "Hub đã nhận" / "chưa đẩy được"); null khi tiến trình chưa đẩy lần nào. */
export function lastPlanFloorPush(): { at: string; result: PlanFloorPushResult } | null {
  return lastPush;
}
export function resetPlanFloorPushState(): void {
  lastPush = null;
}

/** Gửi giá sàn đang có hiệu lực. Không ném (nền hỏng không được làm chết bot). */
export async function pushPlanFloor(deps: Deps = {}): Promise<PlanFloorPushResult> {
  const result = await doPush(deps);
  lastPush = { at: (deps.now ?? (() => new Date()))().toISOString(), result };
  return result;
}

async function doPush(deps: Deps): Promise<PlanFloorPushResult> {
  const secret = deps.cellSecret ?? env.CELL_SECRET;
  const base = deps.baseUrl ?? env.HUB_BASE_URL;
  if (!secret || !base) return "no_hub"; // cell chạy không Hub (dev)
  try {
    const cfg = deps.config === undefined ? loadPlanFloor() : deps.config;
    if (!cfg) return "not_set";
    const body = buildPlanFloorBody(cfg, (deps.now ?? (() => new Date()))().toISOString());
    if (!body) return "not_yet";
    const res = await (deps.fetch ?? globalThis.fetch)(planFloorUrl(base), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${secret}`, "x-bizcity-cell-id": env.CELL_ID },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status >= 200 && res.status < 300) return "sent";
    // 404 = Hub chưa có route (cell lên trước Hub): im lặng, nhịp sau thử lại. 4xx khác = Hub từ chối thân này.
    if (res.status !== 404) log.warn({ status: res.status }, "Hub từ chối giá sàn (plan-floor@1)");
    return res.status === 404 || res.status >= 500 ? "failed" : "rejected";
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Gửi giá sàn cho Hub lỗi - thử lại ở nhịp sau");
    return "failed";
  }
}
