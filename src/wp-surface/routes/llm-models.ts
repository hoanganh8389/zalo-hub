import { Hono } from "hono";
import { modelsCatalog } from "../../brain-core/platform/models-catalog.js";
import { fail } from "../errors.js";
import type { WpEnv } from "../middleware.js";

/**
 * PHASE-0.81 A8.5 - `GET /wp/llm/v1/models[?q=&key_id=]` (cell-wide, Bearer cell secret): danh mục model của OpenRouter nền
 * tảng mà cell gọi được, cho bộ chọn "Model theo mục đích" của ops console (B4.4). `key_id` ⇒ thêm `allowed` theo C-1.
 */
export const llmModelsRoutes = new Hono<WpEnv>().get("/llm/v1/models", async (c) => {
  const keyId = Number(c.req.query("key_id") ?? 0);
  const r = await modelsCatalog({ keyId: Number.isInteger(keyId) && keyId > 0 ? keyId : undefined, q: c.req.query("q") ?? "" });
  if (!r.ok) return fail(c, r.status, r.code, r.message, r.hint);
  return c.json({ ok: true, object: "list", provider: r.provider, stale: r.stale, fetched_at: r.fetched_at, count: r.models.length, data: r.models });
});
