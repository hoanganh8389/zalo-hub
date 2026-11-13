// [2026-10-28 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 golden G (chủ: "Messenger có gửi ảnh tương tự được không?") — tool `send_channel_media`: the ORIGINAL photo of a public Kho note (poster, bảng giá) on a chat
// channel (Messenger). Same rule as `send_site_media` on Zalo: the model gives only a url that THIS turn's Kho search returned (axis.siteMedia), never its own. Nothing is sent here: the photo waits in
// `axis.outboundCards` (a card with only a picture) until the runner has delivered the text answer, like the product cards.
import { tool } from "ai";
import { z } from "zod";
import type { ChannelCard } from "../../channel-hook/fb-graph.js";
import { MESSENGER_CARD_MAX } from "../../channel-hook/fb-graph.js";
import type { ToolContext } from "./tool-catalog-types.js";
import { ketQuaLoi } from "./tool-failure-result.js";

/** Pure: the card of one Kho photo (title = the caption or the note's title, ≤ 80 chars; no subtitle, no link). */
export function bizcityMediaCardOf(url: string, title: string, index: number): ChannelCard {
  return { ref: `media:${index + 1}`, title: title.trim().slice(0, 80) || "Hình ảnh", subtitle: "", imageUrl: url, link: "" };
}

export function createChannelMediaTool(ctx: ToolContext) {
  return tool({
    description:
      "Gửi ẢNH GỐC (poster, bảng giá, chương trình) của tài liệu trong Kho tri thức vào Messenger ngay SAU câu trả lời. Chỉ dùng url ảnh mà phần Kho tri thức của lượt này ghi \"[Có ảnh gốc gửi được …url: …]\" (không tự đặt url). Tối đa 3 ảnh.",
    inputSchema: z.object({
      items: z.array(z.object({ url: z.string().min(8).max(2000), caption: z.string().max(120).optional() })).min(1).max(MESSENGER_CARD_MAX),
    }),
    execute: async ({ items }) => {
      const allowed = ctx.axis?.siteMedia ?? [];
      const unknown = items.filter((it) => !allowed.some((m) => m.url === it.url.trim()));
      if (unknown.length > 0) return ketQuaLoi(`media_url_not_from_kho: url ảnh phải lấy từ phần Kho tri thức của lượt này. ${allowed.length ? `Có thể gửi: ${allowed.slice(0, 3).map((m) => `${m.title || "ảnh"}: ${m.url}`).join(" · ")}` : "Lượt này chưa có ảnh nào từ Kho."}`);
      const queue = (ctx.axis!.outboundCards ??= []);
      let queued = 0;
      for (const it of items) {
        const url = it.url.trim();
        if (queue.some((c) => c.imageUrl === url) || queue.length >= MESSENGER_CARD_MAX) continue;
        const m = allowed.find((x) => x.url === url)!;
        queue.push(bizcityMediaCardOf(url, it.caption ?? m.title ?? "", queue.length));
        queued++;
      }
      return `Đã xếp ${queued} ảnh sẽ hiện ngay sau câu trả lời. Câu chữ không cần chép lại url.`;
    },
  });
}

// [2026-10-28 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 golden G (chủ: "cho messenger cũng gửi ảnh") — the runner queues the photo of the Kho note the answer was built from, WITHOUT relying on the model
// calling the tool (turn 14903: images 2, text only). Only when the model queued nothing itself; ≤ 2 photos; the same photo (by title) is not sent again to the same conversation within 30 minutes.
const recentMedia = new Map<string, number>();
export const AUTO_MEDIA_MAX = 2;
export const AUTO_MEDIA_REPEAT_MS = 30 * 60_000;

/** Queue the turn's Kho photos on `axis.outboundCards`; returns how many were queued. */
export function bizcityAutoQueueKhoPhotos(axis: { siteMedia?: { url: string; title: string }[]; outboundCards?: ChannelCard[] } | null | undefined, threadKey: string, now = Date.now()): number {
  if (!axis || (axis.outboundCards?.length ?? 0) > 0) return 0;
  for (const [k, at] of recentMedia) if (now - at > AUTO_MEDIA_REPEAT_MS) recentMedia.delete(k);
  const queue = (axis.outboundCards ??= []);
  let n = 0;
  for (const m of axis.siteMedia ?? []) {
    if (n >= AUTO_MEDIA_MAX) break;
    const key = `${threadKey}|${m.title.trim().toLowerCase()}`;
    if (recentMedia.has(key)) continue;
    recentMedia.set(key, now);
    queue.push(bizcityMediaCardOf(m.url, m.title, queue.length));
    n++;
  }
  if (queue.length === 0) delete axis.outboundCards;
  return n;
}
