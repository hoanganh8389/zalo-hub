import { tool } from "ai";
import { z } from "zod";
import { runApifyActor } from "../../shared/apify-client.js";
import type { AgentProfile } from "../../config/agent-store.js";
import type { ToolContext } from "./index.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { wrapUntrustedContent } from "./wrap-untrusted-content.js";

type Platform = "facebook" | "tiktok" | "youtube" | "shopee";

/**
 * Cấu hình Apify RIÊNG của agent (độc lập từng "nhân sự") - đọc thẳng từ
 * `AgentProfile`, KHÔNG dùng cấu hình chung. Trần Pick tối thiểu để dùng lại
 * được cho cả `available(scope)` (scope chỉ mang phần này của agent).
 */
type ApifyConfigCuaAgent = Pick<
  AgentProfile,
  "apifyToken" | "apifyActorFacebook" | "apifyActorTiktok" | "apifyActorYoutube" | "apifyActorShopee"
>;

function actorCho(agent: ApifyConfigCuaAgent, platform: Platform): string {
  switch (platform) {
    case "facebook":
      return agent.apifyActorFacebook;
    case "tiktok":
      return agent.apifyActorTiktok;
    case "youtube":
      return agent.apifyActorYoutube;
    case "shopee":
      return agent.apifyActorShopee;
  }
}

/**
 * Agent này đã cấu hình Apify đủ để tool vào schema chưa: có token VÀ ít nhất
 * 1 actor. Dùng cho `available(scope)` ở tool-catalog-read.ts.
 */
export function agentCoApify(agent: ApifyConfigCuaAgent): boolean {
  return (
    Boolean(agent.apifyToken) &&
    Boolean(
      agent.apifyActorFacebook || agent.apifyActorTiktok || agent.apifyActorYoutube || agent.apifyActorShopee,
    )
  );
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
    execute: async ({ platform, url, maxItems }) => {
      if (!agent.apifyToken) {
        return ketQuaLoi(
          "Agent này chưa cấu hình Apify token. Nói cho người dùng biết cần vào trang Agents, mở agent này, nhập token Apify trong mục Cào dữ liệu.",
        );
      }
      const actorId = actorCho(agent, platform);
      if (!actorId) {
        return ketQuaLoi(
          `Agent này chưa cấu hình Actor ID cho ${platform}. Nói cho người dùng biết cần vào trang Agents, mở agent này, nhập Actor ID cho ${platform}.`,
        );
      }

      let items: unknown[];
      try {
        items = await runApifyActor(actorId, { startUrls: [{ url }], maxItems: maxItems ?? 20 }, agent.apifyToken);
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
