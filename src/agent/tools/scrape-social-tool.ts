import { tool } from "ai";
import { z } from "zod";
import { runApifyActor } from "../../shared/apify-client.js";
import { resolveApify, type ProviderScope } from "../../brain-core/providers/registry.js";
import type { PlatformApifySettings } from "../../config/runtime-platform-media-settings.js";
import type { ToolContext } from "./index.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { wrapUntrustedContent } from "./wrap-untrusted-content.js";
import { meterTool } from "../../brain-core/usage/tool-usage.js";

type Platform = "facebook" | "tiktok" | "youtube" | "shopee";

function actorCho(settings: PlatformApifySettings, platform: Platform): string {
  switch (platform) {
    case "facebook":
      return settings.actorFacebook;
    case "tiktok":
      return settings.actorTiktok;
    case "youtube":
      return settings.actorYoutube;
    case "shopee":
      return settings.actorShopee;
  }
}

/**
 * Cấu hình Apify hiệu lực cho scope này, qua registry (PHASE-0.85 §Z1): chủ
 * cell đọc khoá agent như cũ (độc lập từng "nhân sự"), tenant chỉ đọc cấu
 * hình NỀN TẢNG. `undefined` = chưa đủ (thiếu token hoặc chưa có actor nào).
 */
function apifyConfigCua(scope: ProviderScope): PlatformApifySettings | undefined {
  const r = resolveApify(scope);
  return r.ok ? r.settings : undefined;
}

/** Scope này đã cấu hình Apify đủ để tool vào schema chưa - dùng cho `available(scope)` */
export function agentCoApify(scope: ProviderScope): boolean {
  return resolveApify(scope).ok;
}

/**
 * Cào dữ liệu công khai từ Facebook/TikTok/YouTube/Shopee qua Apify.
 *
 * Token + actor ID là của RIÊNG agent đang chạy lượt này (cấu hình trong trang
 * sửa Agent) - mỗi "nhân sự" độc lập hoàn toàn. Actor ID do người dùng chọn
 * trên Apify Store rồi dán vào; tool gửi input theo quy ước phổ biến nhất
 * (`startUrls` + `maxItems`) vì không biết trước actor mong hình dạng gì.
 */
export function createScrapeSocialTool(ctx: ToolContext) {
  const agent = ctx.agent;
  return tool({
    description:
      "Cào dữ liệu công khai (bài đăng, video, sản phẩm...) từ 1 URL Facebook/TikTok/YouTube/Shopee qua Apify. Token + actor ID cấu hình RIÊNG cho agent này ở trang Agents.",
    inputSchema: z.object({
      platform: z.enum(["facebook", "tiktok", "youtube", "shopee"]).describe("Nền tảng cần cào"),
      url: z.string().url().describe("URL trang/hồ sơ/video/sản phẩm cần cào"),
      maxItems: z.number().int().min(1).max(200).optional().describe("Số item tối đa, mặc định 20"),
    }),
    execute: async ({ platform, url, maxItems }, { toolCallId }) => {
      const scope: ProviderScope = { tenantId: ctx.account.tenantId, agent };
      const settings = apifyConfigCua(scope);
      if (!settings) {
        return ketQuaLoi(
          ctx.account.tenantId > 0
            ? "Chưa có dịch vụ cào dữ liệu (Apify) nền tảng cho tenant. Nói cho người dùng biết tính năng này chưa mở."
            : "Agent này chưa cấu hình Apify token. Nói cho người dùng biết cần vào trang Agents, mở agent này, nhập token Apify trong mục Cào dữ liệu.",
        );
      }
      const actorId = actorCho(settings, platform);
      if (!actorId) {
        return ketQuaLoi(
          ctx.account.tenantId > 0
            ? `Chưa có Actor ID nền tảng cho ${platform}. Nói cho người dùng biết tính năng này chưa mở cho ${platform}.`
            : `Agent này chưa cấu hình Actor ID cho ${platform}. Nói cho người dùng biết cần vào trang Agents, mở agent này, nhập Actor ID cho ${platform}.`,
        );
      }

      let items: unknown[];
      try {
        // PHASE-0.85 §Z4.6 (S85-A6): unit "run" (1 lần chạy actor), khớp quota per_day của capability
        // scrape_social_data (01-CONTRACTS §C85-1) - KHÁC số item trả về (Hub tính tiền qua provider_cost_usd riêng nếu có).
        items = await meterTool(
          { tenantId: scope.tenantId, accountId: ctx.account.id, threadId: ctx.message.threadId, turnId: ctx.turnId, callId: toolCallId, tool: "scrape_social_data", provider: "apify", unit: "run" },
          async () => ({ value: await runApifyActor(actorId, { startUrls: [{ url }], maxItems: maxItems ?? 20 }, settings.token), units: 1, providerCostUsd: null }),
        );
      } catch (err) {
        return ketQuaLoi(
          `Apify chạy actor ${platform} lỗi: ${err instanceof Error ? err.message : String(err)}. Kiểm tra lại actor ID/token, hoặc thử URL khác.`,
        );
      }

      if (items.length === 0) {
        return ketQuaLoi(`Actor ${platform} không trả về item nào cho URL này. URL có thể sai định dạng actor đang mong đợi.`);
      }

      const body = JSON.stringify(items.slice(0, maxItems ?? 20), null, 2);
      return wrapUntrustedContent(
        `Kết quả cào ${platform} cho ${url} (${items.length} item):\n${body}`,
        `Apify ${platform}: ${url}`,
      );
    },
  });
}
