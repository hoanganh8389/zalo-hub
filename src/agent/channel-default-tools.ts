// @axis twin-agent-axis@1 surface channel
/**
 * PHASE-0.109 S109-L30 (owner: "mcp mặc định có sẵn: giới thiệu hàng hoá theo luật bác sĩ, không cấu hình workflow") — a customer on an EXTERNAL care channel (Messenger) gets the
 * shop's product consult out of the box. The site already ships it as the Guru's default `customer_tools` (`commerce.search_products`, doctor rule on, threshold 60); this only covers
 * the case where NO site profile reached the cell for the turn (the Guru id is not mapped yet, the site is an older build, the profile fetch failed): the cell then falls back to the
 * same single read-only tool instead of answering blind.
 *
 * It never overrides a Guru the site DID describe: `source: "profile"` with an empty list means the owner closed every customer tool, and that stays closed.
 * Read-only public catalog only (the site refuses anything else to the `guru:public` principal); the cards of a Zalo turn are replaced by text on this surface (consult-block `cards:false`).
 */
export const CHANNEL_DEFAULT_CUSTOMER_TOOLS: readonly string[] = ["commerce.search_products"];

export function bizcityChannelCustomerTools(surface: string | undefined, guruSource: string | undefined, fromGuru: readonly string[]): string[] {
  if (fromGuru.length > 0) return [...fromGuru];
  if (surface === "channel" && guruSource !== "profile") return [...CHANNEL_DEFAULT_CUSTOMER_TOOLS];
  return [];
}
