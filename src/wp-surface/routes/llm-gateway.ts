/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 07:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B40/B41/B42 — cell-llm@1: /wp/llm/v1/{capabilities,chat/completions,embeddings}
import { Hono } from "hono";
import { env } from "../../config/env.js";
import { importCellLlmConfigOnce } from "../../llm-gateway/config-import.js";
import { capabilitiesBody, ctxOf, runJson, validateChat, validateEmbeddings } from "../../llm-gateway/gateway.js";
import { errorResponse, runStream } from "../../llm-gateway/stream.js";
import { withR2Capabilities } from "../../llm-gateway/ops/capabilities.js"; // [2026-10-13 07:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B50..B53
import { withR3Capabilities } from "../../llm-gateway/ops/r3-capabilities.js"; // [2026-10-13 07:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B54..B56
import { withR4Capabilities } from "../../llm-gateway/ops/astro/r4-capabilities.js"; // [2026-10-13 09:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B60
import { withR5Capabilities } from "../../llm-gateway/ops/r5-capabilities.js"; // [2026-10-14 12:13 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-X3
import type { WpEnv } from "../middleware.js";

/** `GET /wp/llm/v1/capabilities` - cell-wide (Bearer cell secret, không tenant), rẻ, không gọi nhà cung cấp; Hub đệm 60 s */
export const llmCapabilitiesRoutes = new Hono<WpEnv>().get("/llm/v1/capabilities", async (c) => {
  await importCellLlmConfigOnce();
  return c.json(withR5Capabilities(withR4Capabilities(withR3Capabilities(withR2Capabilities(capabilitiesBody(env.CELL_ID)))))); // [2026-10-13 09:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B60 — + vùng astrology (additive, ops.astrology) // [2026-10-13 07:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B50..B53 — thêm vùng W-R2 (additive); + W-R3 search · video · piapi (S107-B54..B56)
});

/** Theo tenant (`X-BizCity-Key-Id`, qua requireTenant): chat (JSON + SSE) và embeddings */
export const llmGatewayRoutes = new Hono<WpEnv>()
  .post("/llm/v1/chat/completions", async (c) => {
    const ctx = ctxOf((n) => c.req.header(n), c.get("tenant").keyId);
    let body: Record<string, unknown>;
    try {
      body = validateChat(await c.req.json().catch(() => null));
    } catch (err) {
      return errorResponse(err, ctx);
    }
    if (body.stream === true) return runStream(body, ctx);
    const r = await runJson("chat", body, ctx);
    return c.json(r.body as object, r.status as 200, r.headers);
  })
  .post("/llm/v1/embeddings", async (c) => {
    const ctx = ctxOf((n) => c.req.header(n), c.get("tenant").keyId);
    let body: Record<string, unknown>;
    try {
      body = validateEmbeddings(await c.req.json().catch(() => null));
    } catch (err) {
      return errorResponse(err, ctx);
    }
    const r = await runJson("embeddings", body, ctx);
    return c.json(r.body as object, r.status as 200, r.headers);
  });
