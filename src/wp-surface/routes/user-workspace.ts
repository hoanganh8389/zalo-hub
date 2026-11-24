// @axis twin-agent-axis@1 surface channel
import { Hono } from "hono";
import { bizcityExecutorsFor, bizcityGetUserWorkspace, bizcityPutUserWorkspace } from "../../brain-core/identity/user-workspace-store.js";
import { USER_REF_RE } from "../../brain-core/identity/user-ref.js";
import { USER_WORKSPACE_CONTRACT } from "../../brain-core/identity/user-workspace.js";
import { markCellBindingsAdopted } from "../../sheets/book-setup.js"; // [2026-10-17 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S7
import { fail } from "../errors.js";
import type { WpEnv } from "../middleware.js";

/**
 * PHASE-0.116 S116-I5 — `user-workspace@1` on the cell (site builds → Hub carries → cell keeps).
 *   PUT /wp/user-workspace            the bundle of ONE person; only a higher `rev` replaces (older ⇒ `stale`, nothing widens)
 *   GET /wp/user-workspace?user_ref=  what the cell holds for that person + the executors it COMPUTED for them
 * Tenant = the Hub's key (never the body). A bundle with a raw id / phone / email / token key is refused (400 personal_key).
 */
// [2026-10-16 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I5

export const userWorkspaceRoutes = new Hono<WpEnv>();

userWorkspaceRoutes.put("/user-workspace", async (c) => {
  const raw: unknown = await c.req.json().catch(() => null);
  if (raw === null || typeof raw !== "object") return fail(c, 400, "invalid_param", "Cần gói user-workspace@1 dạng JSON.", "");
  const r = await bizcityPutUserWorkspace(c.get("tenant").keyId, raw);
  if (!r.ok) return fail(c, 400, r.code === "personal_key" ? "personal_key" : "invalid_workspace", r.message, "Gói chỉ mang user_ref, không mang id thô / SĐT / email / token.");
  // [2026-10-17 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S7 — the site now carries the binding of a book the cell made ⇒ the site owns it; the cell stops using its own copy (a later unbind on the site wins)
  if (r.outcome !== "stale") {
    const b = raw as { user_ref?: unknown; bindings?: { sheets?: { template?: unknown; spreadsheet_id?: unknown }[] } };
    const sheets = (b.bindings?.sheets ?? []).filter((x) => typeof x.template === "string" && typeof x.spreadsheet_id === "string") as { template: string; spreadsheet_id: string }[];
    if (typeof b.user_ref === "string" && sheets.length) await markCellBindingsAdopted(c.get("tenant").keyId, b.user_ref, sheets);
  }
  return c.json({ ok: true, contract: USER_WORKSPACE_CONTRACT, outcome: r.outcome, rev: r.rev }, r.outcome === "stored" ? 201 : 200);
});

userWorkspaceRoutes.get("/user-workspace", async (c) => {
  const ref = (c.req.query("user_ref") ?? "").trim().toLowerCase();
  if (!USER_REF_RE.test(ref)) return fail(c, 400, "invalid_param", "Cần ?user_ref= (64 hex).", "");
  const ws = await bizcityGetUserWorkspace(c.get("tenant").keyId, ref);
  if (!ws) return fail(c, 404, "workspace_not_found", "Chưa có gói workspace của người này.", "Site gửi gói khi người này đăng nhập hoặc đổi quyền.");
  return c.json({
    ok: true,
    contract: USER_WORKSPACE_CONTRACT,
    rev: ws.rev,
    role: ws.profile.role,
    max_risk: ws.plan.max_risk,
    modes: ws.modes,
    executors: bizcityExecutorsFor(ws),
  });
});
