// @axis twin-agent-axis@1 surface channel
import { Hono, type Context } from "hono";
import { composioEnabled } from "../../composio/composio-client.js";
import { bizcityGetUserWorkspace } from "../../brain-core/identity/user-workspace-store.js";
import { loadExecutorRegistry } from "../../executors/executor-registry.js";
import { harnessStatus } from "../../harness/harness-runner.js";
import { z } from "zod";
import { draftTwinSkillNow } from "../../skills/skill-compile.js";
import { twinSkillCheck } from "../../skills/twin-skill.js";
import { parseDelegation } from "../../skills/skill-delegation.js";
import { skillBodyHash, SKILL_BODY_MAX } from "../../skills/skill-plan.js";
import { offerableExecutors, skillReadiness, SKILL_READINESS_CONTRACT, type ReadinessHealth } from "../../skills/skill-readiness.js";
import { fail } from "../errors.js";
import type { WpEnv } from "../middleware.js";

/**
 * PHASE-0.117 S117-K2 (doc 20 §3.2) — `GET /wp/skills/readiness`: what ONE person can run, computed here only (the site proxies, never recomputes).
 *   ?executors=a.b,c.d   readiness of those steps (the Editor's step list) · without it: every executor that is not `unsupported` for this person
 * The person comes from `x-bizcity-user-ref` (the Hub forwards it, like composio / jobs). No workspace bundle yet ⇒ 404 workspace_not_found
 * (the site shows "Chưa đồng bộ quyền", never a green tick). Answers refs + labels only, never an address.
 */
// [2026-10-17 03:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2

export const skillsReadinessRoutes = new Hono<WpEnv>();

const EXEC_RE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,2}$/;

// [2026-10-17 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2 — an EMPTY registry is a broken deploy (image without contracts/executors), never "nothing to offer": say so (503, four fields)
function registryOrFail(c: Context<WpEnv>) {
  const r = loadExecutorRegistry();
  if (r.executors.length === 0) return { fail: fail(c, 503, "executor_registry_empty", "Trợ lý chưa nạp được danh sách việc làm được.", "Báo quản trị viên cài lại máy chủ trợ lý (thiếu thư mục registry).") };
  return { registry: r.executors };
}

async function readiness(c: Context<WpEnv>) {
  const ref = (c.req.header("x-bizcity-user-ref") ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(ref)) return fail(c, 400, "user_ref_required", "Thiếu danh tính người dùng (x-bizcity-user-ref).", "Cập nhật website lên bản mới.");
  const ids = (c.req.query("executors") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (ids.length > 30 || ids.some((s) => !EXEC_RE.test(s))) return fail(c, 400, "invalid_param", "executors= là danh sách id executor (tối đa 30).", "");
  const ws = await bizcityGetUserWorkspace(c.get("tenant").keyId, ref);
  if (!ws) return fail(c, 404, "workspace_not_found", "Chưa có gói quyền của người này trên trợ lý.", "Đăng xuất rồi đăng nhập lại để website gửi lại quyền của bạn.");
  const h = harnessStatus();
  const health: ReadinessHealth = { composio: composioEnabled(), harness: h.status === "ready", site_executors: null };
  const reg = registryOrFail(c);
  if (reg.fail) return reg.fail;
  const registry = reg.registry;
  if (ids.length) return c.json({ ok: true, ...skillReadiness(ids.map((id, i) => ({ id: `s${i + 1}`, executor: id })), registry, ws, health) });
  return c.json({ ok: true, contract: SKILL_READINESS_CONTRACT, executors: offerableExecutors(registry, ws, health) });
}

// [2026-10-17 03:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K3 — same answer on the Composio pipe path, so the site reaches it through the relay it already has (site → Hub zalo-hub/composio/skills/readiness → cell), no new Hub route
skillsReadinessRoutes.get("/skills/readiness", readiness);
skillsReadinessRoutes.get("/composio/skills/readiness", readiness);

// [2026-10-17 03:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K4 — Editor ① "Mô tả" ⇒ a DRAFT twin-skill@1 for the caller (one model call, skill_compile cap 30/day).
// Nothing is stored: the person reviews it in ②③ and saves it (④). The model only sees executors this person may use (readiness ≠ unsupported).
const draftBody = z.object({ name: z.string().trim().min(1).max(120), text: z.string().trim().min(8).max(SKILL_BODY_MAX) });

async function draft(c: Context<WpEnv>) {
  const ref = (c.req.header("x-bizcity-user-ref") ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(ref)) return fail(c, 400, "user_ref_required", "Thiếu danh tính người dùng (x-bizcity-user-ref).", "Cập nhật website lên bản mới.");
  const p = draftBody.safeParse(await c.req.json().catch(() => null));
  if (!p.success) return fail(c, 400, "invalid_param", "Cần tên việc và mô tả (8 ký tự – 8 KB).", "Viết rõ: đọc gì, ghi vào đâu, gửi cho ai.");
  const keyId = c.get("tenant").keyId;
  const ws = await bizcityGetUserWorkspace(keyId, ref);
  if (!ws) return fail(c, 404, "workspace_not_found", "Chưa có gói quyền của người này trên trợ lý.", "Đăng xuất rồi đăng nhập lại để website gửi lại quyền của bạn.");
  const h = harnessStatus();
  const health: ReadinessHealth = { composio: composioEnabled(), harness: h.status === "ready", site_executors: null };
  const reg = registryOrFail(c);
  if (reg.fail) return reg.fail;
  const registry = reg.registry;
  const acct = ws.assistants.find((a) => a.status === "active")?.account_id ?? "";
  const r = await draftTwinSkillNow({ tenantId: keyId, accountId: acct, skillId: `nhap-${skillBodyHash(p.data.text).slice(0, 10)}`, name: p.data.name, text: p.data.text, ownerRef: ref, registry, offer: offerableExecutors(registry, ws, health) });
  return c.json({ ok: true, contract: "twin-skill-draft@1.0.0", by: r.by, error_code: r.error_code, budget_left: r.budget_left, hints: r.hints, unresolved: r.unresolved, draft: r.check?.skill ?? r.draft, errors: r.check?.errors ?? [], warnings: r.check?.warnings ?? [] });
}
skillsReadinessRoutes.post("/skills/draft", draft);
skillsReadinessRoutes.post("/composio/skills/draft", draft);

// [2026-10-17 03:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K1 / D117-24 — the deterministic checker as a service (no model, no budget): the Editor
// re-checks after every edit and the site refuses to publish unless the last check of the stored version is green. Answers the skill with
// `policy.approvals` completed (R2 / R3 added) — the site stores THAT, never the unchecked input.
async function check(c: Context<WpEnv>) {
  const raw: unknown = await c.req.json().catch(() => null);
  const skill = raw && typeof raw === "object" ? (raw as { skill?: unknown }).skill : undefined;
  if (!skill || typeof skill !== "object") return fail(c, 400, "invalid_param", "Cần { skill: twin-skill@1 }.", "");
  const reg = registryOrFail(c);
  if (reg.fail) return reg.fail;
  const r = twinSkillCheck(skill, reg.registry);
  // [2026-10-22 12:08 AM Johnny Chu - Chu Hoàng Anh] S127-C6 (twin-skill@1.1, doc 57 §2.1) — the Editor may send the SKILL.md body: its `delegation` block is checked by
  // the same code the cell runs at compile time (pieces + problems); a broken block makes the check red (the site refuses to publish it)
  const body = raw && typeof raw === "object" ? (raw as { body?: unknown }).body : undefined;
  const deleg = typeof body === "string" ? parseDelegation(body.slice(0, SKILL_BODY_MAX)) : null;
  const delegErrors = (deleg?.problems ?? []).map((code) => ({ code: code.split(":")[0]!, message: `Mục uỷ quyền chưa đúng: ${code}` }));
  return c.json({ ok: true, contract: deleg ? "twin-skill-check@1.1.0" : "twin-skill-check@1.0.0", valid: r.ok && delegErrors.length === 0, errors: [...r.errors, ...delegErrors], warnings: r.warnings, skill: r.skill, ...(deleg ? { delegation: { pieces: deleg.pieces, problems: deleg.problems } } : {}) });
}
skillsReadinessRoutes.post("/skills/check", check);
skillsReadinessRoutes.post("/composio/skills/check", check);
