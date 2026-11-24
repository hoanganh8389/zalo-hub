// [2026-10-18 Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B2 — vì sao lượt CHỦ này có / không có công cụ dựng landing page. Ca 00:31: bot hứa "dựng trong 5–7 phút, sẽ gửi link" rồi không làm gì,
// log không nói gì (tool vắng khỏi schema thì model tự kể). Hàm thuần `diagnoseLanding` + một dòng log mỗi lượt chủ/nhân sự, chống lặp (cùng tenant+vai+lý do trong 60 giây = một dòng).
// Chỉ ĐỌC dữ kiện của lượt (mode, danh sách tool site, kết quả liệt kê); không đổi hành vi nào, không in nội dung hội thoại / khoá / UID.
import type { ToolAxisScope } from "../../turn-axis.js";

export const LANDING_MODE = "content";
export const LANDING_SITE_TOOLS = ["wp.landing.draft", "cf7.form.create"] as const;

export type LandingReason =
  | "ready"
  | "not_owner_or_staff_turn"
  | "tool_disabled"
  | "mode_content_not_granted"
  | "plan_blocks_content_mode"
  | "site_tools_not_listed"
  | "site_tools_denied"
  | "site_tools_failed"
  | "site_missing_wp.landing.draft"
  | "site_missing_cf7.form.create";

export type LandingDiagnosis = { offered: boolean; reason: LandingReason; hint: string };

const HINT: Record<LandingReason, string> = {
  ready: "",
  not_owner_or_staff_turn: "Lượt này không phải chủ / nhân sự (khách, nhóm hoặc lượt web không có quyền chủ).",
  tool_disabled: "Tool create_landing_page bị tắt ở Guru hoặc ở số Zalo.",
  mode_content_not_granted:
    "Site không chiếu mode `content` cho người này: (1) site chưa có bản 0.118 (class-agent-mode-access.php + lớp self_wp — mode chỉ `available` khi BizCity_SelfWP_Action_MCP_Service đã nạp), hoặc (2) người này chưa được cấp mode ở Phân quyền (quản trị site thì tự có).",
  plan_blocks_content_mode: "Gói của tenant loại mode `content` (snapshot owner_agent.content.allowed:false).",
  site_tools_not_listed: "Cell chưa lấy được danh sách công cụ của website cho lượt này (lượt theo lịch, thiếu khoá Hub / principal, hoặc chưa liệt kê).",
  site_tools_denied: "Site từ chối liệt kê công cụ (chính sách / quyền). Xem mã trong `code`.",
  site_tools_failed: "Lấy danh sách công cụ của website bị lỗi (Hub hoặc site không trả lời).",
  "site_missing_wp.landing.draft": "Site không có wp.landing.draft: bản site chưa đủ file 0.118 (class-selfwp-action-mcp-service.php + core/mcp/bootstrap.php).",
  "site_missing_cf7.form.create": "Site không có cf7.form.create: thiếu Contact Form 7 hoặc bản site chưa đủ file. Dựng trang KHÔNG form vẫn được.",
};

export type LandingFacts = {
  axis?: Pick<ToolAxisScope, "role" | "modes"> & Partial<Pick<ToolAxisScope, "siteTools" | "siteToolsListing">>;
  /** tool nằm trong tập TẮT của agent / số / Guru */
  disabled?: boolean;
  /** `ownerModeAllowedForTenant("content", tenant)` */
  tenantModeAllowed?: boolean;
};

/** The first thing that stops the tool, in the order the registry checks it; `ready` when nothing does. `wp.landing.draft` missing blocks; `cf7.form.create` missing only limits (no form). */
export function diagnoseLanding(f: LandingFacts): LandingDiagnosis & { code?: string } {
  const out = (reason: LandingReason, offered: boolean, code?: string) => ({ offered, reason, hint: HINT[reason], ...(code ? { code } : {}) });
  const ax = f.axis;
  if (!ax || (ax.role !== "owner" && ax.role !== "staff")) return out("not_owner_or_staff_turn", false);
  if (f.disabled) return out("tool_disabled", false);
  if (!ax.modes.includes(LANDING_MODE)) return out("mode_content_not_granted", false);
  if (f.tenantModeAllowed === false) return out("plan_blocks_content_mode", false);
  const listing = ax.siteToolsListing;
  if (listing?.state === "denied") return out("site_tools_denied", false, listing.code);
  if (listing?.state === "failed") return out("site_tools_failed", false, listing.code);
  if (!ax.siteTools && !listing) return out("site_tools_not_listed", false);
  const names = new Set((ax.siteTools ?? []).map((d) => d.name));
  if (!names.has("wp.landing.draft")) return out("site_missing_wp.landing.draft", false);
  if (!names.has("cf7.form.create")) return out("site_missing_cf7.form.create", true);
  return out("ready", true);
}

type Sink = { info: (o: Record<string, unknown>, m: string) => void; warn: (o: Record<string, unknown>, m: string) => void };
const SEEN = new Map<string, number>();
const WINDOW_MS = 60_000;

/** One line per owner/staff turn: "công cụ dựng trang: có/không, vì …". Same tenant + role + reason inside a minute is logged once. Returns true when a line was written. */
export function logLandingAvailability(log: Sink, f: LandingFacts, tenantId: number, now: number = Date.now()): boolean {
  const role = f.axis?.role;
  if (role !== "owner" && role !== "staff") return false; // customer / web turns have no business with this tool: no noise
  const d = diagnoseLanding(f);
  const key = `${tenantId}|${role}|${d.reason}`;
  const last = SEEN.get(key);
  if (last !== undefined && now - last < WINDOW_MS) return false;
  if (SEEN.size > 500) SEEN.clear();
  SEEN.set(key, now);
  const o = { tenantId, role, offered: d.offered, reason: d.reason, ...(d.code ? { code: d.code } : {}), modes: f.axis!.modes.length, siteTools: f.axis!.siteTools?.length ?? null, ...(d.hint ? { hint: d.hint } : {}) };
  const msg = `Công cụ dựng trang: ${d.offered ? "CÓ" : "KHÔNG"} (${d.reason})`;
  if (d.reason === "ready") log.info(o, msg);
  else log.warn(o, msg);
  return true;
}

/** tests only */
export function resetLandingLogForTest(): void {
  SEEN.clear();
}
