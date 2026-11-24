// @axis twin-agent-axis@1 surface channel
import { TOOL_KEYS } from "../agent/tools/tool-catalog.js";
import { AUDIENCE_REASON_TEXT, bizcityAudienceToolsOff } from "./channel-audience.js";

/**
 * PHASE-0.109 S109-B14/B15 (62 §2) — which built-in tools a customer-care channel may use.
 *
 * The cell already filters tools by a list of what is OFF (`axis.toolsOff`, tool-registry.ts); a channel only adds to that list, it can
 * never turn back on a tool the Guru, the number or the plan turned off. Four groups, one preset:
 *   care   answer customers well (product lookup, shop notebooks, read a customer's photo, date)   -> ON  by default
 *   web    outside search (slower, costs money, drifts off-topic)                                   -> off by default
 *   heavy  images / music / video / voice / files                                                   -> off AND LOCKED: Messenger cannot send a file yet (debt N109-6)
 *   bg     research and background work (scrape, scholar, deep analysis, schedule)                  -> off by default
 * A tool key that is in no list defaults to OFF: a tool added to the cell tomorrow never reaches a customer by accident.
 */
// [2026-10-14 07:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B14/B15

export type ChannelToolGroup = "care" | "web" | "heavy" | "bg";

const CARE = new Set(["product_lookup", "notebook_search", "read_image", "get_datetime", "save_memory", "send_channel_card", "send_channel_media", "send_order_payment", "place_order"]);
const WEB = new Set(["web_search", "web_fetch", "search_wikipedia"]);

export function bizcityChannelToolGroupOf(key: string): ChannelToolGroup {
  if (CARE.has(key)) return "care";
  if (WEB.has(key)) return "web";
  if (key.startsWith("create_") || key === "send_file") return "heavy";
  return "bg";
}

/** Platforms whose heavy group stays locked (the platform adapter cannot deliver a file yet) */
const HEAVY_LOCKED = new Set(["messenger"]);

export const bizcityHeavyLocked = (platform: string): boolean => HEAVY_LOCKED.has(platform);

/** preset "Chăm khách": every known tool OFF except the care group */
export function bizcityPresetToolsOff(allKeys: readonly string[] = TOOL_KEYS): string[] {
  return allKeys.filter((k) => bizcityChannelToolGroupOf(k) !== "care");
}

/**
 * The tool keys left OUT of one channel turn: the page owner's list (or the preset when nobody chose), plus the locked heavy group,
 * plus - for a configured list - every key the cell knows that the list never mentioned AND is not a known group member is left alone
 * (a configured page owner only ever adds keys they saw on the screen).
 */
export function bizcityEffectiveToolsOff(conn: { toolsOff: readonly string[]; toolsConfigured: boolean }, platform: string, allKeys: readonly string[] = TOOL_KEYS): string[] {
  const off = new Set<string>(conn.toolsConfigured ? conn.toolsOff : bizcityPresetToolsOff(allKeys));
  if (bizcityHeavyLocked(platform)) for (const k of allKeys) if (bizcityChannelToolGroupOf(k) === "heavy") off.add(k);
  // [2026-10-15 10:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 SW-1 — channel-audience@1: whatever the page owner ticked, a tool the audience / the channel cannot carry stays OFF (only ever adds)
  for (const o of bizcityAudienceToolsOff({ platform }, allKeys)) off.add(o.key);
  return [...off].sort();
}

export type ChannelToolRow = { key: string; group: ChannelToolGroup; on: boolean; locked: boolean; lock_reason?: string };

/**
 * The list the site screen shows: only tools that can reach a customer turn (`available` = keys that survived the cell's own filters
 * for the customer role, no Zalo session, the tenant plan), marked on / off / locked for THIS page.
 */
export function bizcityChannelToolRows(available: readonly string[], conn: { toolsOff: readonly string[]; toolsConfigured: boolean }, platform: string, allKeys: readonly string[] = TOOL_KEYS): ChannelToolRow[] {
  const off = new Set(bizcityEffectiveToolsOff(conn, platform, allKeys));
  const locked = bizcityHeavyLocked(platform);
  const audienceOff = new Map(bizcityAudienceToolsOff({ platform }, allKeys).map((o) => [o.key, o.reason] as const));
  return [...available].sort().map((key) => {
    const group = bizcityChannelToolGroupOf(key);
    const heavyLock = locked && group === "heavy";
    const why = audienceOff.get(key);
    const isLocked = heavyLock || why !== undefined;
    return { key, group, on: !off.has(key), locked: isLocked, ...(heavyLock ? { lock_reason: "cần gửi tệp qua Messenger — phase sau" } : why ? { lock_reason: AUDIENCE_REASON_TEXT[why] } : {}) };
  });
}
