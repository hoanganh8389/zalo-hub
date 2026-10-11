// @axis twin-agent-axis@1 block owner_agent
import { z } from "zod";

/**
 * PHASE-0.87 BC-2 - bundle block `accounts[].owner_agent` (owner-agent-block@1.2.0 §4, fixture
 * `contracts/fixtures/taa/bundle.owner_agent.json`). Optional: an older bundle without it keeps the number
 * customer-only. The cell never computes permissions - `modes` is what the site projected (agent-mode-access@1 §6).
 *
 * Wave 2 W2-8 (owner-agent-block@1.3.0, fixture `taa/bundle.owner_agent.staff.json`, doc 50 §5.1): optional `staff[]`
 * (≤ 20) - the staff members of the site allowed to use the Agent through THIS number, each with their own Zalo UID,
 * user_hash, modes and capture switches. A bad entry is ignored (never the whole bundle); > 20 ⇒ the first 20 are kept
 * and a warning is returned. A staff member with `modes: []` is kept (counted) but resolves as a customer.
 *
 * `user_hash` is a pseudonymous id of a WordPress user; it is stored but never logged (like the raw UID).
 */

// PHASE-0.88 Q88-3: `booking`, `automation` (agent-mode-access@1, admin default; staff must be granted) - gate site MCP tools only
/** Agent modes the cell knows in wave 1+ (agent-mode-access@1 §2). An unknown mode is ignored, never an error. */
export const KNOWN_AGENT_MODES = ["notebook", "astro_self", "sales", "orders", "customers", "stock", "deep_analysis", "booking", "automation"] as const;
export type AgentMode = (typeof KNOWN_AGENT_MODES)[number];

/** D-W2-7: at most this many staff principals per number */
export const MAX_STAFF_PRINCIPALS = 20;

const captureSchema = z.object({ files: z.boolean().optional(), remember: z.boolean().optional() }).partial();

/** One `staff[]` entry - parsed entry by entry so a single bad one never rejects the bundle */
const staffEntrySchema = z.object({
  uid: z.union([z.string(), z.number()]).transform((v) => String(v).trim()),
  user_hash: z.string().max(200),
  modes: z.array(z.string().max(40)).max(40).default([]),
  capture: captureSchema.nullable().optional(),
  uid_verified_at: z.string().max(40).nullable().optional(),
});

export const ownerAgentBundleSchema = z.object({
  enabled: z.boolean().default(false),
  principal: z
    .object({
      // Không từ chối cả bundle vì một ô lẻ: hash sai dạng ⇒ principal bỏ qua (ignored), số chỉ có lượt khách
      user_hash: z.string().max(200),
      modes: z.array(z.string().max(40)).max(40).default([]),
      uid_verified_at: z.string().max(40).nullable().optional(),
    })
    .nullable()
    .optional(),
  capture: captureSchema.optional(),
  owner_knowledge_ref: z.string().max(200).optional(),
  // W2-8: từng dòng kiểm riêng ở `ownerAgentFromBundle` (dòng hỏng ⇒ bỏ dòng đó). Trần cứng 500 chỉ để chặn bundle rác.
  staff: z.array(z.unknown()).max(500).nullable().optional(),
});

export type OwnerAgentBundle = z.infer<typeof ownerAgentBundleSchema>;

/** A staff principal of a number (W2-8). `uid` is raw - only compared, never logged, never shown. */
export type OwnerAgentStaff = {
  uid: string;
  userHash: string;
  modes: AgentMode[];
  capture: { files: boolean; remember: boolean };
  uidVerifiedAt: string | null;
};

/** What the cell keeps on the account (`accounts.owner_agent_json`) */
export type OwnerAgentBlock = {
  enabled: boolean;
  principal: { userHash: string; modes: AgentMode[]; uidVerifiedAt: string | null } | null;
  capture: { files: boolean; remember: boolean };
  ownerKnowledgeRef: string;
  /** W2-8: staff principals (absent in rows written before wave 2 ⇒ read as []) */
  staff?: OwnerAgentStaff[];
};

const HASH_RE = /^[a-f0-9]{16,128}$/i;
const UID_RE = /^\S{1,64}$/;

function knownModes(raw: readonly string[], ignored: string[], prefix: string): AgentMode[] {
  const modes: AgentMode[] = [];
  for (const m of raw) {
    if ((KNOWN_AGENT_MODES as readonly string[]).includes(m)) {
      if (!modes.includes(m as AgentMode)) modes.push(m as AgentMode);
    } else ignored.push(`${prefix}${m}`);
  }
  return modes;
}

/**
 * `ignoredModes` keeps its wave-1 meaning (owner modes + "principal.user_hash"). `ignoredStaff` lists paths relative to
 * the block (`staff.<i>` for a dropped entry, `staff.<i>.modes.<m>` for an unknown mode) - index only, never UID/hash.
 */
export function ownerAgentFromBundle(b: OwnerAgentBundle): {
  block: OwnerAgentBlock;
  ignoredModes: string[];
  ignoredStaff: string[];
  warnings: string[];
} {
  const ignoredModes: string[] = [];
  const modes = knownModes(b.principal?.modes ?? [], ignoredModes, "");
  const hashOk = Boolean(b.principal && HASH_RE.test(b.principal.user_hash));
  if (b.principal && !hashOk) ignoredModes.push("principal.user_hash");
  const principal = b.principal && hashOk
    ? { userHash: b.principal.user_hash.toLowerCase(), modes, uidVerifiedAt: b.principal.uid_verified_at ?? null }
    : null;

  const { staff, ignoredStaff, warnings } = staffFromBundle(b.staff ?? [], principal?.userHash ?? "");
  return {
    block: {
      // Owner OR at least one staff member with a mode keeps the block on; `enabled:false` from the site wins
      enabled: b.enabled && (principal !== null || staff.some((s) => s.modes.length > 0)),
      principal,
      // Default ON when a principal exists (contract: owner files auto-saved, "ghi nhớ" tool on); explicit false wins
      capture: { files: b.capture?.files ?? true, remember: b.capture?.remember ?? true },
      ownerKnowledgeRef: b.owner_knowledge_ref ?? "",
      staff,
    },
    ignoredModes,
    ignoredStaff,
    warnings,
  };
}

function staffFromBundle(raw: readonly unknown[], ownerHash: string): { staff: OwnerAgentStaff[]; ignoredStaff: string[]; warnings: string[] } {
  const staff: OwnerAgentStaff[] = [];
  const ignoredStaff: string[] = [];
  const warnings: string[] = [];
  if (raw.length > MAX_STAFF_PRINCIPALS) {
    warnings.push(`owner_agent.staff: ${raw.length} người > ${MAX_STAFF_PRINCIPALS} - chỉ giữ ${MAX_STAFF_PRINCIPALS} người đầu`);
  }
  raw.slice(0, MAX_STAFF_PRINCIPALS).forEach((entry, i) => {
    const p = staffEntrySchema.safeParse(entry);
    if (!p.success || !UID_RE.test(p.data.uid) || !HASH_RE.test(p.data.user_hash)) {
      ignoredStaff.push(`staff.${i}`);
      return;
    }
    const userHash = p.data.user_hash.toLowerCase();
    // Trùng UID / trùng người / trùng chủ ⇒ dòng sau bỏ (chủ luôn thắng ở resolveTurnRole)
    if (userHash === ownerHash || staff.some((s) => s.uid === p.data.uid || s.userHash === userHash)) {
      ignoredStaff.push(`staff.${i}`);
      return;
    }
    staff.push({
      uid: p.data.uid,
      userHash,
      modes: knownModes(p.data.modes, ignoredStaff, `staff.${i}.modes.`),
      // Như chủ (D-W2-9): mặc định bật, false tường minh thắng
      capture: { files: p.data.capture?.files ?? true, remember: p.data.capture?.remember ?? true },
      uidVerifiedAt: p.data.uid_verified_at ?? null,
    });
  });
  return { staff, ignoredStaff, warnings };
}

function parseStoredStaff(v: unknown): OwnerAgentStaff[] {
  if (!Array.isArray(v)) return [];
  const out: OwnerAgentStaff[] = [];
  for (const s of v.slice(0, MAX_STAFF_PRINCIPALS) as Partial<OwnerAgentStaff>[]) {
    if (!s || typeof s.uid !== "string" || !s.uid || typeof s.userHash !== "string" || !s.userHash) continue;
    out.push({
      uid: s.uid,
      userHash: s.userHash,
      modes: Array.isArray(s.modes) ? s.modes.filter((m): m is AgentMode => (KNOWN_AGENT_MODES as readonly string[]).includes(m)) : [],
      capture: { files: s.capture?.files !== false, remember: s.capture?.remember !== false },
      uidVerifiedAt: typeof s.uidVerifiedAt === "string" ? s.uidVerifiedAt : null,
    });
  }
  return out;
}

export function parseOwnerAgentJson(raw: string | null | undefined): OwnerAgentBlock | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<OwnerAgentBlock>;
    if (!v || typeof v !== "object") return null;
    const p = v.principal;
    return {
      enabled: v.enabled === true,
      principal:
        p && typeof p.userHash === "string" && p.userHash
          ? {
              userHash: p.userHash,
              modes: Array.isArray(p.modes) ? p.modes.filter((m): m is AgentMode => (KNOWN_AGENT_MODES as readonly string[]).includes(m)) : [],
              uidVerifiedAt: typeof p.uidVerifiedAt === "string" ? p.uidVerifiedAt : null,
            }
          : null,
      capture: { files: v.capture?.files !== false, remember: v.capture?.remember !== false },
      ownerKnowledgeRef: typeof v.ownerKnowledgeRef === "string" ? v.ownerKnowledgeRef : "",
      staff: parseStoredStaff(v.staff),
    };
  } catch {
    return null;
  }
}

/** W2-8 overview counts (no UID / hash): staff total and staff with at least one mode */
export function staffCounts(block: OwnerAgentBlock | null | undefined): { total: number; withModes: number } {
  const s = block?.staff ?? [];
  return { total: s.length, withModes: s.filter((x) => x.modes.length > 0).length };
}
