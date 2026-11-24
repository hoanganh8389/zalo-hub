/**
 * PHASE-0.114 — the PRODUCT DEFAULTS of the Composio auto-reply (owner, 2026-10-15, after the first real send went through).
 * One place, no imports: `config/env.ts` reads these as the schema defaults and a test pins them, so the docs, the code and the screen cannot drift.
 *
 *   Messenger  : the cell ANSWERS BY ITSELF (mode `auto`, COMPOSIO_AUTO_SEND on) — "small win": a page selected today answers its customers today.
 *   A person replied in the Page inbox : the cell stays out of that conversation for 15 minutes; the page owner can change it per page.
 *   Drafts     : OFF by default. Nothing waits for approval unless the owner picks "Tự soạn nháp" for a page. A refused auto-send is
 *                recorded as failed and handed to a person in the CRM; it never turns into a draft nobody asked for.
 *   Comments   : OFF by default (a public reply is shown to everybody and a draft is not wanted): the owner turns them on with COMPOSIO_COMMENTS.
 *   Daily report: ON, 20:00 (bot time), sent to the owner's Zalo, one block per page; the owner changes the hour or cancels it (screen or chat).
 *
 * Kill switches (env on the cell + restart): COMPOSIO_AUTO_SEND=false · COMPOSIO_DEFAULT_MODE=manual · COMPOSIO_POLL=off · COMPOSIO_COMMENTS=off · COMPOSIO_REPORT=off.
 */
// [2026-10-15 08:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B21

export const COMPOSIO_PRODUCT_DEFAULTS = {
  /** what a newly selected page starts with */
  defaultMode: "auto" as "manual" | "assisted" | "auto",
  /** the cell may send without a review */
  autoSend: true,
  /** minutes the cell stays out after a person (or the old bot) replied in the Page inbox */
  humanYieldMin: 15,
  /** Fanpage comments: off | draft | send */
  comments: "off" as "off" | "draft" | "send",
  /** daily Fanpage report to the owner's Zalo: on, at this hour of the bot time zone; the owner changes or cancels it per tenant */
  reportHour: 20,
} as const;
