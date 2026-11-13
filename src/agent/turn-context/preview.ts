/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 03:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B1 (TC-11, doc 20 §7 `POST …/preview`) — "Tái dựng từ nguồn thật (chỉ đọc)" for the dashboard Inspector:
// the same builder with dryRun (pack only — never a site call, never a tool, never a meta write, never a message), as the number's OWNER principal (the same hash the
// Client & MCP page uses: ownerAgent.principal.userHash), and the XML redacted before it leaves the cell.
import { getAccount } from "../../config/account-store.js";
import { botTimeZone } from "../../config/runtime-tuning-settings.js";
import { buildTurnContext, type TurnContextDeps } from "./build.js";
import { redactTurnContextXml } from "./redact.js";
import { turnContextSettingsFor } from "./settings.js";
import type { TurnContextPreview, TurnContextRole } from "./types.js";

export type PreviewArgs = { tenantId: number; accountId: string; threadId: string; now?: Date };

/** R-ERROR-UX code of a refused preview (the route maps it to code / message / hint / help_code) */
export class TurnContextPreviewError extends Error {
  constructor(readonly code: "account_not_found" | "account_not_in_tenant" | "thread_invalid") {
    super(code);
  }
}

/**
 * Rebuild the TurnContext of `threadId` on `accountId` from the real sources, read-only. The account must belong to `tenantId` (TC-4: the tenant on the query is
 * never a permission by itself — the route also checks the operator). Throws TurnContextPreviewError on a refused input; a source failure is in diag.source_checks.
 */
export async function previewTurnContext(a: PreviewArgs, deps: TurnContextDeps = {}): Promise<TurnContextPreview> {
  if (!/^[\w.:-]{1,64}$/.test(a.threadId)) throw new TurnContextPreviewError("thread_invalid");
  const acc = await getAccount(a.accountId);
  if (!acc) throw new TurnContextPreviewError("account_not_found");
  if (Number(acc.tenantId) !== Number(a.tenantId)) throw new TurnContextPreviewError("account_not_in_tenant");
  const oa = acc.ownerAgent;
  const principal = oa?.enabled ? oa.principal : null;
  const role: TurnContextRole = principal?.userHash ? "owner" : "customer";
  const now = a.now ?? new Date();
  const r = await buildTurnContext(
    {
      tenantId: Number(acc.tenantId),
      accountId: acc.id,
      threadId: a.threadId,
      userRef: principal?.userHash ?? "",
      role,
      modes: principal?.modes ?? [],
      channel: "zalo",
      isGroup: false,
      traceId: `preview-${now.getTime().toString(36)}`,
      current: [],
      now,
      settings: turnContextSettingsFor(acc.id),
      dryRun: true,
    },
    { tz: botTimeZone(), ...deps },
  );
  // [2026-10-24 09:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-W6 — also return the XML as built
  return { xml_redacted: redactTurnContextXml(r.xml), xml: r.xml, diag: { ...r.diag, route: "preview" } };
}
