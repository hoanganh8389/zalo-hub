/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 11:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-F5 — `POST /wp/consult/advice-draft` (site qua Hub `zalo-hub/consult/advice-draft`):
// cell soạn nháp meta tư vấn cho một sản phẩm bằng model "summary" của số. Không ghi gì, không gửi Zalo, không log dữ liệu sản phẩm.
import { Hono } from "hono";
import { z } from "zod";
import { bizcityAdviceDraftPrompt, bizcityCleanAdviceProduct, bizcityParseAdviceDraft } from "../../agent/consult/advice-draft.js";
import { defaultSummaryGenerator, type SummaryGenerator } from "../../conversation/thread-summarizer.js";
import { fail } from "../errors.js";
import { accountOfTenant, logWp, notFoundAccount, type WpEnv } from "../middleware.js";

const bodySchema = z.object({
  account_id: z.union([z.string().min(1).max(64), z.number().int().min(1).transform(String)]),
  product: z.unknown(),
});

/** Trần 10 lần/phút/khoá (bộ nhớ trong — đủ cho một nút bấm tay) */
const RATE_PER_MINUTE = 10;
const rate = new Map<number, { minute: number; n: number }>();
export function bizcityAdviceDraftAllowed(keyId: number, now = Date.now()): boolean {
  const minute = Math.floor(now / 60_000);
  const e = rate.get(keyId);
  if (!e || e.minute !== minute) {
    rate.set(keyId, { minute, n: 1 });
    return true;
  }
  if (e.n >= RATE_PER_MINUTE) return false;
  e.n++;
  return true;
}
export function bizcityResetAdviceDraftRateForTest(): void {
  rate.clear();
}

/** Test seam: thay model "summary" */
let compose: SummaryGenerator = defaultSummaryGenerator;
export function bizcitySetAdviceDraftComposerForTest(g: SummaryGenerator | null): void {
  compose = g ?? defaultSummaryGenerator;
}

export const consultAdviceDraftRoutes = new Hono<WpEnv>().post("/consult/advice-draft", async (c) => {
  const parsed = bodySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return fail(c, 400, "invalid_param", "Thân yêu cầu không hợp lệ", "Gửi {account_id, product:{name, short?, description?, categories?, attrs?}}.");
  const product = bizcityCleanAdviceProduct(parsed.data.product);
  if (!product) return fail(c, 400, "invalid_param", "Thiếu tên sản phẩm", "product.name là bắt buộc.");
  const acc = await accountOfTenant(c, parsed.data.account_id);
  if (!acc) return notFoundAccount(c);
  const keyId = c.get("tenant").keyId;
  if (!bizcityAdviceDraftAllowed(keyId)) return fail(c, 429, "rate_limited", "Soạn nháp quá nhanh", `Tối đa ${RATE_PER_MINUTE} lần mỗi phút.`);
  const text = await compose(bizcityAdviceDraftPrompt(product), { accountId: acc.id, threadId: "advice-draft" }).catch(() => "");
  const draft = bizcityParseAdviceDraft(text);
  // chỉ log kết cục — không log tên/mô tả sản phẩm
  logWp(c, "consult.advice_draft", { ok: !!draft });
  if (!draft) return fail(c, 502, "draft_failed", "Trợ lý chưa soạn được nháp", "Thử lại sau ít phút hoặc nhập tay.");
  return c.json({ ok: true, draft });
});
