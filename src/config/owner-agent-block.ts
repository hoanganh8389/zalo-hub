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
// PHASE-0.90 Q90-9: `channel` (admin default; staff must be granted) - gates the Facebook/Messenger channel tools (post, reply) of the site MCP registry
/** Agent modes the cell knows in wave 1+ (agent-mode-access@1 §2). An unknown mode is ignored, never an error. */
// [2026-10-16 10:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B5: mode `content` (dựng trang web: create_landing_page); site thêm cùng tên ở agent-mode-access
export const KNOWN_AGENT_MODES = ["notebook", "astro_self", "sales", "orders", "customers", "stock", "deep_analysis", "booking", "automation", "channel", "content", "site_admin"] as const; // [2026-10-17 07:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 W4: + site_admin (look of the website)
export type AgentMode = (typeof KNOWN_AGENT_MODES)[number];

/** D-W2-7: at most this many staff principals per number */
export const MAX_STAFF_PRINCIPALS = 20;

/**
 * PHASE-0.90 S90-Z3 (owner-agent-block@1.4.0, R-CONTACT-ID): the site projects WHO the principal is as a person -
 * `person_id` (= Identity Hub `identity_uuid`) + the channel rows that person owns (`bindings`, e.g. their WP user on
 * this site). Optional: a 1.3 bundle without them keeps working, nothing gets linked.
 */
const bindingSchema = z.object({
  platform: z.string().max(24),
  channel_ref: z.union([z.string(), z.number()]).transform((v) => String(v).trim()),
  platform_uid: z.union([z.string(), z.number()]).transform((v) => String(v).trim()),
});
const personFields = {
  person_id: z.string().max(40).nullable().optional(),
  bindings: z.array(z.unknown()).max(10).nullable().optional(),
};

const captureSchema = z.object({ files: z.boolean().optional(), remember: z.boolean().optional() }).partial();

/** One `staff[]` entry - parsed entry by entry so a single bad one never rejects the bundle */
const staffEntrySchema = z.object({
  uid: z.union([z.string(), z.number()]).transform((v) => String(v).trim()),
  user_hash: z.string().max(200),
  modes: z.array(z.string().max(40)).max(40).default([]),
  // [2026-10-11 01:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.97 S97-L1 (R-NB-3/5) — cap WP đã chiếu của người này (owner-agent-block@1.5); vắng = bundle cũ
  caps: z.array(z.string().max(40)).max(40).optional(),
  capture: captureSchema.nullable().optional(),
  uid_verified_at: z.string().max(40).nullable().optional(),
  ...personFields,
});

export const ownerAgentBundleSchema = z.object({
  enabled: z.boolean().default(false),
  principal: z
    .object({
      // Không từ chối cả bundle vì một ô lẻ: hash sai dạng ⇒ principal bỏ qua (ignored), số chỉ có lượt khách
      user_hash: z.string().max(200),
      modes: z.array(z.string().max(40)).max(40).default([]),
      caps: z.array(z.string().max(40)).max(40).optional(), // [2026-10-11 01:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.97 S97-L1 (R-NB-3/5) — 1.5
      uid_verified_at: z.string().max(40).nullable().optional(),
      ...personFields,
    })
    .nullable()
    .optional(),
  capture: captureSchema.optional(),
  owner_knowledge_ref: z.string().max(200).optional(),
  // W2-8: từng dòng kiểm riêng ở `ownerAgentFromBundle` (dòng hỏng ⇒ bỏ dòng đó). Trần cứng 500 chỉ để chặn bundle rác.
  staff: z.array(z.unknown()).max(500).nullable().optional(),
  // [2026-10-19 09:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W1 — owner-agent-block@1.6: cài đặt thư ký theo nhóm (một chỗ ở site); từng dòng kiểm riêng
  groups: z.array(z.unknown()).max(1000).nullable().optional(),
  // [2026-10-25 Johnny Chu - Chu Hoàng Anh] PHASE-0.136 D136-26 — owner-agent-block@1.7: Guru của lượt chủ / nhân sự 1-1 (Quản gia); vắng ⇒ như cũ (Guru của số)
  guru_ref: z.string().max(40).optional(),
});

export type OwnerAgentBundle = z.infer<typeof ownerAgentBundleSchema>;

/** A staff principal of a number (W2-8). `uid` is raw - only compared, never logged, never shown. */
export type OwnerAgentStaff = {
  uid: string;
  userHash: string;
  modes: AgentMode[];
  /** S97-L1: WP caps the site projected (undefined = bundle older than 1.5 ⇒ no filtering at the cell) */
  caps?: string[];
  capture: { files: boolean; remember: boolean };
  uidVerifiedAt: string | null;
  /** PHASE-0.90: person id projected by the site (Identity Hub uuid) + that person's other channel rows */
  personId?: string | null;
  bindings?: ContactBinding[];
};

export type ContactBinding = { platform: string; channelRef: string; platformUid: string };

/** PHASE-0.124: cài đặt thư ký của MỘT nhóm (site BizCity_CRM_Group_Secretary). UID chỉ để so, không log, không hiện. */
export type OwnerAgentGroup = {
  gid: string;
  follow: boolean;
  assignees: { uid: string; label: string }[];
  briefEvery: number;
  /** [2026-10-19 11:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 B10 (Q124-13) — mẫu câu báo chủ sửa (vắng ⇒ mẫu mặc định của cell) */
  notice?: string;
  /** B10 cột "Tự lưu tệp" (vắng ⇒ bật) — site tự lưu; cell chỉ hiển thị trạng thái */
  saveFiles?: boolean;
};

/** PHASE-0.124: trần như site (≤ 200 nhóm / số, ≤ 10 người được giao / nhóm) */
export const MAX_SECRETARY_GROUPS = 200;
export const MAX_GROUP_ASSIGNEES = 10;

/** What the cell keeps on the account (`accounts.owner_agent_json`) */
export type OwnerAgentBlock = {
  enabled: boolean;
  principal: { userHash: string; modes: AgentMode[]; caps?: string[]; uidVerifiedAt: string | null; personId?: string | null; bindings?: ContactBinding[] } | null;
  capture: { files: boolean; remember: boolean };
  ownerKnowledgeRef: string;
  /** W2-8: staff principals (absent in rows written before wave 2 ⇒ read as []) */
  staff?: OwnerAgentStaff[];
  /** PHASE-0.124: nhóm có cài đặt thư ký (vắng ⇒ không nhóm nào) */
  groups?: OwnerAgentGroup[];
  /** PHASE-0.136 D136-26: `guru:<id>` của Quản gia (vắng ⇒ chủ / nhân sự dùng Guru của số như cũ) */
  guruRef?: string;
};

/** PHASE-0.136: chỉ `guru:<id>` (id > 0) — `guru:0` là Guru mặc định của số (Đối ngoại), không phải Quản gia */
export const OWNER_GURU_REF_RE = /^guru:[1-9]\d{0,17}$/;
const guruRefField = (raw: unknown): { guruRef: string } | Record<string, never> => (typeof raw === "string" && OWNER_GURU_REF_RE.test(raw) ? { guruRef: raw } : {});

const HASH_RE = /^[a-f0-9]{16,128}$/i;
const PERSON_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PLATFORM_RE = /^[a-z_]{2,24}$/;

/** A bad person id / binding is dropped on its own (never the principal): no proof ⇒ nothing gets linked */
function personOf(raw: { person_id?: string | null; bindings?: unknown[] | null }): { personId: string | null; bindings: ContactBinding[] } {
  const personId = raw.person_id && PERSON_RE.test(raw.person_id) ? raw.person_id.toLowerCase() : null;
  const bindings: ContactBinding[] = [];
  for (const b of raw.bindings ?? []) {
    const p = bindingSchema.safeParse(b);
    if (!p.success || !PLATFORM_RE.test(p.data.platform) || !p.data.channel_ref || !p.data.platform_uid) continue;
    bindings.push({ platform: p.data.platform, channelRef: p.data.channel_ref, platformUid: p.data.platform_uid });
  }
  return personId ? { personId, bindings } : { personId: null, bindings: [] };
}
const UID_RE = /^\S{1,64}$/;
const CAP_RE = /^[a-z0-9_]{1,40}$/;

/** S97-L1: only well-formed cap names, unique, order kept; undefined when the bundle did not send the key */
function capsOf(raw: readonly string[] | undefined): string[] | undefined {
  if (raw === undefined) return undefined;
  const out: string[] = [];
  for (const c of raw) if (CAP_RE.test(c) && !out.includes(c)) out.push(c);
  return out;
}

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
    ? { userHash: b.principal.user_hash.toLowerCase(), modes, ...(b.principal.caps !== undefined ? { caps: capsOf(b.principal.caps) } : {}), uidVerifiedAt: b.principal.uid_verified_at ?? null, ...personOf(b.principal) }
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
      ...groupsField(b.groups),
      ...guruRefField(b.guru_ref),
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
      ...(p.data.caps !== undefined ? { caps: capsOf(p.data.caps) } : {}),
      // Như chủ (D-W2-9): mặc định bật, false tường minh thắng
      capture: { files: p.data.capture?.files ?? true, remember: p.data.capture?.remember ?? true },
      uidVerifiedAt: p.data.uid_verified_at ?? null,
      ...personOf(p.data),
    });
  });
  return { staff, ignoredStaff, warnings };
}

const GID_RE = /^[0-9]{3,30}$/;

/**
 * [2026-10-19 09:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W1 — `groups[]` (bundle hoặc dòng đã lưu, cùng một hình dạng chuẩn hoá):
 * dòng hỏng bị bỏ riêng; trùng gid ⇒ dòng sau bỏ; vắng / rỗng ⇒ không có khoá (block cũ giữ nguyên hình dạng).
 */
export function groupsField(raw: unknown): { groups: OwnerAgentGroup[] } | Record<string, never> {
  if (!Array.isArray(raw)) return {};
  const out: OwnerAgentGroup[] = [];
  for (const g of raw.slice(0, MAX_SECRETARY_GROUPS) as Record<string, unknown>[]) {
    const gid = g && (typeof g.gid === "string" || typeof g.gid === "number") ? String(g.gid).trim() : "";
    if (!GID_RE.test(gid) || out.some((x) => x.gid === gid)) continue;
    const assignees: { uid: string; label: string }[] = [];
    for (const a of (Array.isArray(g.assignees) ? g.assignees : []) as Record<string, unknown>[]) {
      const uid = a && (typeof a.uid === "string" || typeof a.uid === "number") ? String(a.uid).trim() : "";
      if (!GID_RE.test(uid) || assignees.some((x) => x.uid === uid)) continue;
      assignees.push({ uid, label: typeof a.label === "string" ? a.label.slice(0, 60) : "" });
      if (assignees.length >= MAX_GROUP_ASSIGNEES) break;
    }
    const every = Number(g.brief_every ?? g.briefEvery ?? 30);
    const notice = typeof g.notice === "string" ? g.notice.slice(0, 600) : "";
    const saveFiles = g.save_files ?? g.saveFiles;
    out.push({
      gid,
      follow: g.follow === true,
      assignees,
      briefEvery: Number.isInteger(every) && every >= 10 && every <= 100 ? every : 30,
      ...(notice ? { notice } : {}),
      ...(saveFiles === false ? { saveFiles: false } : {}),
    });
  }
  return out.length ? { groups: out } : {};
}

/** PHASE-0.90: stored person fields (already validated when the bundle was applied) */
function storedPerson(v: { personId?: unknown; bindings?: unknown }): { personId: string | null; bindings: ContactBinding[] } {
  const personId = typeof v.personId === "string" && PERSON_RE.test(v.personId) ? v.personId : null;
  const bindings = personId && Array.isArray(v.bindings)
    ? (v.bindings as Partial<ContactBinding>[]).filter((b): b is ContactBinding => !!b && typeof b.platform === "string" && typeof b.channelRef === "string" && typeof b.platformUid === "string")
    : [];
  return { personId, bindings };
}

/** S97-L1: stored caps (already validated when applied); absent ⇒ undefined (older row ⇒ no cap filtering) */
function storedCaps(v: { caps?: unknown }): { caps: string[] } | Record<string, never> {
  return Array.isArray(v.caps) ? { caps: v.caps.filter((c): c is string => typeof c === "string" && CAP_RE.test(c)) } : {};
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
      ...storedCaps(s),
      capture: { files: s.capture?.files !== false, remember: s.capture?.remember !== false },
      uidVerifiedAt: typeof s.uidVerifiedAt === "string" ? s.uidVerifiedAt : null,
      ...storedPerson(s),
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
              ...storedCaps(p),
              uidVerifiedAt: typeof p.uidVerifiedAt === "string" ? p.uidVerifiedAt : null,
              ...storedPerson(p),
            }
          : null,
      capture: { files: v.capture?.files !== false, remember: v.capture?.remember !== false },
      ownerKnowledgeRef: typeof v.ownerKnowledgeRef === "string" ? v.ownerKnowledgeRef : "",
      staff: parseStoredStaff(v.staff),
      ...groupsField(v.groups),
      ...guruRefField(v.guruRef),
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
