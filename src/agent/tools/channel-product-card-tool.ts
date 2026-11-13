// [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-2 — tool `send_channel_card`: the product card of a chat channel (Messenger), queued for the runner to send AFTER the text answer
import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "./tool-catalog-types.js";
import { bizcityProductCardCaption, PRODUCT_CARD_MAX_REFS } from "./send-product-card-tool.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import type { ChannelCard } from "../../channel-hook/fb-graph.js";

/** Subtitle = "giá · tình trạng" (the title goes to the card title, the link to its button) */
export function bizcityChannelCardOf(it: Parameters<typeof bizcityProductCardCaption>[0] & { ref: string; media?: { image_url?: string; gallery?: string[] } }): ChannelCard {
  const lines = bizcityProductCardCaption(it).split("\n");
  const subtitle = lines.length >= 2 && lines[1] !== it.link ? lines[1]! : "";
  return { ref: it.ref, title: it.title, subtitle, imageUrl: it.media?.image_url || (it.media?.gallery ?? [])[0] || "", link: it.link ?? "" };
}

/**
 * Same rule as `send_product_card` (Zalo): the model gives only a `ref`, every URL comes from the consult result of THIS turn (no link injection). Nothing is sent
 * here - the cards wait in `axis.outboundCards` until the runner has delivered the text answer (the customer reads the reason, then sees the cards).
 */
export function createChannelProductCardTool(ctx: ToolContext) {
  return tool({
    description:
      "Gửi THẺ sản phẩm (ảnh, tên, giá, tình trạng, nút Xem sản phẩm) cho khách đang chat. Chỉ dùng SAU khi công cụ tìm sản phẩm của lượt này đã trả món nên gợi ý; chỉ truyền ref của món đã gợi ý (tối đa 3). Thẻ được gửi ngay sau câu trả lời chữ của bạn, nên câu chữ chỉ cần nói lý do chọn món, không lặp lại giá và link.",
    inputSchema: z.object({
      refs: z.array(z.string().min(3).max(80)).min(1).max(PRODUCT_CARD_MAX_REFS).describe("ref của món đã được gợi ý trong lượt này, vd ['product:412']"),
    }),
    execute: async ({ refs }) => {
      const items = ctx.axis?.consultItems ?? [];
      const uniq = [...new Set(refs.map((r) => r.trim()))].slice(0, PRODUCT_CARD_MAX_REFS);
      const unknown = uniq.filter((r) => !items.some((it) => it.ref === r));
      if (unknown.length > 0 || uniq.length === 0) {
        const known = items.map((it) => it.ref).join(", ");
        return ketQuaLoi(`consult_card_unknown_ref: ${unknown.join(", ") || "(trống)"} không nằm trong kết quả tư vấn của lượt này. ${known ? `Chỉ gửi được: ${known}.` : "Chưa có kết quả tư vấn: hãy tìm sản phẩm trước."}`);
      }
      const queue = (ctx.axis!.outboundCards ??= []);
      let queued = 0;
      for (const ref of uniq) {
        if (queue.some((c) => c.ref === ref) || queue.length >= PRODUCT_CARD_MAX_REFS) continue;
        queue.push(bizcityChannelCardOf(items.find((x) => x.ref === ref)!));
        queued++;
      }
      return `Đã xếp ${queued} thẻ sản phẩm sẽ hiện ngay sau câu trả lời của bạn. Câu chữ chỉ cần nói lý do chọn món; đừng chép lại giá/link.`;
    },
  });
}
