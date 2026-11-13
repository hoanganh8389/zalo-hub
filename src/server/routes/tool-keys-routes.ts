import { Hono } from "hono";
import { buildToolKeysOverview } from "../../llm-gateway/ops/tool-keys-overview.js";

// [2026-10-13 09:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C13 — `/api/tool-keys`: bảng tổng quan khoá công cụ (chỉ đọc, không bí mật, 4 ký tự cuối)
export const toolKeysRoutes = new Hono().get("/", (c) => c.json({ rows: buildToolKeysOverview() }));
