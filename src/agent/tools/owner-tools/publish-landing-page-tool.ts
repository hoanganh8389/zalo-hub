// @axis twin-agent-axis@1 tool publish_landing_page
/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-16 11:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-L7/B2 — new file: owner/staff tool `publish_landing_page` (mode `content`, R2 publish, two steps).
import { tool } from "ai";
import { z } from "zod";
import { callSiteTool, mcpEligible, siteScopeOf } from "../../../brain-core/mcp/site-tools.js";
import type { TurnAxis } from "../../turn-axis.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";
import { writeCall } from "./create-landing-page-tool.js";

/**
 * PHASE-0.118 - the ONLY way a page the assistant built becomes public. Same two-step shape as `place_order`:
 *   1) call WITHOUT confirm  → the site answers a preview (public address, title) + a confirm_token bound to the arguments; NOTHING is published;
 *      the owner is asked "đăng nhé?"
 *   2) call with confirm=true → replays EXACTLY the page and token of step 1 (the model cannot change the page between the preview and the "yes")
 * The token lives only here, per conversation, 10 minutes, one attempt (a retry starts from a fresh preview). The cell publishes nothing by itself:
 * `wp.page.publish` (R2, confirm ALWAYS) runs on the site as the WordPress user of the person, and refuses a page the assistant did not build.
 */
export const PUBLISH_LANDING_PAGE_GATE = { mode: "content", group: "action" } as const;
export const PAGE_PUBLISH_TOOL = "wp.page.publish";
const PENDING_TTL_MS = 10 * 60_000;
const PENDING_MAX = 200;

type Pending = { pageId: number; token: string; expiresAt: number };
const pending = new Map<string, Pending>();

/** tests only */
export function resetPendingPublishForTest(): void {
  pending.clear();
}
export const pendingPublishOf = (key: string): Pending | undefined => pending.get(key);

export const publishLandingPageSchema = z.object({
  page_id: z.number().int().min(1).max(2_000_000_000).optional().describe("Mã trang cần đăng (lấy từ dòng «Mã trang» của kết quả create_landing_page). Chỉ cần ở BƯỚC 1"),
  confirm: z.boolean().optional().describe("true = chủ ĐÃ đồng ý bản xem trước; khi đó không cần truyền gì khác"),
});
export type PublishLandingPageInput = z.infer<typeof publishLandingPageSchema>;

const NOT_OWNER = "not_owner_turn: chỉ chủ hoặc nhân sự được cấp quyền mới đăng trang web được.";
const SITE_NOT_READY = "site_not_ready: website chưa sẵn sàng đăng trang (chưa bật công cụ đăng trang hoặc chưa kết nối). Nói thật với chủ, không tự đăng bằng cách khác.";
const oneLine = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** The whole flow, `call` injectable for tests. Never throws on site errors (they come back as text). */
export async function publishLandingPage(axis: TurnAxis | undefined, key: string, input: PublishLandingPageInput, call: typeof callSiteTool = callSiteTool, now: () => number = Date.now): Promise<string | ReturnType<typeof ketQuaLoi>> {
  if (!axis || (axis.role !== "owner" && axis.role !== "staff")) return ketQuaLoi(NOT_OWNER);
  if (!axis.modes.includes("content")) return ketQuaLoi("mode_not_allowed: tài khoản này chưa được cấp quyền đăng trang web.");
  if (!mcpEligible(axis) || !axis.siteTools?.some((d) => d.name === PAGE_PUBLISH_TOOL)) return ketQuaLoi(SITE_NOT_READY);
  if (pending.size > PENDING_MAX) for (const [k, v] of pending) if (v.expiresAt < now()) pending.delete(k);

  if (input.confirm === true) {
    const p = pending.get(key);
    if (!p || p.expiresAt < now()) {
      pending.delete(key);
      return ketQuaLoi("publish_confirm_missing: chưa có bản xem trước còn hạn. Gọi publish_landing_page KHÔNG confirm (kèm page_id) trước, đọc lại cho chủ và đợi chủ đồng ý.");
    }
    pending.delete(key); // one confirmation = one attempt
    const r = await writeCall(axis, PAGE_PUBLISH_TOOL, { page_id: p.pageId, confirm_token: p.token }, call, PAGE_PUBLISH_TOOL, (d) => d.status === "done");
    if (!r.ok) return r.policy ? r.text : ketQuaLoi(`Chưa đăng được trang #${p.pageId}: ${r.message}. Nói thật với chủ; muốn thử lại thì xem trước lại từ đầu.`);
    if (r.data.status !== "done") return ketQuaLoi(`publish_failed: website chưa đăng trang #${p.pageId}. Nói thật với chủ, không nói là đã đăng.`);
    // [2026-10-24 06:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-E2 — the page is public ⇒ external-publication-evidence@1 {site_ref, post_id, post_type, link}; detached, never fails the publish
    void import("../../../brain-api/evidence-record.js").then((ev) => ev.bizcityRecordWpPublication(siteScopeOf(axis), { pageId: p.pageId, result: r.data, confirmToken: p.token })).catch(() => false);
    const url = oneLine(r.data.url, 500);
    if (!url) return ketQuaLoi(`Website báo đã đăng trang #${p.pageId} nhưng không trả địa chỉ nên chưa chắc. Nói thật với chủ, không bịa link.`);
    return r.data.duplicate === true
      ? `Trang #${p.pageId} đã được đăng từ trước rồi, không đăng lại. Địa chỉ: ${url}\nBáo cho chủ đúng địa chỉ này, không thêm link nào khác.`
      : `Đã ĐĂNG công khai trang #${p.pageId}. Địa chỉ: ${url}\nBáo cho chủ đúng địa chỉ này, không thêm link nào khác.`;
  }

  if (!input.page_id) return ketQuaLoi("publish_page_missing: cần mã trang (dòng «Mã trang» khi dựng trang). Hỏi chủ trang nào nếu chưa rõ; không đoán mã.");
  const r = await writeCall(axis, PAGE_PUBLISH_TOOL, { page_id: input.page_id }, call, `${PAGE_PUBLISH_TOOL}.preview`);
  if (!r.ok) return r.policy ? r.text : ketQuaLoi(`Chưa xem trước được việc đăng trang #${input.page_id}: ${r.message}. Nói thật với chủ.`);
  const token = typeof r.data.confirm_token === "string" ? r.data.confirm_token : "";
  const preview = r.data.preview && typeof r.data.preview === "object" ? (r.data.preview as Record<string, unknown>) : {};
  if (r.data.status !== "needs_confirmation" || !token) return ketQuaLoi("publish_preview_failed: website không trả bản xem trước nên CHƯA đăng gì. Nói thật với chủ.");
  const summary = oneLine(preview.summary, 400);
  if (!summary) return ketQuaLoi("publish_preview_failed: bản xem trước thiếu nội dung nên CHƯA đăng gì. Nói thật với chủ.");
  pending.set(key, { pageId: input.page_id, token, expiresAt: now() + PENDING_TTL_MS });
  return `BẢN XEM TRƯỚC (CHƯA đăng). Đọc lại nguyên văn cho chủ rồi hỏi "đăng nhé?": ${summary}\nKhi chủ đồng ý, gọi publish_landing_page với confirm=true (không đổi gì khác). Nếu chủ muốn sửa trang trước thì chưa đăng; gọi lại KHÔNG confirm khi sẵn sàng.`;
}

export function createPublishLandingPageTool(ctx: Pick<ToolContext, "axis" | "message">) {
  return tool({
    description:
      "ĐĂNG CÔNG KHAI một trang landing page đã dựng bằng create_landing_page. BƯỚC 1: gọi với page_id (KHÔNG confirm) - website trả bản xem trước (địa chỉ công khai), CHƯA đăng: đọc lại cho chủ và hỏi \"đăng nhé?\". BƯỚC 2: chỉ khi chủ đồng ý rõ ràng, gọi lại với confirm=true. Không bao giờ tự đăng khi chủ chưa nói đồng ý. Chỉ đăng được trang trợ lý đã dựng và còn là bản nháp.",
    inputSchema: publishLandingPageSchema,
    execute: async (input) => {
      const axis = ctx.axis;
      if (!axis) return ketQuaLoi(NOT_OWNER);
      try {
        const key = `${axis.accountId}|${ctx.message?.threadId ?? "web"}|${axis.userHash}`;
        return await publishLandingPage(axis, key, input);
      } catch (err) {
        return ketQuaLoi(`Đăng trang lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}
