/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-12 12:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B2 — khối `policy` (brain-policy@1.0.0, INTERFACES I-1) trong profile Guru ⇒ chính sách của lượt. THUẦN.
import { z } from "zod";
import { CONSULT_DEFAULT_MIN_SCORE } from "../consult/consult-pick.js";

/**
 * Site (`BizCity_Guru_Context_Resolver`, cạnh khối `consult`) gửi `policy` ≤ 1 KB; cell cũ bỏ qua khoá lạ. Ở đây:
 *   - zod kiểm hình dạng, sai kiểu ở một khoá ⇒ khoá đó về mặc định (không từ chối cả profile);
 *   - kẹp: ask.threshold 40–90 (mặc định 60), max_rounds 0–2 (2), max_points 1–3 (3), match.threshold 40–90;
 *   - `packs` ≤ 24 mục, mỗi `need` ≤ 12 trường, trọng số phải cộng 100 (lệch ⇒ bỏ gói đó + cảnh báo, vì chấm sẽ throw);
 *   - JSON > 1 KB ⇒ cắt `packs` từ cuối tới khi vừa + cảnh báo (INTERFACES I-1), không bao giờ từ chối bundle;
 *   - `guru_tools_off` ≤ 40 id dạng [a-z0-9_]; ánh xạ sang khoá tool của cell do nơi gọi làm (config-bundle `bizcityToolKeyOf`).
 * Vắng `policy` ⇒ null: lượt chạy như trước (ngưỡng từ `consult`, không cổng hỏi theo gói).
 */

export const BRAIN_POLICY_CONTRACT_RE = /^brain-policy@1\.\d+\.\d+$/;
export const BRAIN_POLICY_MAX_BYTES = 1024;
export const BRAIN_POLICY_MAX_PACKS = 24;
export const BRAIN_POLICY_MAX_NEED_FIELDS = 12;
export const BRAIN_POLICY_MAX_ROUNDS = 2;
export const BRAIN_POLICY_MAX_POINTS = 3;

export type BrainPolicyPack = { need: Record<string, number> };

export type BrainPolicyTurn = {
  contract: string;
  version: string;
  ask: { threshold: number; maxRounds: number; maxPoints: number; explain: boolean };
  /** `match.threshold` khi site gửi — thay `consult.min_score` (một nguồn); null ⇒ giữ consult */
  matchThreshold: number | null;
  packs: Record<string, BrainPolicyPack>;
  /** id công cụ cell tắt ở cấp Guru (chưa ánh xạ khoá) */
  guruToolsOff: string[];
  /** [2026-10-26 11:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-L1 (role-scope@1.1) — lĩnh vực công cụ của vai Guru đang phục vụ (site gửi `guru_domains`); vắng/rỗng ⇒ không cắt */
  guruDomains?: string[];
  warnings: string[];
};

const numLike = z.union([z.number(), z.string().regex(/^-?\d+(\.\d+)?$/).transform(Number)]);

export const brainPolicySchema = z.object({
  contract: z.string().max(40).catch(""),
  version: z.string().max(40).regex(/^[A-Za-z0-9._-]*$/).catch(""),
  ask: z
    .object({
      threshold: numLike.optional().catch(undefined),
      max_rounds: numLike.optional().catch(undefined),
      max_points: numLike.optional().catch(undefined),
      explain: z.boolean().optional().catch(undefined),
    })
    .partial()
    .catch({}),
  match: z.object({ threshold: numLike.optional().catch(undefined) }).partial().catch({}),
  packs: z.record(z.string(), z.unknown()).catch({}),
  guru_tools_off: z.array(z.unknown()).catch([]),
  guru_domains: z.array(z.unknown()).catch([]),
});

const clamp = (v: number | undefined, lo: number, hi: number, dflt: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : dflt);

const PACK_KEY_RE = /^[a-z0-9][a-z0-9_.:-]{0,79}$/i;
const FIELD_RE = /^[a-z0-9_]{1,40}$/i;
const TOOL_ID_RE = /^[a-z0-9_]{1,64}$/;

/** Một `need` hợp lệ (≤ 12 trường số ≥ 0, cộng 100) hoặc null */
function cleanNeed(raw: unknown): Record<string, number> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Record<string, number> = {};
  let sum = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!FIELD_RE.test(k)) return null;
    const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
    if (!Number.isFinite(n) || n < 0) return null;
    out[k] = n;
    sum += n;
    if (Object.keys(out).length > BRAIN_POLICY_MAX_NEED_FIELDS) return null;
  }
  return Object.keys(out).length > 0 && Math.abs(sum - 100) <= 1e-6 ? out : null;
}

/** `profile.policy` ⇒ chính sách của lượt; null khi site không gửi (hoặc không phải brain-policy@1) */
export function bizcityBrainPolicyOf(raw: unknown): BrainPolicyTurn | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const p = brainPolicySchema.safeParse(raw);
  if (!p.success) return null;
  const v = p.data;
  if (v.contract && !BRAIN_POLICY_CONTRACT_RE.test(v.contract)) return null;
  const warnings: string[] = [];
  const packs: Record<string, BrainPolicyPack> = {};
  for (const [key, val] of Object.entries(v.packs)) {
    if (Object.keys(packs).length >= BRAIN_POLICY_MAX_PACKS) {
      warnings.push("policy_packs_over_24");
      break;
    }
    if (!PACK_KEY_RE.test(key)) continue;
    const needRaw = val && typeof val === "object" && !Array.isArray(val) ? (val as Record<string, unknown>).need : undefined;
    if (needRaw === undefined) continue; // gói không chấm (knowledge.notebook, when-only)
    const need = cleanNeed(needRaw);
    if (!need) {
      warnings.push(`policy_pack_need_invalid:${key.slice(0, 40)}`);
      continue;
    }
    packs[key] = { need };
  }
  const guruToolsOff = [...new Set(v.guru_tools_off.filter((x): x is string => typeof x === "string").map((x) => x.trim().toLowerCase()).filter((x) => TOOL_ID_RE.test(x)))].slice(0, 40);
  const guruDomains = [...new Set(v.guru_domains.filter((x): x is string => typeof x === "string").map((x) => x.trim().toLowerCase()).filter((x) => /^[a-z_]{2,20}$/.test(x)))].slice(0, 20);
  const out: BrainPolicyTurn = {
    contract: v.contract || "brain-policy@1.0.0",
    version: v.version,
    ask: {
      threshold: clamp(v.ask.threshold, 40, 90, CONSULT_DEFAULT_MIN_SCORE),
      maxRounds: clamp(v.ask.max_rounds, 0, BRAIN_POLICY_MAX_ROUNDS, BRAIN_POLICY_MAX_ROUNDS),
      maxPoints: clamp(v.ask.max_points, 1, BRAIN_POLICY_MAX_POINTS, BRAIN_POLICY_MAX_POINTS),
      explain: v.ask.explain !== false,
    },
    matchThreshold: typeof v.match.threshold === "number" && Number.isFinite(v.match.threshold) ? clamp(v.match.threshold, 40, 90, CONSULT_DEFAULT_MIN_SCORE) : null,
    packs,
    guruToolsOff,
    ...(guruDomains.length ? { guruDomains } : {}),
    warnings,
  };
  // ≤ 1 KB (đo trên bản đã làm sạch, cùng hình dạng site gửi): cắt packs từ cuối
  const keys = Object.keys(out.packs);
  while (keys.length > 0 && bizcityBrainPolicyBytes(out) > BRAIN_POLICY_MAX_BYTES) {
    delete out.packs[keys.pop()!];
    if (!out.warnings.includes("policy_over_1kb_packs_cut")) out.warnings.push("policy_over_1kb_packs_cut");
  }
  return out;
}

/** Kích thước JSON (byte) của policy theo hình dạng wire — để kiểm trần 1 KB */
export function bizcityBrainPolicyBytes(p: BrainPolicyTurn): number {
  const wire = {
    contract: p.contract,
    version: p.version,
    ask: { threshold: p.ask.threshold, max_rounds: p.ask.maxRounds, max_points: p.ask.maxPoints, explain: p.ask.explain },
    ...(p.matchThreshold !== null ? { match: { threshold: p.matchThreshold } } : {}),
    packs: Object.fromEntries(Object.entries(p.packs).map(([k, v]) => [k, { need: v.need }])),
    guru_tools_off: p.guruToolsOff,
    ...(p.guruDomains?.length ? { guru_domains: p.guruDomains } : {}),
  };
  return Buffer.byteLength(JSON.stringify(wire), "utf8");
}

const PACK_PREFIXES = ["action.", "knowledge."];

/** Khoá gói ⇒ tên tool MCP (`action.order.create` ⇒ `order.create`); bí danh tri thức có tên tool cố định */
const PACK_TOOL_ALIASES: Record<string, string> = { "knowledge.products": "commerce.search_products" };

/**
 * `need` của gói áp cho tool này (THUẦN): khớp khi khoá gói = tên tool MCP (`order.create`), = khoá LLM (`order_create`), = tên
 * sau khi bỏ tiền tố `action.`/`knowledge.`, hoặc qua bí danh. Không khớp ⇒ null (tool chạy như cũ).
 */
export function bizcityPolicyNeedFor(policy: Pick<BrainPolicyTurn, "packs"> | null | undefined, tool: { key: string; mcpName?: string }): { pack: string; need: Record<string, number> } | null {
  if (!policy) return null;
  for (const [pack, v] of Object.entries(policy.packs)) {
    const alias = PACK_TOOL_ALIASES[pack];
    const bare = PACK_PREFIXES.reduce((s, p) => (s.startsWith(p) ? s.slice(p.length) : s), pack);
    const names = new Set([pack, bare, alias ?? ""].filter(Boolean));
    if ((tool.mcpName && names.has(tool.mcpName)) || names.has(tool.key) || [...names].some((n) => n.replace(/\./g, "_") === tool.key)) return { pack, need: v.need };
  }
  return null;
}

/** Overview `/wp/brain/overview` (không in trọng số): version, ngưỡng hỏi, số gói */
export function bizcityPolicyOverview(p: BrainPolicyTurn | null): { version: string; ask_threshold: number; packs: number } | null {
  return p ? { version: p.version, ask_threshold: p.ask.threshold, packs: Object.keys(p.packs).length } : null;
}
