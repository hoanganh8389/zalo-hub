// @axis twin-agent-axis@1 tool astro_self
import { tool } from "ai";
import { z } from "zod";
import { botTimeZone } from "../../../config/runtime-tuning-settings.js";
import type { AstroSelfItem } from "../../../brain-core/packs/pack-items.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";
import { wrapUntrustedContent } from "../wrap-untrusted-content.js";
import { dayInTz } from "./biz-sales-tool.js";
import { asOfLine, readOwnerPack } from "./read-owner-pack.js";

/**
 * PHASE-0.87 BC-4 - owner tool `astro_self` (mode `astro_self`, pack `astro_self`: the principal's own `is_self` profile,
 * R-COACHEE.4). Read-only summary the site computed; the cell never calls an astrology API (R-PF-2). Only the owner's
 * own chart - there is no parameter to ask for someone else's.
 */
export const ASTRO_SELF_GATE = { mode: "astro_self", group: "read" } as const;

export function periodsAround(item: AstroSelfItem, day: string, count = 3): AstroSelfItem["periods"] {
  const sorted = [...item.periods].sort((a, b) => a.from.localeCompare(b.from));
  const start = sorted.findIndex((p) => p.to >= day);
  return start < 0 ? [] : sorted.slice(start, start + count);
}

export function createAstroSelfTool(ctx: Pick<ToolContext, "axis">) {
  return tool({
    // W2-10: lượt nhân sự đọc gói astro_self của CHÍNH họ (khoá theo user_hash) - lời mô tả theo vai, bản của chủ giữ nguyên
    description:
      ctx.axis?.role === "staff"
        ? "Xem lá số chiêm tinh CỦA CHÍNH người đang nhắn (nhân sự của shop; tóm tắt bản đồ sao gốc + các giai đoạn vận hạn quanh một ngày). Chỉ có lá số của chính họ, không xem được cho người khác. Kèm thời điểm dữ liệu (as_of)."
        : "Xem lá số chiêm tinh CỦA CHÍNH CHỦ tài khoản (tóm tắt bản đồ sao gốc + các giai đoạn vận hạn quanh một ngày). Chỉ có lá số của chủ, không xem được cho người khác. Kèm thời điểm dữ liệu (as_of).",
    inputSchema: z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Ngày cần xem vận hạn (YYYY-MM-DD), bỏ trống = hôm nay"),
    }),
    execute: async ({ date }) => {
      try {
        const r = await readOwnerPack<AstroSelfItem>(ctx.axis, "astro_self");
        if (r.ok === false) return r;
        const item = r.items[0];
        if (!item) return `Lá số (${asOfLine(r.pack)}): chủ chưa có hồ sơ chiêm tinh của chính mình trên website.`;
        const day = date ?? dayInTz(new Date(), botTimeZone());
        const periods = periodsAround(item, day);
        const parts = [`Bản đồ sao gốc:\n${item.natal_summary}`];
        parts.push(
          periods.length > 0
            ? `Vận hạn từ ${day}:\n${periods.map((p) => `- ${p.from} → ${p.to}: ${p.highlights}`).join("\n")}`
            : `Chưa có dữ liệu vận hạn cho ${day} (website chỉ tính sẵn một số giai đoạn).`,
        );
        return `Lá số của chủ (${asOfLine(r.pack)}):\n${wrapUntrustedContent(parts.join("\n\n"), "Lá số chiêm tinh của chủ")}`;
      } catch (err) {
        return ketQuaLoi(`Xem lá số lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}
