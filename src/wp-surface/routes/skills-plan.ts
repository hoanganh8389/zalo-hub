/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// @axis twin-agent-axis@1 surface skill-plan
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B9/B10 — "dặn trợ lý" ⇒ cell hiểu (doc 102 §6.9, D102-8), qua Hub relay:
//   POST /wp/skills/understand {account_id, name, version, description, body}  ⇒ xếp hàng dịch (không chờ model) ⇒ {status: ready|queued}
//   GET  /wp/skills/plan?account_id=&name=                                     ⇒ kế hoạch + lời thường cho khung "Trợ lý hiểu thế này"
// Site chỉ gửi thân skill chủ vừa lưu; cell dịch và giữ BỘ ĐỆM (skill_plans), không ghi gì ngược về site. Không log thân skill.
import { Hono } from "hono";
import { z } from "zod";
import { skillToolCatalog } from "../../skills/skill-catalog.js";
import { requestSkillCompile, skillCompileBudgetLeft, skillCompileQueued } from "../../skills/skill-compile.js";
import { getSkillPlan } from "../../skills/skill-plan-store.js";
import { skillPlanSummaryVi, SKILL_BODY_MAX } from "../../skills/skill-plan.js";
import { fail } from "../errors.js";
import { accountOfTenant, logWp, notFoundAccount, type WpEnv } from "../middleware.js";

const NAME_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;

const understandBody = z.object({
  account_id: z.union([z.string().min(1).max(64), z.number().int().min(1).transform(String)]),
  name: z.string().regex(NAME_RE),
  version: z.coerce.number().int().min(1).max(100_000).default(1),
  description: z.string().max(600).default(""),
  body: z.string().min(1).max(SKILL_BODY_MAX + 2048),
});

export const skillsPlanRoutes = new Hono<WpEnv>()
  .post("/skills/understand", async (c) => {
    const parsed = understandBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return fail(c, 400, "invalid_param", "Yêu cầu dịch skill không hợp lệ", "Gửi {account_id, name (chữ thường, số, gạch nối), version, description, body ≤ 8 KB}.");
    const b = parsed.data;
    const acc = await accountOfTenant(c, b.account_id);
    if (!acc) return notFoundAccount(c);
    const keyId = c.get("tenant").keyId;
    const r = await requestSkillCompile({ tenantId: keyId, accountId: acc.id, name: b.name, version: b.version, description: b.description, body: b.body, catalog: await skillToolCatalog(keyId, acc) });
    logWp(c, "skills.understand", { status: r.status, budget_left: skillCompileBudgetLeft(keyId) });
    return c.json({ ok: true, name: b.name, status: r.status, body_hash: r.bodyHash, budget_left: skillCompileBudgetLeft(keyId) });
  })
  .get("/skills/plan", async (c) => {
    const accountId = (c.req.query("account_id") ?? "").trim();
    const name = (c.req.query("name") ?? "").trim();
    if (!accountId || !NAME_RE.test(name)) return fail(c, 400, "invalid_param", "Thiếu account_id hoặc tên skill", "Gửi account_id và name của skill.");
    const acc = await accountOfTenant(c, accountId);
    if (!acc) return notFoundAccount(c);
    const keyId = c.get("tenant").keyId;
    const row = await getSkillPlan(keyId, name);
    const queued = skillCompileQueued(keyId, name);
    if (!row && !queued) return c.json({ ok: true, name, status: "none", plan: null, summary: [] });
    const status = queued && (!row || row.bodyHash === queued || row.status === "queued") ? "queued" : (row?.status ?? "queued");
    logWp(c, "skills.plan", { status, has_plan: !!row?.plan });
    return c.json({
      ok: true,
      name,
      status,
      body_hash: row?.bodyHash ?? queued ?? "",
      compiled_at: row?.compiledAt ?? null,
      by: row?.plan?.by ?? null,
      error_code: row?.errorCode ?? "",
      plan: row?.plan ?? null,
      summary: row?.plan ? skillPlanSummaryVi(row.plan) : [],
    });
  });
