/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-16 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I4 — hợp đồng `user-workspace@1`: gói workspace của MỘT user (site dựng → Hub chuyển → cell giữ)
//
// Hợp đồng này nằm ở cell để Hub và site cùng đối chiếu bằng fixture (`contracts/fixtures/s116/user-workspace.v1.json`). W1 chỉ định nghĩa HÌNH DẠNG + LUẬT, chưa có đường chở gói
// (site dựng, Hub chuyển, cell lưu là W3 / S116-I5). Luật chính (doc 62):
//   - định danh người = `user_ref` (user_hash của site, 64 hex); KHÔNG có wp_user_id thô, SĐT, email, token, mật khẩu ở bất kỳ khoá nào (R-CID-11) ⇒ `assertNoPersonalKeys`
//   - executor KHÔNG nằm trong gói: cell TÍNH từ gói + registry (D116-38)
//   - mỗi connector có ≥ 1 kết nối thì có ĐÚNG MỘT kết nối mặc định (D116-34)
//   - hỏi lại theo mặc định khi có nhiều kết nối (Q116-21): `pickConnection` — hàm thuần, cell dùng khi dựng lượt
import { z } from "zod";
import { KNOWN_AGENT_MODES } from "../../config/owner-agent-block.js";
import { USER_REF_RE } from "./user-ref.js";
import { TEMPLATE_IDS } from "../../sheets/template-ids.js"; // [2026-10-17 03:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-W1 — one list of book templates

export const USER_WORKSPACE_CONTRACT = "user-workspace@1.0.0";

/** mode `content` (executor website, doc 60 §4) thêm vào các mode agent đã có */
// [2026-10-16 10:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B5: `content` đã nằm trong KNOWN_AGENT_MODES — không nối thêm lần hai
export const WORKSPACE_MODES = KNOWN_AGENT_MODES;

export const RISK_LEVELS = ["R0", "R1", "R2", "R3"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];
/** thứ tự bậc để so sánh: R0 < R1 < R2 < R3 */
export const riskRank = (l: RiskLevel): number => RISK_LEVELS.indexOf(l);

const visibility = z.enum(["private", "team", "site"]);
const slug = z.string().min(1).max(80).regex(/^[A-Za-z0-9_\-./]+$/);
const ref = z.string().min(1).max(120).regex(/^[A-Za-z0-9_\-.:/]+$/);

export const assistantSchema = z.object({
  kind: z.enum(["zalo_personal", "zalo_bot", "telegram", "web"]),
  account_id: ref,
  own: z.boolean(),
  level: z.enum(RISK_LEVELS),
  /** `planned` = connector chưa có adapter (Telegram): cell KHÔNG dùng, chỉ để màn hình hiện "Sắp có" */
  status: z.enum(["active", "paused", "planned"]).default("active"),
});

export const connectionSchema = z.object({
  connector: z.string().min(1).max(40).regex(/^[a-z][a-z0-9_]*$/),
  ref,
  own: z.boolean(),
  /** bậc trên tài khoản này; chủ (`own`) thường R3 */
  level: z.enum(RISK_LEVELS),
  default: z.boolean(),
  /** nhãn hiển thị ngắn do người đặt (vd "Gmail chính") - KHÔNG phải địa chỉ email */
  label: z.string().max(60).default(""),
  status: z.enum(["active", "paused"]).default("active"),
});

export const userWorkspaceSchema = z
  .object({
    contract: z.literal(USER_WORKSPACE_CONTRACT),
    /** Hub điền từ khoá; site không gửi */
    tenant_ref: z.string().max(40).optional(),
    user_ref: z.string().regex(USER_REF_RE),
    rev: z.number().int().min(0),
    profile: z.object({
      display: z.string().max(60),
      placeholder: z.boolean(),
      role: z.enum(["shop_owner", "manager", "staff", "member"]),
      contacts: z.object({
        zalo_uids: z.array(z.string().max(40)).max(20).default([]),
        telegram_ids: z.array(z.string().max(40)).max(20).default([]),
        email_hash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
      }),
      timezone: z.string().max(40),
      locale: z.string().max(10),
    }),
    plan: z.object({
      tier: z.string().max(24),
      max_risk: z.enum(RISK_LEVELS),
      // [2026-10-17 08:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K3 — PHP turns an empty `{}` into `[]` on the way through the Hub; an EMPTY array means no limits, a non-empty array is still refused
      limits: z.preprocess((v) => (Array.isArray(v) && v.length === 0 ? {} : v), z.record(z.string().max(40), z.number().int().min(0).max(1_000_000))),
    }),
    /** hàng của Phân quyền module (module-access@1) mà người này có */
    modules: z.array(z.string().max(60)).max(80),
    /** agent-mode-access@1 */
    modes: z.array(z.enum(WORKSPACE_MODES)).max(20),
    assistants: z.array(assistantSchema).max(50),
    connections: z.array(connectionSchema).max(100),
    workspace: z.object({
      notebooks: z.array(z.object({ id: ref, scope: z.enum(["personal", "number", "guru_kb", "business_kb"]) })).max(200),
      skills: z.array(z.object({ slug, visibility })).max(500),
      workflows: z.array(z.object({ slug, visibility })).max(500),
      settings: z.object({
        report_hour: z.number().int().min(0).max(23),
        report_on: z.boolean(),
        quiet_hours: z.string().max(11).default(""),
        default_guru: z.number().int().min(0).default(0),
      }),
    }),
    /** năng lực / executor người dùng tự tắt ⇒ cell bớt */
    off: z.array(z.string().max(80)).max(200).default([]),
    // [2026-10-16 10:44 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S1 — bảng tính mà NGƯỜI NÀY đã liên kết (sổ thu chi): cell chỉ ghi / đọc vào đây, không tự đoán bảng tính. Tuỳ chọn, thêm vào (bản 1.0.0 không có vẫn hợp lệ)
    bindings: z
      .object({
        sheets: z
          .array(
            z.object({
              template: z.enum(TEMPLATE_IDS),
              spreadsheet_id: z.string().regex(/^[A-Za-z0-9_-]{20,80}$/),
              tab: z.string().trim().min(1).max(60).regex(/^[^\[\]*?:\\/!']+$/),
              bound_at: z.string().max(32).default(""),
            }),
          )
          .max(10)
          .default([]),
      })
      .optional(),
  })
  .strict()
  .superRefine((w, ctx) => {
    const seen = new Set<string>();
    for (const c of w.connections) {
      const k = `${c.connector}|${c.ref}`;
      if (seen.has(k)) ctx.addIssue({ code: "custom", message: `kết nối trùng: ${k}`, path: ["connections"] });
      seen.add(k);
    }
    const byConnector = new Map<string, number[]>();
    w.connections.forEach((c, i) => byConnector.set(c.connector, [...(byConnector.get(c.connector) ?? []), i]));
    for (const [connector, idx] of byConnector) {
      const defaults = idx.filter((i) => w.connections[i].default).length;
      if (defaults !== 1) ctx.addIssue({ code: "custom", message: `connector ${connector}: cần đúng 1 kết nối mặc định, có ${defaults}`, path: ["connections"] });
    }
    const accounts = new Set<string>();
    for (const a of w.assistants) {
      const k = `${a.kind}|${a.account_id}`;
      if (accounts.has(k)) ctx.addIssue({ code: "custom", message: `trợ lý trùng: ${k}`, path: ["assistants"] });
      accounts.add(k);
    }
    const top = riskRank(w.plan.max_risk);
    for (const x of [...w.assistants, ...w.connections]) {
      if (riskRank(x.level) > top) ctx.addIssue({ code: "custom", message: `bậc ${x.level} vượt trần gói ${w.plan.max_risk}`, path: ["plan", "max_risk"] });
    }
  });

export type UserWorkspace = z.infer<typeof userWorkspaceSchema>;
export type WorkspaceConnection = z.infer<typeof connectionSchema>;

/** Khoá KHÔNG bao giờ được có trong gói (R-CID-11): định danh thô, liên lạc thô, bí mật */
const PERSONAL_KEY_RE = /^(wp_user_id|user_id|phone|sdt|mobile|email|password|passwd|secret|token|access_token|refresh_token|api_key|apikey|cookie|session)$/i;

/** Quét sâu mọi khoá của đối tượng JSON; trả đường dẫn khoá vi phạm đầu tiên hoặc "" */
export function findPersonalKey(v: unknown, path = ""): string {
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) {
      const r = findPersonalKey(v[i], `${path}[${i}]`);
      if (r) return r;
    }
    return "";
  }
  if (v && typeof v === "object") {
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (PERSONAL_KEY_RE.test(k)) return path ? `${path}.${k}` : k;
      const r = findPersonalKey(val, path ? `${path}.${k}` : k);
      if (r) return r;
    }
  }
  return "";
}

export type ParsedWorkspace = { ok: true; value: UserWorkspace } | { ok: false; code: "personal_key" | "invalid"; message: string };

/** Nhận gói từ Hub: khoá cấm trước, rồi hình dạng + luật. Không ném. */
export function parseUserWorkspace(raw: unknown): ParsedWorkspace {
  const bad = findPersonalKey(raw);
  if (bad) return { ok: false, code: "personal_key", message: `gói chứa khoá không được phép: ${bad}` };
  const r = userWorkspaceSchema.safeParse(raw);
  if (!r.success) return { ok: false, code: "invalid", message: r.error.issues.map((i) => `${i.path.join(".") || "(gốc)"}: ${i.message}`).join("; ").slice(0, 400) };
  return { ok: true, value: r.data };
}

/**
 * Chọn kết nối cho một lượt (Q116-21, D116-34) - HÀM THUẦN.
 *   không có kết nối          ⇒ none
 *   user nói rõ (hint)        ⇒ use (khớp ref hoặc nhãn, không phân biệt hoa thường); không khớp ⇒ ask với đủ lựa chọn
 *   đúng một kết nối          ⇒ use
 *   nhiều kết nối, có người   ⇒ ask { default, options }  (bot ĐỀ XUẤT mặc định, chờ đồng ý / chọn; không đồng ý ⇒ không chạy)
 *   nhiều kết nối, việc nền   ⇒ use mặc định, `noted` = true (kết quả ghi rõ đã dùng kết nối nào)
 * Chỉ xét kết nối `active` và không nằm trong `off`.
 */
export type ConnectionPick =
  | { kind: "none" }
  | { kind: "use"; connection: WorkspaceConnection; noted: boolean }
  | { kind: "ask"; default: WorkspaceConnection; options: WorkspaceConnection[] };

export function pickConnection(ws: Pick<UserWorkspace, "connections">, connector: string, o: { interactive: boolean; hint?: string }): ConnectionPick {
  const list = ws.connections.filter((c) => c.connector === connector && c.status === "active");
  if (list.length === 0) return { kind: "none" };
  const def = list.find((c) => c.default) ?? list[0];
  if (list.length === 1) return { kind: "use", connection: list[0], noted: false };
  const hint = (o.hint ?? "").trim().toLowerCase();
  if (hint) {
    const hit = list.find((c) => c.ref.toLowerCase() === hint || (c.label !== "" && c.label.toLowerCase() === hint));
    if (hit) return { kind: "use", connection: hit, noted: false };
  }
  if (!o.interactive) return { kind: "use", connection: def, noted: true };
  return { kind: "ask", default: def, options: [def, ...list.filter((c) => c !== def)] };
}
