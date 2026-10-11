// @axis twin-agent-axis@1 surface zalo_personal,twinchat,gpt
import type { API } from "zca-js";
import type { TurnSurface } from "./turn-role.js";

/**
 * PHASE-0.87 BC-7 (Surface Adapter Guide §4) - what `runAgentTurn` and its tools may touch of the channel. The loop has no
 * zca `API` any more: each surface adapter hands it a port.
 *
 * - Zalo adapter (`message-turn-processor`, scheduler, "Thử bot"): `zaloChannelPort(api)` - the zca session is exposed ONLY
 *   as `zalo`, the platform handle of tools that act on Zalo itself (send file/sticker/reaction, tag, group admin, poll,
 *   undo, cross-thread). Those tools declare `platform: "zalo"` in the catalog.
 * - Web adapter (TwinChat / Twin GPT, BC-8): `webChannelPort(surface)` - `zalo: null` ⇒ every `platform:"zalo"` tool is left
 *   out of the schema AND of the persona's capability list (same filter), so the model never promises a Zalo action on
 *   the web. The answer text itself is delivered by the adapter (A3), not by the loop.
 *
 * The only surface branch the loop keeps is the channel-format block of the persona (`channel-format.ts`).
 */
export type ChannelPort = {
  surface: TurnSurface;
  /** zca session of the Zalo number - null on surfaces that are not Zalo */
  zalo: API | null;
};

export function zaloChannelPort(api: API): ChannelPort {
  return { surface: "zalo_personal", zalo: api };
}

export function webChannelPort(surface: Exclude<TurnSurface, "zalo_personal">): ChannelPort {
  return { surface, zalo: null };
}

/** Platform handle for a `platform:"zalo"` tool. The registry never builds such a tool without it, so this is a bug guard. */
export function zaloOf(ctx: { port: ChannelPort }): API {
  if (!ctx.port.zalo) throw new Error(`Tool Zalo được dựng trong lượt không có phiên Zalo (surface ${ctx.port.surface})`);
  return ctx.port.zalo;
}
