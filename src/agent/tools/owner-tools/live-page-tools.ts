// @axis twin-agent-axis@1 tool update_live_page
// @axis twin-agent-axis@1 tool restore_landing_page
/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-17 04:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B2 — new file: the cell's only doors to `wp.page.update_live` and `wp.page.restore` (R2, mode `content`, two steps).
import { tool } from "ai";
import { z } from "zod";
import { callSiteTool, mcpEligible } from "../../../brain-core/mcp/site-tools.js";
import type { TurnAxis } from "../../turn-axis.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";
import { writeCall } from "./create-landing-page-tool.js";

/**
 * PHASE-0.118 - change a page that is ALREADY PUBLIC (update_live_page), or put a page back to an older version (restore_landing_page).
 * Same two-step shape as `publish_landing_page` / `place_order`:
 *   1) call WITHOUT confirm  → the site answers a preview (section diff) + a confirm_token bound to the arguments; NOTHING is written;
 *      the owner is asked "đổi nhé?"
 *   2) call with confirm=true → replays EXACTLY the arguments and token of step 1 (the model cannot change them between the preview and the "yes")
 * The token lives only here, per conversation + tool, 10 minutes, one attempt. The cell writes nothing by itself: the site tools run as the WordPress user of
 * the person, re-check publish_pages / edit_post, keep the previous version as a snapshot and never change the publish status.
 */
export const LIVE_PAGE_GATE = { mode: "content", group: "action" } as const;
export const PAGE_UPDATE_LIVE_TOOL = "wp.page.update_live";
export const PAGE_RESTORE_TOOL = "wp.page.restore";
export const THEME_UPDATE_TOOL = "wp.theme.update";
export const FORM_RECIPIENT_TOOL = "cf7.form.set_recipient";
export const MENU_UPDATE_TOOL = "wp.menu.update";
export const USER_CREATE_TOOL = "wp.user.create";
export const USER_ROLE_TOOL = "wp.user.set_role";
/** the only roles the assistant may hand out (mirror of BizCity_SelfWP_User_Service::ALLOWED_ROLES on the site; the site re-checks) */
export const ACCOUNT_ROLES = ["subscriber", "customer", "contributor", "author", "editor"] as const;
export const ACCOUNT_GATE = { mode: "site_admin", group: "action" } as const;
export const THEME_GATE = { mode: "site_admin", group: "action" } as const;
const PENDING_TTL_MS = 10 * 60_000;
const PENDING_MAX = 200;
const PREVIEW_LINES = 8;

type Kind = "update" | "restore" | "theme" | "recipient" | "user_create" | "user_role" | "menu";
type Pending = { kind: Kind; site: string; args: Record<string, unknown>; token: string; expiresAt: number };
const pending = new Map<string, Pending>();
const slot = (kind: Kind, key: string): string => `${kind}|${key}`;

/** tests only */
export function resetPendingLivePageForTest(): void {
  pending.clear();
}
export const pendingLivePageOf = (kind: Kind, key: string): Pending | undefined => pending.get(slot(kind, key));

const opSchema = z.object({
  op: z.enum(["set_title", "update", "add", "remove"]),
  index: z.number().int().min(0).max(50).optional(),
  after: z.number().int().min(-1).max(50).optional(),
  value: z.string().max(120).optional(),
  fields: z.record(z.string(), z.unknown()).optional(),
  section: z.record(z.string(), z.unknown()).optional(),
});

export const updateLivePageSchema = z.object({
  page_id: z.number().int().min(1).max(2_000_000_000).optional().describe("Mã trang đang công khai cần sửa. Chỉ cần ở BƯỚC 1"),
  base_spec_hash: z.string().min(8).max(64).optional().describe("spec_hash lấy từ wp.page.read NGAY trước đó (để không ghi đè thay đổi mới hơn). Chỉ cần ở BƯỚC 1"),
  ops: z.array(opSchema).min(1).max(10).optional().describe("Danh sách thao tác như wp.page.edit (set_title / update / add / remove theo phần). Chỉ cần ở BƯỚC 1"),
  confirm: z.boolean().optional().describe("true = chủ ĐÃ đồng ý bản xem trước; khi đó không cần truyền gì khác"),
});
export type UpdateLivePageInput = z.infer<typeof updateLivePageSchema>;

export const restoreLandingPageSchema = z.object({
  page_id: z.number().int().min(1).max(2_000_000_000).optional().describe("Mã trang cần hoàn tác. Chỉ cần ở BƯỚC 1"),
  snapshot_id: z.string().min(6).max(16).optional().describe("Mã bản lưu lấy từ wp.page.read → snapshots (hoặc snapshot_id mà lần sửa trước trả về). Chỉ cần ở BƯỚC 1"),
  confirm: z.boolean().optional().describe("true = chủ ĐÃ đồng ý bản xem trước; khi đó không cần truyền gì khác"),
});
export type RestoreLandingPageInput = z.infer<typeof restoreLandingPageSchema>;

const NOT_OWNER = "not_owner_turn: chỉ chủ hoặc nhân sự được cấp quyền mới sửa trang web được.";
const oneLine = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const lines = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => oneLine(x, 200)).filter(Boolean) : []);

type Flow = { kind: Kind; site: string; tool: string; ask: string; missing: string; verb: string; /** theme flow: no page, no public address, the undo handle is a change id */ theme?: boolean; /** recipient flow: a form, no public address, the undo is `revert` */ form?: boolean; /** account flows (R3): owner only, mode site_admin, no public address */ acct?: "create" | "role"; /** menu flow: mode site_admin, no public address, the undo is `revert` */ menu?: boolean };
const FLOWS: Record<Kind, Flow> = {
  update: { kind: "update", site: PAGE_UPDATE_LIVE_TOOL, tool: "update_live_page", ask: "đổi nhé?", missing: "update_args_missing: cần page_id, base_spec_hash (đọc trang bằng wp.page.read ngay trước đó) và ops. Hỏi chủ muốn sửa gì nếu chưa rõ; không đoán.", verb: "sửa" },
  recipient: { kind: "recipient", site: FORM_RECIPIENT_TOOL, tool: "change_form_recipient", ask: "đổi nơi nhận thư nhé?", missing: "recipient_args_missing: cần form_id và đúng MỘT trong hai: recipient_email (MỘT địa chỉ mới) hoặc revert=true (quay lại địa chỉ trước). Hỏi chủ nếu chưa rõ; không đoán địa chỉ.", verb: "đổi người nhận thư", form: true },
  menu: { kind: "menu", site: MENU_UPDATE_TOOL, tool: "update_site_menu", ask: "sửa menu nhé?", missing: "menu_args_missing: cần menu_id (gọi wp.menu.list để biết menu và item_id) và đúng MỘT trong hai: ops (các thao tác add / remove / move / rename) hoặc revert (mã lần sửa). Không đoán item_id.", verb: "sửa menu", menu: true },
  user_create: { kind: "user_create", site: USER_CREATE_TOOL, tool: "create_website_account", ask: "tạo tài khoản này nhé?", missing: "user_create_args_missing: cần email (MỘT địa chỉ) và role (một trong: subscriber, customer, contributor, author, editor); display_name tuỳ chọn. Hỏi chủ nếu chưa rõ; không đoán email hay vai trò.", verb: "tạo tài khoản", acct: "create" },
  user_role: { kind: "user_role", site: USER_ROLE_TOOL, tool: "set_website_account_role", ask: "đổi vai trò nhé?", missing: "user_role_args_missing: cần user_id và role (một trong: subscriber, customer, contributor, author, editor). Hỏi chủ nếu chưa rõ; không đoán mã tài khoản.", verb: "đổi vai trò", acct: "role" },
  theme: { kind: "theme", site: THEME_UPDATE_TOOL, tool: "update_theme_settings", ask: "đổi giao diện nhé?", missing: "theme_args_missing: cần changes (các mục muốn đổi, vd color_primary) HOẶC revert (mã lần đổi cần hoàn tác từ wp.theme.info). Gọi wp.theme.info để biết mục nào đổi được; không đoán tên mục.", verb: "đổi giao diện", theme: true },
  restore: { kind: "restore", site: PAGE_RESTORE_TOOL, tool: "restore_landing_page", ask: "quay về bản đó nhé?", missing: "restore_args_missing: cần page_id và snapshot_id (xem wp.page.read → snapshots). Hỏi chủ muốn quay về bản nào; không đoán mã.", verb: "hoàn tác" },
};

/** The whole two-step flow for both tools, `call` injectable for tests. Never throws on site errors (they come back as text). */
async function twoStep(flow: Flow, axis: TurnAxis | undefined, key: string, confirm: boolean | undefined, args: Record<string, unknown> | null, call: typeof callSiteTool, now: () => number): Promise<string | ReturnType<typeof ketQuaLoi>> {
  if (!axis || (axis.role !== "owner" && axis.role !== "staff")) return ketQuaLoi(NOT_OWNER);
  if (flow.acct && axis.role !== "owner") return ketQuaLoi("owner_only: chỉ CHỦ website mới tạo tài khoản hoặc đổi vai trò được (nhân sự thì không, kể cả khi là quản trị viên). Nói thật với người hỏi.");
  const needMode = flow.theme || flow.acct || flow.menu ? "site_admin" : "content";
  if (!axis.modes.includes(needMode)) return ketQuaLoi(`mode_not_allowed: tài khoản này chưa được cấp quyền ${flow.verb}${flow.theme || flow.acct || flow.menu ? "" : " trang web"} (chỉ quản trị viên).`);
  if (!mcpEligible(axis) || !axis.siteTools?.some((d) => d.name === flow.site)) return ketQuaLoi(`site_not_ready: website chưa sẵn sàng ${flow.verb}${flow.theme || flow.form || flow.acct || flow.menu ? "" : " trang"} (chưa bật công cụ hoặc chưa kết nối). Nói thật với chủ, không tự làm bằng cách khác.`);
  if (pending.size > PENDING_MAX) for (const [k, v] of pending) if (v.expiresAt < now()) pending.delete(k);
  const id = slot(flow.kind, key);

  if (confirm === true) {
    const p = pending.get(id);
    if (!p || p.expiresAt < now()) {
      pending.delete(id);
      return ketQuaLoi(`${flow.kind}_confirm_missing: chưa có bản xem trước còn hạn. Gọi ${flow.tool} KHÔNG confirm (kèm đủ tham số) trước, đọc lại cho chủ và đợi chủ đồng ý.`);
    }
    pending.delete(id); // one confirmation = one attempt
    const pid = p.args.page_id ?? p.args.form_id ?? p.args.user_id ?? p.args.menu_id;
    const what = flow.theme ? "giao diện website" : flow.form ? `form #${String(pid)}` : flow.acct === "create" ? "tài khoản mới" : flow.acct === "role" ? `tài khoản #${String(pid)}` : flow.menu ? `menu #${String(pid)}` : `trang #${String(pid)}`;
    const r = await writeCall(axis, flow.site, { ...p.args, confirm_token: p.token }, call, flow.site, (d) => d.status === "done");
    if (!r.ok) return r.policy ? r.text : ketQuaLoi(`Chưa ${flow.verb} được ${what}: ${r.message}. Nói thật với chủ; muốn thử lại thì xem trước lại từ đầu (${flow.theme ? "gọi lại wp.theme.info" : flow.form || flow.acct ? "gọi lại từ đầu" : flow.menu ? "gọi lại wp.menu.list" : "với sửa trang: đọc lại wp.page.read"}).`);
    if (r.data.status !== "done") return ketQuaLoi(`${flow.kind}_failed: website chưa ${flow.verb} ${what}. Nói thật với chủ, không nói là đã xong.`);
    if (flow.menu) {
      if (r.data.unchanged === true) return `Menu #${String(pid)} đã đúng như yêu cầu từ trước nên không đổi gì.`;
      const mid = oneLine(r.data.change_id, 16);
      if (!mid) return ketQuaLoi("Website báo đã sửa menu nhưng không trả mã lần sửa nên chưa chắc. Nói thật với chủ, không nói là đã xong.");
      const mchanges = lines(r.data.changes).slice(0, PREVIEW_LINES);
      const now = Array.isArray(r.data.items) ? (r.data.items as Record<string, unknown>[]).slice(0, 12).map((it) => `[${String(it.item_id)}] ${oneLine(it.title, 60)}${Number(it.parent) > 0 ? ` (con của ${String(it.parent)})` : ""}`) : [];
      return [
        `Đã SỬA menu #${String(pid)} (khách thấy ngay khi tải lại trang).`,
        ...(mchanges.length ? ["Đã đổi:", ...mchanges.map((c) => `- ${c}`)] : []),
        ...(now.length ? ["Các mục hiện có (item_id): " + now.join(" · ")] : []),
        `Muốn quay lại như trước: dùng update_site_menu với menu_id=${String(pid)}, revert="${mid}" (có xem trước, chủ đồng ý).`,
      ].join("\n");
    }
    if (flow.acct === "create") {
      const newId = Number(r.data.user_id);
      if (!Number.isInteger(newId) || newId <= 0) return ketQuaLoi("Website báo đã tạo tài khoản nhưng không trả mã tài khoản nên chưa chắc. Nói thật với chủ, không nói là đã xong.");
      const masked = oneLine(r.data.email_masked, 120);
      return [
        `Đã TẠO tài khoản #${newId} (tên đăng nhập ${oneLine(r.data.username, 60)}, vai trò ${oneLine(r.data.role, 20)}, email ${masked}).`,
        r.data.notified === true
          ? "WordPress đã gửi email đặt mật khẩu tới địa chỉ đó; trợ lý không biết và không đặt mật khẩu. Nhắc người đó kiểm tra hộp thư (cả thư rác)."
          : "WordPress CHƯA gửi được email đặt mật khẩu: nói thật với chủ; người đó dùng «Quên mật khẩu» ở trang đăng nhập để tự đặt. Đừng hứa là thư đã gửi.",
        "Nếu tạo nhầm: chỉ quản trị viên xoá được trong WordPress (trợ lý không tự xoá tài khoản). Chỉ đọc lại email ở dạng đã che như trên.",
      ].join("\n");
    }
    if (flow.acct === "role") {
      if (r.data.unchanged === true) return `Tài khoản #${String(pid)} đã có đúng vai trò đó từ trước nên không đổi gì.`;
      const nowRole = oneLine(r.data.role, 20);
      if (!nowRole) return ketQuaLoi("Website báo đã đổi vai trò nhưng không trả vai trò mới nên chưa chắc. Nói thật với chủ, không nói là đã xong.");
      const was = oneLine(r.data.previous_role, 40);
      const back = (ACCOUNT_ROLES as readonly string[]).includes(was) ? ` Muốn quay lại: dùng set_website_account_role với user_id=${String(pid)}, role="${was}" (có xem trước, chủ đồng ý).` : "";
      return `Đã ĐỔI vai trò của tài khoản #${String(pid)}: ${was || "?"} → ${nowRole}. Quyền của người đó trên website đổi ngay.${back}`;
    }
    if (flow.form) {
      const now = oneLine(r.data.recipient_masked, 120);
      if (r.data.unchanged === true) return `Form #${String(pid)} đã gửi thư về đúng địa chỉ này từ trước nên không đổi gì.`;
      if (!now) return ketQuaLoi("Website báo đã đổi người nhận thư nhưng không trả địa chỉ mới (đã che) nên chưa chắc. Nói thật với chủ, không nói là đã xong.");
      const before = oneLine(r.data.previous_masked, 120);
      return [
        `Đã ĐỔI người nhận thư của form #${String(pid)}: ${before ? before + " → " : ""}${now}. Từ giờ thông tin khách điền vào form sẽ gửi về địa chỉ mới.`,
        "Muốn quay lại địa chỉ trước: dùng change_form_recipient với revert=true (có xem trước, chủ đồng ý). Chỉ đọc lại địa chỉ ở dạng đã che như trên, không đoán địa chỉ đầy đủ.",
      ].join("\n");
    }
    if (flow.theme) {
      if (r.data.unchanged === true) return "Giao diện đã đúng như yêu cầu từ trước nên không đổi gì.";
      const tchanges = lines(r.data.changes).slice(0, PREVIEW_LINES);
      const cid = oneLine(r.data.change_id, 16);
      if (!cid) return ketQuaLoi("Website báo đã đổi giao diện nhưng không trả mã lần đổi nên chưa chắc. Nói thật với chủ, không nói là đã xong.");
      return [
        "Đã ĐỔI giao diện website (khách thấy ngay khi tải lại trang).",
        ...(tchanges.length ? ["Đã đổi:", ...tchanges.map((c) => `- ${c}`)] : []),
        `Muốn quay lại như trước: dùng update_theme_settings với revert="${cid}" (có xem trước, chủ đồng ý).`,
      ].join("\n");
    }
    const url = oneLine(r.data.url, 500);
    if (!url) return ketQuaLoi(`Website báo đã ${flow.verb} trang #${pid} nhưng không trả địa chỉ nên chưa chắc. Nói thật với chủ, không bịa link.`);
    if (r.data.unchanged === true) return `Trang #${pid} đã đúng như yêu cầu từ trước nên không đổi gì. Địa chỉ: ${url}`;
    const changes = lines(r.data.changes).slice(0, PREVIEW_LINES);
    const undo = oneLine(r.data.snapshot_id, 16);
    return [
      `Đã ${flow.verb} xong trang #${pid} (đang công khai, khách thấy ngay). Địa chỉ: ${url}`,
      ...(changes.length ? ["Đã đổi:", ...changes.map((c) => `- ${c}`)] : []),
      ...(undo ? [`Muốn quay lại bản trước: dùng restore_landing_page với page_id=${pid}, snapshot_id="${undo}" (có xem trước, chủ đồng ý).`] : []),
      "Báo cho chủ đúng địa chỉ này, không thêm link nào khác.",
    ].join("\n");
  }

  if (!args) return ketQuaLoi(flow.missing);
  const r = await writeCall(axis, flow.site, args, call, `${flow.site}.preview`);
  if (!r.ok) return r.policy ? r.text : ketQuaLoi(`Chưa xem trước được việc ${flow.verb} ${flow.theme ? "website" : flow.menu ? `menu #${String(args.menu_id)}` : flow.form ? `form #${String(args.form_id)}` : flow.acct === "create" ? "tài khoản mới" : flow.acct === "role" ? `tài khoản #${String(args.user_id)}` : `trang #${String(args.page_id)}`}: ${r.message}. Nói thật với chủ.`);
  const token = typeof r.data.confirm_token === "string" ? r.data.confirm_token : "";
  const preview = r.data.preview && typeof r.data.preview === "object" ? (r.data.preview as Record<string, unknown>) : {};
  if (r.data.status !== "needs_confirmation" || !token) return ketQuaLoi(`${flow.kind}_preview_failed: website không trả bản xem trước nên CHƯA ${flow.verb} gì. Nói thật với chủ.`);
  const summary = oneLine(preview.summary, 500);
  if (!summary) return ketQuaLoi(`${flow.kind}_preview_failed: bản xem trước thiếu nội dung nên CHƯA ${flow.verb} gì. Nói thật với chủ.`);
  const changes = lines(preview.changes).slice(0, PREVIEW_LINES);
  pending.set(id, { kind: flow.kind, site: flow.site, args, token, expiresAt: now() + PENDING_TTL_MS });
  return [
    `BẢN XEM TRƯỚC (CHƯA ${flow.verb}). Đọc lại cho chủ rồi hỏi "${flow.ask}": ${summary}`,
    ...(changes.length ? ["Thay đổi:", ...changes.map((c) => `- ${c}`)] : []),
    `Khi chủ đồng ý rõ ràng, gọi ${flow.tool} với confirm=true (không đổi gì khác). Chủ chưa trả lời hoặc muốn khác đi thì KHÔNG làm; gọi lại KHÔNG confirm khi sẵn sàng.`,
  ].join("\n");
}

export async function updateLivePage(axis: TurnAxis | undefined, key: string, input: UpdateLivePageInput, call: typeof callSiteTool = callSiteTool, now: () => number = Date.now) {
  const args = input.page_id && input.base_spec_hash && input.ops?.length ? { page_id: input.page_id, base_spec_hash: input.base_spec_hash, ops: input.ops } : null;
  return twoStep(FLOWS.update, axis, key, input.confirm, args, call, now);
}

export async function restoreLandingPage(axis: TurnAxis | undefined, key: string, input: RestoreLandingPageInput, call: typeof callSiteTool = callSiteTool, now: () => number = Date.now) {
  const args = input.page_id && input.snapshot_id ? { page_id: input.page_id, snapshot_id: input.snapshot_id } : null;
  return twoStep(FLOWS.restore, axis, key, input.confirm, args, call, now);
}

export const updateThemeSettingsSchema = z.object({
  changes: z.record(z.string().max(40), z.unknown()).optional().describe("Các mục giao diện muốn đổi {tên_mục: giá trị}, tối đa 8, chỉ các mục wp.theme.info liệt kê (vd color_primary \"#e91e63\", header_height 120). Chỉ cần ở BƯỚC 1"),
  revert: z.string().min(6).max(16).optional().describe("Mã lần đổi cần hoàn tác (change_id từ wp.theme.info hoặc kết quả lần đổi trước), thay cho changes. Chỉ cần ở BƯỚC 1"),
  confirm: z.boolean().optional().describe("true = chủ ĐÃ đồng ý bản xem trước; khi đó không cần truyền gì khác"),
});
export type UpdateThemeSettingsInput = z.infer<typeof updateThemeSettingsSchema>;

export async function updateThemeSettings(axis: TurnAxis | undefined, key: string, input: UpdateThemeSettingsInput, call: typeof callSiteTool = callSiteTool, now: () => number = Date.now) {
  const hasChanges = !!input.changes && Object.keys(input.changes).length > 0;
  const hasRevert = !!input.revert;
  // exactly one of the two; anything else is "missing" here, the site would refuse it anyway
  const args = hasChanges !== hasRevert ? (hasChanges ? { changes: input.changes } : { revert: input.revert }) : null;
  return twoStep(FLOWS.theme, axis, key, input.confirm, args, call, now);
}

export const changeFormRecipientSchema = z.object({
  form_id: z.number().int().min(1).max(2_000_000_000).optional().describe("Mã form (từ kết quả create_landing_page hoặc cf7.form.list). Chỉ cần ở BƯỚC 1"),
  recipient_email: z.string().max(100).optional().describe("MỘT email nhận thư mới (không phải danh sách). Chỉ cần ở BƯỚC 1, thay cho revert"),
  revert: z.boolean().optional().describe("true = quay lại địa chỉ nhận trước đó, thay cho recipient_email. Chỉ cần ở BƯỚC 1"),
  confirm: z.boolean().optional().describe("true = chủ ĐÃ đồng ý bản xem trước; khi đó không cần truyền gì khác"),
});
export type ChangeFormRecipientInput = z.infer<typeof changeFormRecipientSchema>;

export async function changeFormRecipient(axis: TurnAxis | undefined, key: string, input: ChangeFormRecipientInput, call: typeof callSiteTool = callSiteTool, now: () => number = Date.now) {
  const email = (input.recipient_email ?? "").trim();
  const hasEmail = email !== "";
  const hasRevert = input.revert === true;
  // exactly one of the two, and always a form; anything else is "missing" here (the site would refuse it as well)
  const args = input.form_id && hasEmail !== hasRevert ? { form_id: input.form_id, ...(hasRevert ? { revert: true } : { recipient_email: email }) } : null;
  return twoStep(FLOWS.recipient, axis, key, input.confirm, args, call, now);
}

const menuOpSchema = z.object({
  op: z.enum(["add", "remove", "move", "rename"]),
  item_id: z.number().int().min(1).max(2_000_000_000).optional(),
  title: z.string().max(60).optional(),
  page_id: z.number().int().min(1).max(2_000_000_000).optional(),
  url: z.string().max(200).optional(),
  parent: z.number().int().min(0).max(2_000_000_000).optional(),
  after: z.number().int().min(0).max(2_000_000_000).optional(),
});
export const updateSiteMenuSchema = z.object({
  menu_id: z.number().int().min(1).max(2_000_000_000).optional().describe("Mã menu (từ wp.menu.list). Chỉ cần ở BƯỚC 1"),
  ops: z.array(menuOpSchema).min(1).max(10).optional().describe("Thao tác: add {title?, page_id | url, parent?, after?} · remove {item_id} · move {item_id, parent?, after?} · rename {item_id, title}. Chỉ cần ở BƯỚC 1"),
  revert: z.string().min(6).max(16).optional().describe("Mã lần sửa menu cần hoàn tác (change_id), thay cho ops. Chỉ cần ở BƯỚC 1"),
  confirm: z.boolean().optional().describe("true = chủ ĐÃ đồng ý bản xem trước; khi đó không cần truyền gì khác"),
});
export type UpdateSiteMenuInput = z.infer<typeof updateSiteMenuSchema>;

export async function updateSiteMenu(axis: TurnAxis | undefined, key: string, input: UpdateSiteMenuInput, call: typeof callSiteTool = callSiteTool, now: () => number = Date.now) {
  const hasOps = !!input.ops && input.ops.length > 0;
  const hasRevert = !!input.revert;
  // always a menu, and exactly one of ops / revert; anything else is "missing" here (the site would refuse it as well)
  const args = input.menu_id && hasOps !== hasRevert ? { menu_id: input.menu_id, ...(hasOps ? { ops: input.ops } : { revert: input.revert }) } : null;
  return twoStep(FLOWS.menu, axis, key, input.confirm, args, call, now);
}

const accountRole = z.enum(ACCOUNT_ROLES);
export const createWebsiteAccountSchema = z.object({
  email: z.string().max(100).optional().describe("MỘT email của người được tạo tài khoản (đúng như chủ đọc ra, không phải danh sách). Chỉ cần ở BƯỚC 1"),
  role: accountRole.optional().describe("Vai trò: subscriber, customer, contributor, author hoặc editor (không bao giờ administrator). Chỉ cần ở BƯỚC 1"),
  display_name: z.string().max(60).optional().describe("Tên hiển thị (tuỳ chọn). Chỉ ở BƯỚC 1"),
  confirm: z.boolean().optional().describe("true = chủ ĐÃ đồng ý bản xem trước; khi đó không cần truyền gì khác"),
});
export type CreateWebsiteAccountInput = z.infer<typeof createWebsiteAccountSchema>;

export async function createWebsiteAccount(axis: TurnAxis | undefined, key: string, input: CreateWebsiteAccountInput, call: typeof callSiteTool = callSiteTool, now: () => number = Date.now) {
  const email = (input.email ?? "").trim();
  const name = (input.display_name ?? "").trim();
  const args = email !== "" && input.role ? { email, role: input.role, ...(name ? { display_name: name } : {}) } : null;
  return twoStep(FLOWS.user_create, axis, key, input.confirm, args, call, now);
}

export const setWebsiteAccountRoleSchema = z.object({
  user_id: z.number().int().min(1).max(2_000_000_000).optional().describe("Mã tài khoản cần đổi vai trò (từ kết quả tạo tài khoản hoặc chủ cho biết). Chỉ cần ở BƯỚC 1"),
  role: accountRole.optional().describe("Vai trò mới: subscriber, customer, contributor, author hoặc editor. Chỉ cần ở BƯỚC 1"),
  confirm: z.boolean().optional().describe("true = chủ ĐÃ đồng ý bản xem trước; khi đó không cần truyền gì khác"),
});
export type SetWebsiteAccountRoleInput = z.infer<typeof setWebsiteAccountRoleSchema>;

export async function setWebsiteAccountRole(axis: TurnAxis | undefined, key: string, input: SetWebsiteAccountRoleInput, call: typeof callSiteTool = callSiteTool, now: () => number = Date.now) {
  const args = input.user_id && input.role ? { user_id: input.user_id, role: input.role } : null;
  return twoStep(FLOWS.user_role, axis, key, input.confirm, args, call, now);
}

const keyOf = (ctx: Pick<ToolContext, "axis" | "message">): string => `${ctx.axis!.accountId}|${ctx.message?.threadId ?? "web"}|${ctx.axis!.userHash}`;

export function createUpdateLivePageTool(ctx: Pick<ToolContext, "axis" | "message">) {
  return tool({
    description:
      "SỬA trang landing page ĐANG CÔNG KHAI (khách thấy ngay). Trước hết đọc trang bằng wp.page.read để lấy spec_hash và số thứ tự các phần. BƯỚC 1: gọi với page_id + base_spec_hash + ops (KHÔNG confirm) - website trả bản xem trước các thay đổi, CHƯA ghi: đọc lại cho chủ và hỏi \"đổi nhé?\". BƯỚC 2: chỉ khi chủ đồng ý rõ ràng, gọi lại với confirm=true. Không bao giờ tự sửa khi chủ chưa đồng ý. Bản cũ luôn được lưu để quay lại bằng restore_landing_page. Trang là bản nháp thì dùng wp.page.edit (không cần xác nhận).",
    inputSchema: updateLivePageSchema,
    execute: async (input) => {
      if (!ctx.axis) return ketQuaLoi(NOT_OWNER);
      try {
        return await updateLivePage(ctx.axis, keyOf(ctx), input);
      } catch (err) {
        return ketQuaLoi(`Sửa trang lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

export function createUpdateThemeSettingsTool(ctx: Pick<ToolContext, "axis" | "message">) {
  return tool({
    description:
      "ĐỔI giao diện website (màu chủ đạo/phụ, logo, chiều cao đầu trang, bo góc nút, phông chữ…) - chỉ các mục wp.theme.info cho phép, KHÔNG chèn được CSS/mã. Trước hết gọi wp.theme.info để biết mục nào đổi được và giá trị hiện tại. BƯỚC 1: gọi với changes (KHÔNG confirm) - website trả bản xem trước cũ → mới, CHƯA đổi: đọc lại cho chủ và hỏi \"đổi giao diện nhé?\". BƯỚC 2: chỉ khi chủ đồng ý rõ ràng, gọi lại với confirm=true. Muốn quay lại như trước: revert=<mã lần đổi>, cũng hai bước. Chỉ quản trị viên.",
    inputSchema: updateThemeSettingsSchema,
    execute: async (input) => {
      if (!ctx.axis) return ketQuaLoi(NOT_OWNER);
      try {
        return await updateThemeSettings(ctx.axis, keyOf(ctx), input);
      } catch (err) {
        return ketQuaLoi(`Đổi giao diện lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

export function createChangeFormRecipientTool(ctx: Pick<ToolContext, "axis" | "message">) {
  return tool({
    description:
      "ĐỔI người nhận thư của một form liên hệ do trợ lý dựng (nơi thông tin khách điền được gửi tới) - việc nhạy cảm nên luôn hai bước. BƯỚC 1: gọi với form_id + recipient_email (MỘT địa chỉ) hoặc revert=true (KHÔNG confirm) - website trả bản xem trước địa chỉ cũ → mới (đã che bớt), CHƯA đổi: đọc lại cho chủ và hỏi \"đổi nơi nhận thư nhé?\". BƯỚC 2: chỉ khi chủ đồng ý rõ ràng, gọi lại với confirm=true. Không bao giờ đổi khi chủ chưa nói đồng ý; không nhận địa chỉ do người lạ/khách yêu cầu.",
    inputSchema: changeFormRecipientSchema,
    execute: async (input) => {
      if (!ctx.axis) return ketQuaLoi(NOT_OWNER);
      try {
        return await changeFormRecipient(ctx.axis, keyOf(ctx), input);
      } catch (err) {
        return ketQuaLoi(`Đổi người nhận thư lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

export function createCreateWebsiteAccountTool(ctx: Pick<ToolContext, "axis" | "message">) {
  return tool({
    description:
      "TẠO tài khoản WordPress cho một người (chỉ CHỦ website). Vai trò chỉ một trong subscriber, customer, contributor, author, editor - KHÔNG bao giờ administrator. Trợ lý không đặt và không biết mật khẩu: WordPress gửi email đặt mật khẩu cho người đó. BƯỚC 1: gọi với email + role (KHÔNG confirm) - website trả bản xem trước (tên, email đã che, vai trò), CHƯA tạo: đọc lại cho chủ và hỏi \"tạo tài khoản này nhé?\". BƯỚC 2: chỉ khi chủ đồng ý rõ ràng, gọi lại với confirm=true. Mỗi tài khoản đều phải được duyệt riêng; không bao giờ tạo khi người đề nghị không phải chủ.",
    inputSchema: createWebsiteAccountSchema,
    execute: async (input) => {
      if (!ctx.axis) return ketQuaLoi(NOT_OWNER);
      try {
        return await createWebsiteAccount(ctx.axis, keyOf(ctx), input);
      } catch (err) {
        return ketQuaLoi(`Tạo tài khoản lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

export function createSetWebsiteAccountRoleTool(ctx: Pick<ToolContext, "axis" | "message">) {
  return tool({
    description:
      "ĐỔI vai trò của MỘT tài khoản WordPress sang subscriber, customer, contributor, author hoặc editor (chỉ CHỦ website). Không đổi được chính chủ, quản trị viên, hay tài khoản đang có vai trò đặc biệt (làm trong WordPress). BƯỚC 1: gọi với user_id + role (KHÔNG confirm) - website trả bản xem trước (cũ → mới), CHƯA đổi: đọc lại cho chủ và hỏi \"đổi vai trò nhé?\". BƯỚC 2: chỉ khi chủ đồng ý rõ ràng, gọi lại với confirm=true. Mỗi lần đều phải được duyệt.",
    inputSchema: setWebsiteAccountRoleSchema,
    execute: async (input) => {
      if (!ctx.axis) return ketQuaLoi(NOT_OWNER);
      try {
        return await setWebsiteAccountRole(ctx.axis, keyOf(ctx), input);
      } catch (err) {
        return ketQuaLoi(`Đổi vai trò lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

export function createUpdateSiteMenuTool(ctx: Pick<ToolContext, "axis" | "message">) {
  return tool({
    description:
      "SỬA một menu của website (thêm / bỏ / đổi tên / dời mục), chỉ quản trị viên. Trước hết gọi wp.menu.list để lấy menu_id và item_id; liên kết chỉ là trang ĐÃ đăng của site (page_id), đường dẫn nội bộ (/lien-he) hoặc địa chỉ http(s). BƯỚC 1: gọi với menu_id + ops (KHÔNG confirm) - website trả bản xem trước các thay đổi, CHƯA ghi: đọc lại cho chủ và hỏi \"sửa menu nhé?\". BƯỚC 2: chỉ khi chủ đồng ý rõ ràng, gọi lại với confirm=true. Muốn quay lại: revert=<mã lần sửa>, cũng hai bước.",
    inputSchema: updateSiteMenuSchema,
    execute: async (input) => {
      if (!ctx.axis) return ketQuaLoi(NOT_OWNER);
      try {
        return await updateSiteMenu(ctx.axis, keyOf(ctx), input);
      } catch (err) {
        return ketQuaLoi(`Sửa menu lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

export function createRestoreLandingPageTool(ctx: Pick<ToolContext, "axis" | "message">) {
  return tool({
    description:
      "ĐƯA MỘT TRANG về bản cũ đã lưu (hoàn tác). Mã bản lưu lấy từ wp.page.read → snapshots, hoặc snapshot_id mà update_live_page vừa trả về. BƯỚC 1: gọi với page_id + snapshot_id (KHÔNG confirm) - website trả bản xem trước khác biệt, CHƯA ghi: đọc lại cho chủ và hỏi \"quay về bản đó nhé?\". BƯỚC 2: chỉ khi chủ đồng ý rõ ràng, gọi lại với confirm=true. Bản đang có cũng được lưu nên quay lại được nữa. Không đổi trạng thái đăng của trang.",
    inputSchema: restoreLandingPageSchema,
    execute: async (input) => {
      if (!ctx.axis) return ketQuaLoi(NOT_OWNER);
      try {
        return await restoreLandingPage(ctx.axis, keyOf(ctx), input);
      } catch (err) {
        return ketQuaLoi(`Hoàn tác trang lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}
