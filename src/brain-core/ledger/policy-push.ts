/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-14 Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-H35 — tỷ giá của CELL là nguồn duy nhất (chủ: "cell đã có tỷ giá thì lấy 1 source of truth theo cell")
//
// Cell → `POST <HUB>/zalo-hub/token-policy` (Bearer cell secret). Fixture s107/token-policy.v1.json. Chỉ mốc CHUNG đang có hiệu lực (USD→VND + % tăng):
// không tenant, không mốc riêng, không hàng sổ. Gửi khi tạo mốc chung và theo nhịp (worker sổ cái), để Hub tắt/khởi động lại vẫn bắt kịp và để một mốc
// đặt cho tương lai tự được gửi khi tới giờ. Cell chưa có tỷ giá ⇒ KHÔNG gửi (Hub giữ số nhập tay dự phòng). Không ném.
import { env } from "../../config/env.js";
import { brainLogger } from "../log.js";
import { loadPolicies, resolvePolicyFrom, type TokenPolicy } from "./token-policy.js";

const log = brainLogger("policy-push");

export const TOKEN_POLICY_CONTRACT = "token-policy@1";
const TIMEOUT_MS = 10_000;

export type TokenPolicyBody = {
  contract: typeof TOKEN_POLICY_CONTRACT;
  cell_id: string;
  global: { policy_id: number; usd_vnd_rate: number; markup_pct: number; effective_from: string };
};

export function tokenPolicyUrl(baseUrl = env.HUB_BASE_URL): string {
  return `${baseUrl.replace(/\/+$/, "")}/zalo-hub/token-policy`;
}

/** Thuần: thân gửi Hub, hoặc null khi cell chưa có mốc chung / chưa có tỷ giá (không gửi số 0 hay số bịa) */
export function buildTokenPolicyBody(list: readonly TokenPolicy[], nowIso: string, cellId = env.CELL_ID): TokenPolicyBody | null {
  const g = resolvePolicyFrom(list, 0, nowIso);
  if (g.source !== "global" || !g.policy || g.usdVndRateC === null || g.usdVndRateC <= 0) return null;
  return {
    contract: TOKEN_POLICY_CONTRACT,
    cell_id: cellId,
    global: {
      policy_id: g.policy.id,
      usd_vnd_rate: g.usdVndRateC / 100,
      markup_pct: g.markupBp / 100,
      effective_from: g.policy.effectiveFrom,
    },
  };
}

export type PushResult = "sent" | "no_rate" | "no_hub" | "rejected" | "failed";
type Deps = { fetch?: typeof fetch; baseUrl?: string; cellSecret?: string; now?: () => Date; list?: readonly TokenPolicy[] };

/** Gửi mốc chung đang chạy. Trả kết quả, không ném (nền hỏng không được làm chết bot). */
export async function pushGlobalPolicy(deps: Deps = {}): Promise<PushResult> {
  const secret = deps.cellSecret ?? env.CELL_SECRET;
  const base = deps.baseUrl ?? env.HUB_BASE_URL;
  if (!secret || !base) return "no_hub"; // cell chạy không Hub (dev)
  try {
    const list = deps.list ?? (await loadPolicies(true));
    const body = buildTokenPolicyBody(list, (deps.now ?? (() => new Date()))().toISOString());
    if (!body) return "no_rate";
    const res = await (deps.fetch ?? globalThis.fetch)(tokenPolicyUrl(base), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${secret}`, "x-bizcity-cell-id": env.CELL_ID },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status >= 200 && res.status < 300) return "sent";
    // 404 = Hub chưa có route (cell lên trước Hub): im lặng, nhịp sau thử lại. 4xx khác = Hub từ chối thân này.
    if (res.status !== 404) log.warn({ status: res.status }, "Hub từ chối mốc chung (token-policy@1)");
    return res.status === 404 || res.status >= 500 ? "failed" : "rejected";
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Gửi mốc chung cho Hub lỗi - thử lại ở nhịp sau");
    return "failed";
  }
}
