// @axis twin-agent-axis@1 surface zalo_personal
import type { AgentMode, OwnerAgentBlock, OwnerAgentStaff } from "../config/owner-agent-block.js";
import { isOwnerSender } from "./owner-sender.js";

/**
 * PHASE-0.87 BC-1 - role of a turn from server facts only (twin-agent-turn@1 §1, owner-agent-block@1 §2).
 *
 * `owner` ⇔ sender UID === account "UID chủ tài khoản" (same `isOwnerSender` as the cross-thread/owner-action gates)
 *          AND 1-1 (not a group, D-TAA-5) AND the bundle carries `owner_agent.principal` (enabled).
 * `staff` (wave 2 W2-8, twin-agent-turn@1.3, fixture `taa/turn.zalo.staff.json`) ⇔ not the owner AND 1-1 AND the sender
 *          UID matches an `owner_agent.staff[]` entry that has at least one mode. Same blocks as the owner, but THAT
 *          person's modes / user_hash / capture switches. Owner-only capabilities (cross-thread read, group admin, deep
 *          analysis) stay owner-only: their gates compare the owner UID and never look at this role.
 * Everything else is `customer` (blocks = base, modes = []). A message written by the number itself (`isSelf`) never
 * becomes a turn - the router already drops it; this function says so explicitly (`turn:false`).
 *
 * Only the adapter reads `evidence`; the model never sees it. No surface branching beyond this adapter (R-TAA-1).
 */

export type TurnRole = "owner" | "staff" | "customer";
export type RoleEvidence = "owner_uid_match" | "staff_uid_match" | "default_customer";
export type TurnBlock = "base" | "owner_agent";
export type TurnSurface = "zalo_personal" | "twinchat" | "gpt" | "channel";

/** Roles that get the Owner Agent block (mode-gated tools/packs, own notebook). Owner-only gates stay `role === "owner"`. */
export function isAgentRole(role: TurnRole | string | undefined): role is "owner" | "staff" {
  return role === "owner" || role === "staff";
}

export type TurnRoleResult =
  | { turn: false }
  | {
      turn: true;
      role: TurnRole;
      evidence: RoleEvidence;
      modes: AgentMode[];
      blocks: TurnBlock[];
      /** owner/staff: the principal of the turn (never logged) */
      userHash: string;
      /** S97-L1: WP caps of that principal as projected by the site; undefined ⇒ bundle older than owner-agent-block@1.5 */
      caps?: string[];
      /** capture switches of THAT principal (all false for a customer) */
      capture: { files: boolean; remember: boolean };
    };

export type TurnRoleInput = {
  account: { ownerUserId: string; ownerAgent?: OwnerAgentBlock | null };
  latest: { senderId: string; isGroup: boolean; isSelf: boolean };
};

export const CUSTOMER_ROLE = {
  turn: true,
  role: "customer",
  evidence: "default_customer",
  modes: [],
  blocks: ["base"],
  userHash: "",
  capture: { files: false, remember: false },
} as const satisfies TurnRoleResult;

/** W2-8: the staff entry of a sender (UID compared directly, like `isOwnerSender`); empty sender never matches */
export function findStaffPrincipal(block: OwnerAgentBlock | null | undefined, senderId: string | undefined | null): OwnerAgentStaff | null {
  const sid = (senderId ?? "").trim();
  if (!sid || !block?.enabled) return null;
  return (block.staff ?? []).find((s) => s.uid === sid) ?? null;
}

export function resolveTurnRole({ account, latest }: TurnRoleInput): TurnRoleResult {
  if (latest.isSelf) return { turn: false };
  const oa = account.ownerAgent;
  const principal = oa?.enabled ? oa.principal : null;
  if (!latest.isGroup && principal && isOwnerSender(account.ownerUserId, latest.senderId)) {
    return {
      turn: true,
      role: "owner",
      evidence: "owner_uid_match",
      modes: [...principal.modes],
      blocks: ["base", "owner_agent"],
      userHash: principal.userHash,
      ...(principal.caps ? { caps: [...principal.caps] } : {}),
      capture: { files: oa!.capture.files !== false, remember: oa!.capture.remember !== false },
    };
  }
  // The owner UID never resolves as staff, even if it was also listed as staff (owner wins first, above)
  if (!latest.isGroup && !isOwnerSender(account.ownerUserId, latest.senderId)) {
    const s = findStaffPrincipal(oa, latest.senderId);
    if (s && s.modes.length > 0) {
      return {
        turn: true,
        role: "staff",
        evidence: "staff_uid_match",
        modes: [...s.modes],
        blocks: ["base", "owner_agent"],
        userHash: s.userHash,
        ...(s.caps ? { caps: [...s.caps] } : {}),
        capture: { files: s.capture.files, remember: s.capture.remember },
      };
    }
  }
  return { ...CUSTOMER_ROLE, modes: [], blocks: ["base"], capture: { files: false, remember: false } };
}
