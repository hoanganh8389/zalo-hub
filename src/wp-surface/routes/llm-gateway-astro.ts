/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 09:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B60 — cell-llm@1 W-R4: /wp/llm/v1/astrology/* (theo tenant qua requireTenant). Mỗi op trong ASTRO_OPS tự có route.
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { ctxOf } from "../../llm-gateway/gateway.js";
import { opsCtxOf } from "../../llm-gateway/ops/common.js";
import { ASTRO_OPS, runAstro, type AstroOpDef } from "../../llm-gateway/ops/astro/gateway.js";
import type { WpEnv } from "../middleware.js";

type C = Context<WpEnv>;

/** Theo tenant (`X-BizCity-Key-Id`). Lỗi `{error:{code,message,hint?,retry_after_s?}}`; xem fixture cell-llm.astrology.json cho ánh xạ fail-open của Hub. */
export const llmAstroRoutes = new Hono<WpEnv>();

async function handle(c: C, def: AstroOpDef): Promise<Response> {
  const header = (n: string): string | undefined => c.req.header(n);
  const ctx = opsCtxOf(ctxOf(header, c.get("tenant").keyId), header);
  const body = c.req.method === "GET" ? null : await c.req.json().catch(() => null);
  const r = await runAstro(def, body, c.req.query(), ctx, header);
  return c.json(r.body as object, r.status as ContentfulStatusCode, r.headers);
}

for (const def of ASTRO_OPS) {
  const path = `/llm/v1/astrology/${def.path}`;
  if (def.method !== "GET") llmAstroRoutes.post(path, (c) => handle(c, def));
  if (def.method !== "POST") llmAstroRoutes.get(path, (c) => handle(c, def));
}
