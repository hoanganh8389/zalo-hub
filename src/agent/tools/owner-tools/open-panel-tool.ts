/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-18 06:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.122 S122-B1 (doc 20 §5, R-PANEL-LINK) — "kết nối gmail" / "xem việc đã làm" / "đổi khoá" bằng một câu nhắn.
//
// Chủ (UID 1-1) nhắn ⇒ open_panel("connect.gmail"):
//   1. site MCP `panel.link.issue` (chỉ chủ, cho CHÍNH mình; khoá private tự đổi D122-13) trả link một lần 15 phút;
//   2. cell gửi link bằng CÂU CỐ ĐỊNH vào chính chat 1-1 này (R-PL-8): link không vào câu trả về cho model, không vào lịch sử, không vào log;
//   3. một hàng sổ `panel.link.issue` (R-EXEC-4), không có URL.
// panel_key_reset() ⇒ site MCP `panel.key.reset`: mọi link + trang đang mở khoá lại (chỉ BỚT quyền nên không hỏi lại).
import { tool } from "ai";
import { z } from "zod";
import { callSiteTool, turnSiteScopeOf } from "../../../brain-core/mcp/site-tools.js";
import type { HubMcpResult } from "../../../brain-core/mcp/hub-mcp-client.js";
import { enqueueSend } from "../../../middleware/rate-limiter.js";
import { zaloOf } from "../../channel-port.js";
import { interpretMcpResult, toolErrorText, failText } from "../mcp-result.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";
import { recordSiteCall } from "../site-call-ledger.js";

/** mode notebook (Bộ não thứ hai của chủ) như send_document; gửi tin vào chính chat ⇒ nhóm hành động (executor R1) */
export const OPEN_PANEL_GATE = { mode: "notebook", group: "action" } as const;
export const PANEL_ISSUE_SITE_TOOL = "panel.link.issue";
export const PANEL_RESET_SITE_TOOL = "panel.key.reset";

/** Bảng có ở W1 (site là nguồn thật: enum trong tools/list của panel.link.issue; danh sách này chỉ để mô tả cho model) */
// [2026-10-22 01:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.129 W2 — + brain.map ("xem bản đồ não": where each saved file sits, its level L0–L4)
export const PANEL_IDS_W1 = ["connect.gmail", "connect.googledrive", "connect.googlecalendar", "connect.googlesheets", "connect.googlemeet", "connect.facebook", "connect.all", "jobs.done", "jobs.next", "brain.docs", "brain.map", "brain.notes", "users", "key", "twinzalo"] as const; // [2026-10-22 08:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 TwinZalo — the owner app (Home · Việc · Não · Lịch · Công cụ + hỏi)

/** "15:59" theo giờ Việt Nam. THUẦN. */
export function hhmm(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const d = new Date(t + 7 * 3_600_000);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

/** Câu cố định gửi chủ (không qua model). Google: nhắc mở bằng trình duyệt nếu Google báo lỗi (GAP-122-11). THUẦN. */
export function panelLinkText(label: string, url: string, expiresAt: string, panel: string): string {
  const until = hhmm(expiresAt);
  const google = /^connect\.(gmail|google)/.test(panel);
  return [
    `Boss bấm link này để mở Bảng nhanh: ${label}${until ? ` (hết hạn ${until}` : " ("}, chỉ dùng một lần):`,
    url,
    google ? "Nếu Google báo lỗi trình duyệt: bấm ••• › Mở bằng trình duyệt." : "",
    "Lỡ gửi link cho người khác thì nhắn em \"đổi khoá\".",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Bản ghi vào lịch sử / trí nhớ: KHÔNG có link (link là chìa khoá dùng một lần). THUẦN. */
export function panelLinkHistoryNote(label: string, expiresAt: string): string {
  const until = hhmm(expiresAt);
  return `[Đã gửi link Bảng nhanh: ${label}${until ? `, hết hạn ${until}` : ""} — link không lưu]`;
}

export type OpenPanelDeps = {
  scopeOf?: typeof turnSiteScopeOf;
  callSite?: (scope: NonNullable<ReturnType<typeof turnSiteScopeOf>>, name: string, args: Record<string, unknown>) => Promise<HubMcpResult>;
  send?: (ctx: Ctx, text: string) => Promise<void>;
};

type Ctx = Pick<ToolContext, "axis" | "isolated" | "port" | "account" | "message" | "ghiNhanDaGui">;

const transportFail = (err: unknown): HubMcpResult =>
  ({ ok: false, kind: "network", code: "transport_error", status: 0, message: err instanceof Error ? err.message : String(err), hint: "" }) as unknown as HubMcpResult;

async function sendFixed(ctx: Ctx, text: string): Promise<void> {
  const key = `${ctx.account.id}:${ctx.message.threadId}`;
  await enqueueSend(key, () => zaloOf(ctx).sendMessage({ msg: text }, ctx.message.threadId, ctx.message.threadType));
}

export function createOpenPanelTool(ctx: Ctx, deps: OpenPanelDeps = {}) {
  return tool({
    // [2026-10-22 01:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.129 W2 — the description names Bản đồ não (brain.map)
    description:
      "Gửi CHỦ một link Bảng nhanh dùng một lần (15 phút) để tự làm việc cần màn hình: mở TwinZalo (twinzalo: ứng dụng tổng quan hôm nay, việc, não, lịch, công cụ và ô hỏi trợ lý — dùng khi chủ muốn \"mở twinzalo\" / \"tổng quan hôm nay\"), kết nối Gmail / Google Drive / Google Lịch / Google Sheets / Google Meet / Fanpage, xem các kết nối, xem việc trợ lý đã làm, xem lịch và việc sắp tới, xem Bộ não thứ hai (sổ tài liệu, ghi chú), xem Bản đồ não (file nào nằm đâu, trợ lý đã học tới mức nào), xem khoá bảo mật. Gọi khi chủ muốn kết nối một ứng dụng, khi tool khác báo chưa kết nối, hoặc khi chủ muốn XEM ĐỦ / SỬA thứ vừa được tóm tắt trong chat (trả lời ngắn ≤ 5 dòng trước, link sau). Link được gửi thẳng vào chat bằng câu cố định; KHÔNG tự viết link, chỉ báo chủ bấm link vừa gửi.",
    inputSchema: z.object({
      panel: z
        .string()
        .trim()
        .regex(/^[a-z][a-z_]*(\.[a-z][a-z0-9_]*)?$/)
        .describe(`Mã bảng: ${PANEL_IDS_W1.join(", ")}`),
    }),
    execute: async ({ panel }) => {
      const axis = ctx.axis;
      if (!axis || axis.role !== "owner") return ketQuaLoi("Chỉ chủ tài khoản mới nhận được link Bảng nhanh.");
      const scope = (deps.scopeOf ?? turnSiteScopeOf)(axis, ctx.isolated === true, PANEL_ISSUE_SITE_TOOL);
      if (!scope || !(axis.siteTools ?? []).some((d) => d.name === PANEL_ISSUE_SITE_TOOL)) {
        return ketQuaLoi("Website chưa có Bảng nhanh (PHASE-0.122 chưa triển khai, hoặc chủ chưa được cấp sổ ghi chú) - hướng dẫn chủ vào Công cụ › Kết nối nhanh trên website.");
      }
      const t0 = Date.now();
      const r = await (deps.callSite ?? ((s, n, a) => callSiteTool(s, n, a, { readOnly: false })))(scope, PANEL_ISSUE_SITE_TOOL, { panel }).catch(transportFail);
      const o = interpretMcpResult(r);
      if (o.kind !== "ok") {
        recordSiteCall(axis, PANEL_ISSUE_SITE_TOOL, r, t0, false);
        return o.kind === "fail" ? failText(o, false) : toolErrorText(o);
      }
      const url = typeof o.data.url === "string" ? o.data.url : "";
      const label = typeof o.data.label === "string" && o.data.label ? o.data.label : panel;
      const expiresAt = typeof o.data.expires_at === "string" ? o.data.expires_at : "";
      if (!url.startsWith("https://")) {
        recordSiteCall(axis, PANEL_ISSUE_SITE_TOOL, r, t0, false);
        return ketQuaLoi("Website không trả link https - chưa gửi được Bảng nhanh.");
      }
      try {
        await (deps.send ?? sendFixed)(ctx, panelLinkText(label, url, expiresAt, panel));
      } catch {
        recordSiteCall(axis, PANEL_ISSUE_SITE_TOOL, r, t0, false);
        return ketQuaLoi("Gửi link qua Zalo bị lỗi - xin lỗi chủ và nhờ nhắn lại sau ít phút.");
      }
      ctx.ghiNhanDaGui?.(panelLinkHistoryNote(label, expiresAt));
      recordSiteCall(axis, PANEL_ISSUE_SITE_TOOL, r, t0, true);
      const until = hhmm(expiresAt);
      return `Đã gửi chủ link Bảng nhanh "${label}"${until ? ` (hết hạn ${until})` : ""} bằng tin riêng ngay phía trên. Chỉ nói ngắn: bấm link vừa gửi, làm xong quay lại đây nhắn em. KHÔNG viết lại link.`;
    },
  });
}

export function createPanelKeyResetTool(ctx: Ctx, deps: Omit<OpenPanelDeps, "send"> = {}) {
  return tool({
    description: "Đổi khoá Bảng nhanh của CHỦ: mọi link Bảng nhanh chưa dùng và mọi trang đang mở khoá lại ngay. Gọi khi chủ nói \"đổi khoá\", \"khoá hết link\", hoặc lỡ gửi link cho người khác.",
    inputSchema: z.object({}),
    execute: async () => {
      const axis = ctx.axis;
      if (!axis || axis.role !== "owner") return ketQuaLoi("Chỉ chủ tài khoản mới đổi được khoá Bảng nhanh.");
      const scope = (deps.scopeOf ?? turnSiteScopeOf)(axis, ctx.isolated === true, PANEL_RESET_SITE_TOOL);
      if (!scope || !(axis.siteTools ?? []).some((d) => d.name === PANEL_RESET_SITE_TOOL)) return ketQuaLoi("Website chưa có Bảng nhanh (PHASE-0.122 chưa triển khai).");
      const t0 = Date.now();
      const r = await (deps.callSite ?? ((s, n, a) => callSiteTool(s, n, a, { readOnly: false })))(scope, PANEL_RESET_SITE_TOOL, {}).catch(transportFail);
      const o = interpretMcpResult(r);
      recordSiteCall(axis, PANEL_RESET_SITE_TOOL, r, t0, o.kind === "ok");
      if (o.kind !== "ok") return o.kind === "fail" ? failText(o, false) : toolErrorText(o);
      return "Đã đổi khoá: mọi link Bảng nhanh và trang đang mở đã khoá lại. Báo chủ đúng vậy; cần mở lại thì chủ nhắn em.";
    },
  });
}
