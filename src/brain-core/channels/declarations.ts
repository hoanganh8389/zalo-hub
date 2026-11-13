// @contract channel-declaration@1.0.0
/**
 * PHASE-0.90 S90-G1 (R-CID-13, doc 20 §3) - the channels the cell knows. A turn on a platform that is not declared here is
 * refused (HTTP 403 `channel_not_declared`, four R-ERROR-UX fields). Mirrors `contracts/fixtures/cid/channel-declaration.json`
 * (the runtime NEVER reads the contracts folder - the Docker image may not ship it); `declarations.test.ts` asserts the two
 * are equal, so a change on one side without the other turns CI red.
 *
 * `direction`: internal = the business's own people (owner/staff may exist); external = customers (D90-4: such a channel
 * never gives more than `customer`). `max_role` = the highest role the platform can ever give.
 */

export type ChannelRole = "owner" | "staff" | "customer";

export type ChannelDeclaration = {
  platform: string;
  direction: "internal" | "external";
  default_role: ChannelRole;
  max_role: ChannelRole;
  channel_ref_source: string;
  platform_uid_source: string;
  adapter: { a1: string; a2: string; a3: string; a4: string };
};

export const CHANNEL_DECLARATIONS: readonly ChannelDeclaration[] = [
  { platform: "zalo", direction: "internal", default_role: "customer", max_role: "owner", channel_ref_source: "account_id (the number)", platform_uid_source: "Zalo uidFrom", adapter: { a1: "cell zalo-hub listener", a2: "contacts upsert", a3: "zalo send", a4: "cell history + usage" } },
  { platform: "wp", direction: "internal", default_role: "customer", max_role: "owner", channel_ref_source: "client_instance_id (the site)", platform_uid_source: "wp_user_id of that site", adapter: { a1: "site BizCity_Twin_Web_Turn", a2: "contacts upsert", a3: "SSE to browser", a4: "site transcript + cell history" } },
  { platform: "web_guest", direction: "external", default_role: "customer", max_role: "customer", channel_ref_source: "client_instance_id (the site)", platform_uid_source: "guest session id", adapter: { a1: "site /gpt/ guest", a2: "contacts upsert", a3: "SSE to browser", a4: "site transcript" } },
  { platform: "zalo_oa", direction: "external", default_role: "customer", max_role: "customer", channel_ref_source: "oa_id", platform_uid_source: "OA user id", adapter: { a1: "site zalo_oa webhook", a2: "Identity_Hub::bind", a3: "OA send API", a4: "CRM contact_inboxes + usage" } },
  { platform: "fb", direction: "external", default_role: "customer", max_role: "customer", channel_ref_source: "page_id", platform_uid_source: "commenter / user id", adapter: { a1: "site BizCity_FB_Channel_Adapter webhook", a2: "Identity_Hub::bind", a3: "/{comment_id}/comments", a4: "CRM contact_inboxes + usage" } },
  { platform: "fb_group", direction: "external", default_role: "customer", max_role: "customer", channel_ref_source: "group_id", platform_uid_source: "member id", adapter: { a1: "site scheduled group feed read (flag)", a2: "Identity_Hub::bind", a3: "group comment reply", a4: "CRM contact_inboxes + usage" } },
  { platform: "messenger", direction: "external", default_role: "customer", max_role: "customer", channel_ref_source: "page_id", platform_uid_source: "PSID", adapter: { a1: "site BizCity_FB_Channel_Adapter webhook", a2: "Identity_Hub::bind", a3: "/me/messages (24 h window)", a4: "CRM contact_inboxes + usage" } },
  { platform: "ig", direction: "external", default_role: "customer", max_role: "customer", channel_ref_source: "ig_account_id", platform_uid_source: "IGSID", adapter: { a1: "declared, adapter later", a2: "Identity_Hub::bind", a3: "IG send API", a4: "CRM contact_inboxes + usage" } },
  { platform: "tiktok_shop", direction: "external", default_role: "customer", max_role: "customer", channel_ref_source: "shop_id", platform_uid_source: "buyer id", adapter: { a1: "declared, adapter later", a2: "Identity_Hub::bind", a3: "shop reply API", a4: "CRM contact_inboxes + usage" } },
  { platform: "shopee", direction: "external", default_role: "customer", max_role: "customer", channel_ref_source: "shop_id", platform_uid_source: "buyer id", adapter: { a1: "declared, adapter later", a2: "Identity_Hub::bind", a3: "shop reply API", a4: "CRM contact_inboxes + usage" } },
  // [2026-10-05 04:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-B1-2 — the site Scheduler's internal channel - kind job_result / job_due of channel-inbound@1.1 (doc 30 §3)
  { platform: "scheduler", direction: "internal", default_role: "customer", max_role: "owner", channel_ref_source: "client_instance_id (the site)", platform_uid_source: "user_hash of the person who assigned the job", adapter: { a1: "site BizCity_Scheduler_Report_Back", a2: "none (internal)", a3: "cell deliverProactively to the assigner's 1-1 chat", a4: "site crm_events row + cell trace" } },
];

export const DECLARED_PLATFORMS: readonly string[] = ["zalo", "wp", "web_guest", "zalo_oa", "fb", "fb_group", "messenger", "ig", "tiktok_shop", "shopee", "scheduler"];

/** The refusal of an undeclared platform - same four fields as every R-ERROR-UX frame (fixture `refusal`) */
export const CHANNEL_NOT_DECLARED = {
  code: "channel_not_declared",
  status: 403,
  message: "Kênh này chưa được khai báo.",
  hint: "Khai báo kênh (channel-declaration@1) trước khi kết nối.",
  help_code: "S90-G1-403",
} as const;

export function declarationOf(platform: string): ChannelDeclaration | null {
  return CHANNEL_DECLARATIONS.find((d) => d.platform === platform) ?? null;
}

export function isDeclared(platform: string): boolean {
  return declarationOf(platform) !== null;
}

/** Highest role the platform can ever give (`max_role`); null when the platform is not declared */
export function roleCeilingOf(platform: string): ChannelRole | null {
  return declarationOf(platform)?.max_role ?? null;
}

const RANK: Record<ChannelRole, number> = { customer: 0, staff: 1, owner: 2 };

/**
 * Role the CELL gives a contact that came through an adapter with no proof of a higher one: an external channel is always
 * `customer` (R-CID-8, D90-4); otherwise the declared default, never above the ceiling. Undeclared ⇒ null.
 */
export function channelRoleOf(platform: string): ChannelRole | null {
  const d = declarationOf(platform);
  if (!d) return null;
  if (d.direction === "external" && d.max_role === "customer") return "customer";
  return RANK[d.default_role] <= RANK[d.max_role] ? d.default_role : d.max_role;
}
