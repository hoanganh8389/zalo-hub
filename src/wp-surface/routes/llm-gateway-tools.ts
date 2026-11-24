/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 07:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B54/B55/B56 — cell-llm@1 W-R3: /wp/llm/v1/{search,video,piapi}/* (theo tenant qua requireTenant)
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { ctxOf } from "../../llm-gateway/gateway.js";
import type { OpResult } from "../../llm-gateway/ops/common.js";
import { runPiapiCreate, runPiapiStatus, type PiapiOp } from "../../llm-gateway/ops/piapi.js";
import { runSearch, type SearchOp } from "../../llm-gateway/ops/search.js";
import { runVideoCreate, runVideoStatus, videoModels } from "../../llm-gateway/ops/video.js";
import type { WpEnv } from "../middleware.js";

type C = Context<WpEnv>;
const ctxFrom = (c: C) => ctxOf((n) => c.req.header(n), c.get("tenant").keyId);
const header = (c: C) => (n: string) => c.req.header(n);
const reply = (c: C, r: OpResult): Response => c.json(r.body as object, r.status as ContentfulStatusCode, r.headers);
const body = (c: C): Promise<unknown> => c.req.json().catch(() => null);

export const llmToolRoutes = new Hono<WpEnv>()
  // search: Tavily (`query` và `search` là cùng một thao tác - Hub giữ alias cũ)
  .post("/llm/v1/search/:op{query|search|extract|crawl}", async (c) => reply(c, await runSearch(c.req.param("op") as SearchOp, await body(c), ctxFrom(c))))
  // video (PiAPI hoặc OpenRouter video) - tạo trả 202 + task_id
  .post("/llm/v1/video/:op{generate|faceswap|kling-vto}", async (c) => reply(c, await runVideoCreate(c.req.param("op") as "generate" | "faceswap" | "kling-vto", await body(c), ctxFrom(c), header(c))))
  .get("/llm/v1/video/status/:task_id", async (c) => reply(c, await runVideoStatus(c.req.param("task_id"), ctxFrom(c))))
  .get("/llm/v1/video/models", (c) => c.json({ success: true, ...videoModels() }))
  // piapi - tạo trả 202 + task_id
  .post("/llm/v1/piapi/:op{faceswap|kling-vto|image-task}", async (c) => reply(c, await runPiapiCreate(c.req.param("op") as PiapiOp, await body(c), ctxFrom(c), header(c))))
  .get("/llm/v1/piapi/status/:task_id", async (c) => reply(c, await runPiapiStatus(c.req.param("task_id"), ctxFrom(c))));
