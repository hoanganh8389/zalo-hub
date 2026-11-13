/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 07:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C10 — `/api/llm-purposes`: nhóm Cấu hình "Mô hình theo mục đích" (Q107-44: cell là nơi cấu hình LLM duy nhất)
//
//   GET  /api/llm-purposes   { config_source, config_version, updated_at, purposes[{id,primary,fallback,no_fallback,reasoning,max_tokens}], sort, limits }
//   POST /api/llm-purposes   { purposes: {id: {...}}, sort?: "" | price | throughput | latency, tenant_concurrency?: 1..64 } → lưu, config_version tăng 1
// Quyền: dashboard cell có MỘT mật khẩu quản trị; middleware `/api/*` đã chặn 401. Không trả / nhận khoá.
import { Hono } from "hono";
import { z } from "zod";
import { writeSetting } from "../../config/settings-cache.js";
import { importCellLlmConfigOnce } from "../../llm-gateway/config-import.js";
import { LLM_PURPOSES, cellConfigVersion, cellPurposeSchema, configSource, readCellLlmConfig, saveCellLlmConfig } from "../../llm-gateway/cell-llm-config.js";
import { FIRST_EVENT_KEY, TENANT_CONCURRENCY_KEY, firstEventTimeoutMs, tenantConcurrencyCap } from "../../llm-gateway/gateway.js"; // [2026-10-13 09:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C10: chờ sự kiện đầu của nhà cung cấp (giây) cạnh trần đồng thời
import { getPlatformConfig } from "../../brain-core/platform/config-store.js";

const SORTS = ["", "price", "throughput", "latency"] as const;

const bodySchema = z.object({
  purposes: z.record(z.string().regex(/^[a-z][a-z0-9_]{0,47}$/), cellPurposeSchema).refine((o) => Object.keys(o).length <= 80, "Tối đa 80 mục đích"),
  sort: z.enum(SORTS).optional(),
  tenant_concurrency: z.number().int().min(1).max(64).optional(),
  first_event_s: z.number().int().min(5).max(300).optional(),
});

/** Mục đích rỗng hoàn toàn = chưa đặt ⇒ không lưu (mục đích lạ rơi về `chat`) */
const isBlank = (p: z.infer<typeof cellPurposeSchema>): boolean => !p.primary.trim() && p.fallback.length === 0 && p.max_tokens === null && p.reasoning === "off" && !p.no_fallback;

function view() {
  const cfg = getPlatformConfig();
  const held = cfg?.purposes ?? {};
  const ids = [...new Set([...LLM_PURPOSES, ...Object.keys(held)])];
  const sort = (cfg?.provider_prefs.openrouter as { sort?: unknown } | undefined)?.sort;
  return {
    config_source: configSource(),
    config_version: cellConfigVersion(),
    updated_at: readCellLlmConfig()?.updated_at ?? "",
    purposes: ids.map((id) => {
      const p = cellPurposeSchema.parse(held[id] ?? {});
      return { id, primary: p.primary, fallback: p.fallback, no_fallback: p.no_fallback, reasoning: p.reasoning, max_tokens: p.max_tokens, core: (LLM_PURPOSES as readonly string[]).includes(id) };
    }),
    sort: typeof sort === "string" && (SORTS as readonly string[]).includes(sort) ? sort : "",
    limits: { tenant_concurrency: tenantConcurrencyCap(), first_event_s: Math.round(firstEventTimeoutMs() / 1000) },
  };
}

export const llmPurposesRoutes = new Hono()
  .get("/", async (c) => {
    await importCellLlmConfigOnce();
    return c.json(view());
  })
  .post("/", async (c) => {
    if (configSource() === "hub") return c.json({ error: "Cell đang ở chế độ config_source = hub (đường lùi) - cấu hình theo mục đích do Hub quyết" }, 409);
    const parsed = bodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" }, 400);
    await importCellLlmConfigOnce();
    const held = getPlatformConfig();
    const purposes: Record<string, unknown> = {};
    for (const [id, p] of Object.entries(parsed.data.purposes)) {
      if (isBlank(p)) continue;
      purposes[id] = { ...(held?.purposes[id] ?? {}), ...p, primary: p.primary.trim(), fallback: p.fallback.map((f) => f.trim()).filter(Boolean) };
    }
    const prefs = structuredClone(held?.provider_prefs ?? {}) as Record<string, Record<string, unknown>>;
    if (parsed.data.sort !== undefined) {
      const or = { ...(prefs.openrouter ?? {}) };
      if (parsed.data.sort) or.sort = parsed.data.sort;
      else delete or.sort;
      if (Object.keys(or).length > 0) prefs.openrouter = or;
      else delete prefs.openrouter;
    }
    await saveCellLlmConfig({ purposes, provider_prefs: prefs });
    if (parsed.data.tenant_concurrency !== undefined) await writeSetting(TENANT_CONCURRENCY_KEY, String(parsed.data.tenant_concurrency));
    if (parsed.data.first_event_s !== undefined) await writeSetting(FIRST_EVENT_KEY, String(parsed.data.first_event_s));
    return c.json({ ok: true, ...view() });
  });
