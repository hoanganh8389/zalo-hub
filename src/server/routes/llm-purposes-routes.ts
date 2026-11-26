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
import { LLM_PURPOSES, PROVIDER_MODES, cellConfigVersion, cellPurposeSchema, configSource, providerMode, readCellLlmConfig, saveCellLlmConfig } from "../../llm-gateway/cell-llm-config.js";
import { FIRST_EVENT_KEY, TENANT_CONCURRENCY_KEY, firstEventTimeoutMs, tenantConcurrencyCap } from "../../llm-gateway/gateway.js"; // [2026-10-13 09:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C10: chờ sự kiện đầu của nhà cung cấp (giây) cạnh trần đồng thời
import { getPlatformConfig } from "../../brain-core/platform/config-store.js";
import { OPENAI_DEFAULT_PURPOSES, openAiDefaultPurposes } from "../../llm-gateway/openai-defaults.js"; // [2026-11-26 Johnny Chu - Chu Hoàng Anh] bộ mặc định bảng OpenAI
// [2026-11-26 Johnny Chu - Chu Hoàng Anh] khoá API song song cho hai chế độ + nút "Thử" từng mục đích
import { MODE_DEFAULTS, activeModeOf, credentialsView, resolveCredentials, saveCredentials, switchMode } from "../../llm-gateway/llm-profiles.js";
import { runPurposeTest, type PurposeTestDeps } from "../../llm-gateway/purpose-test.js";
import { getPlatformSttSettings, isPlatformSttConfigured } from "../../config/runtime-platform-media-settings.js";
import { getImageSettings, isImageGenConfigured } from "../../config/runtime-image-settings.js";
import { generateImage } from "../../images/image-generation-client.js";
import { transcribeAudio } from "../../voice/stt-client.js";

const SORTS = ["", "price", "throughput", "latency"] as const;

const purposeMap = z.record(z.string().regex(/^[a-z][a-z0-9_]{0,47}$/), cellPurposeSchema).refine((o) => Object.keys(o).length <= 80, "Tối đa 80 mục đích");

const bodySchema = z.object({
  // [2026-11-26 Johnny Chu - Chu Hoàng Anh] hai bộ: `purposes` (OpenRouter) và `openai_purposes` (OpenAI Platform); gửi bộ nào lưu bộ đó, bộ kia giữ nguyên
  purposes: purposeMap.optional(),
  openai_purposes: purposeMap.optional(),
  provider_mode: z.enum(PROVIDER_MODES).optional(),
  sort: z.enum(SORTS).optional(),
  tenant_concurrency: z.number().int().min(1).max(64).optional(),
  first_event_s: z.number().int().min(5).max(300).optional(),
});

/** Mục đích rỗng hoàn toàn = chưa đặt ⇒ không lưu (mục đích lạ rơi về `chat`) */
const isBlank = (p: z.infer<typeof cellPurposeSchema>): boolean => !p.primary.trim() && p.fallback.length === 0 && p.max_tokens === null && p.reasoning === "off" && !p.no_fallback;

/** Danh sách hàng của một bộ mục đích (mọi mục đích lõi + mục đích lạ đang giữ) */
function rowsOf(held: Record<string, unknown>) {
  const ids = [...new Set([...LLM_PURPOSES, ...Object.keys(held)])];
  return ids.map((id) => {
    const p = cellPurposeSchema.parse(held[id] ?? {});
    return { id, primary: p.primary, fallback: p.fallback, no_fallback: p.no_fallback, reasoning: p.reasoning, max_tokens: p.max_tokens, core: (LLM_PURPOSES as readonly string[]).includes(id) };
  });
}

function view() {
  const cfg = getPlatformConfig();
  const cell = readCellLlmConfig();
  // bộ OpenRouter: bản cell nếu đã có, chưa thì bản hiệu lực (C-2 đã kéo) để trang không trống ở lần đầu
  const orHeld = cell ? cell.purposes : (cfg?.purposes ?? {});
  const oaSaved = cell?.openai_purposes ?? {};
  // bảng OpenAI chưa từng lưu ⇒ hiện bộ MẶC ĐỊNH (chưa lưu) để chủ Cell chỉ việc bấm Lưu
  const oaIsDefault = Object.keys(oaSaved).length === 0;
  const oaHeld = oaIsDefault ? OPENAI_DEFAULT_PURPOSES : oaSaved;
  const mode = providerMode();
  const sort = (cfg?.provider_prefs.openrouter as { sort?: unknown } | undefined)?.sort;
  return {
    config_source: configSource(),
    config_version: cellConfigVersion(),
    updated_at: cell?.updated_at ?? "",
    provider_mode: mode,
    profiles: { openrouter: rowsOf(orHeld), openai: rowsOf(oaHeld) },
    openai_is_default: oaIsDefault,
    credentials: { openrouter: credentialsView("openrouter", activeModeOf(mode)), openai: credentialsView("openai", activeModeOf(mode)) },
    defaults: { openai: rowsOf(OPENAI_DEFAULT_PURPOSES) },
    purposes: rowsOf(mode === "openai" ? oaSaved : orHeld), // bộ đang hiệu lực (giữ tương thích bản giao diện cũ)
    sort: typeof sort === "string" && (SORTS as readonly string[]).includes(sort) ? sort : "",
    limits: { tenant_concurrency: tenantConcurrencyCap(), first_event_s: Math.round(firstEventTimeoutMs() / 1000) },
  };
}

const credentialsSchema = z.object({
  mode: z.enum(PROVIDER_MODES),
  base_url: z.string().trim().max(300).regex(/^https?:\/\//i, "Base URL phải bắt đầu bằng http").optional(),
  model: z.string().trim().max(191).optional(),
  api_key: z.string().trim().max(512).optional(),
});

const testSchema = z.object({
  mode: z.enum(PROVIDER_MODES),
  purpose: z.string().regex(/^[a-z][a-z0-9_]{0,47}$/),
  model: z.string().trim().max(191).optional(),
  reasoning: z.enum(["off", "low", "medium", "high"]).optional(),
  confirm: z.boolean().optional(),
});

/** Phụ thuộc thật của nút Thử (test thay bằng bản giả qua `setPurposeTestDepsForTest`) */
const realDeps = (): PurposeTestDeps => ({
  stt: () => {
    const s = getPlatformSttSettings();
    return isPlatformSttConfigured(s) ? { baseUrl: s.baseUrl ?? "", model: s.model ?? "", apiKey: s.apiKey ?? "" } : null;
  },
  transcribe: (audio, name, cfg) => transcribeAudio(audio, name, cfg),
  image: async (model) => {
    const s = getImageSettings();
    if (!isImageGenConfigured(s)) return null;
    const settings = { ...s, model: model.trim() || s.model };
    try {
      const g = await generateImage({ prompt: "a simple red circle on a plain white background", quality: "low" }, settings);
      return { bytes: g.data.byteLength, ext: g.ext, model: settings.model };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  },
});
let testDeps: PurposeTestDeps | undefined;
export function setPurposeTestDepsForTest(d: PurposeTestDeps | undefined): void {
  testDeps = d;
}

export const llmPurposesRoutes = new Hono()
  .get("/", async (c) => {
    await importCellLlmConfigOnce();
    return c.json(view());
  })
  // Khoá / địa chỉ / model mặc định của MỘT chế độ (lưu song song, đổi chế độ không phải nhập lại). Không trả khoá.
  .post("/credentials", async (c) => {
    const parsed = credentialsSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" }, 400);
    const { mode, base_url, model, api_key } = parsed.data;
    await saveCredentials(mode, activeModeOf(providerMode()), { baseUrl: base_url, model, apiKey: api_key });
    return c.json({ ok: true, ...view() });
  })

  // Nút "Thử" của một mục đích: gọi thật một lần bằng khoá của chế độ đang xem (xem purpose-test.ts)
  .post("/test", async (c) => {
    const parsed = testSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" }, 400);
    const { mode, purpose, confirm } = parsed.data;
    const creds = resolveCredentials(mode, activeModeOf(providerMode()));
    const cell = readCellLlmConfig();
    const saved = (mode === "openai" ? cell?.openai_purposes : cell?.purposes)?.[purpose];
    const model = (parsed.data.model ?? "").trim() || saved?.primary?.trim() || creds?.model || MODE_DEFAULTS[mode].model;
    const reasoning = parsed.data.reasoning ?? saved?.reasoning ?? "off";
    const r = await runPurposeTest({ purpose, model, reasoning, creds: creds ? { baseUrl: creds.baseUrl, apiKey: creds.apiKey } : null, confirm: confirm === true }, testDeps ?? realDeps());
    return c.json(r);
  })

  .post("/", async (c) => {
    if (configSource() === "hub") return c.json({ error: "Cell đang ở chế độ config_source = hub (đường lùi) - cấu hình theo mục đích do Hub quyết" }, 409);
    const parsed = bodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" }, 400);
    await importCellLlmConfigOnce();
    // đổi chế độ: nạp khoá / địa chỉ / model của chế độ mới vào cấu hình đang chạy. Chưa có khoá cho chế độ mới ⇒ từ chối, KHÔNG đổi gì (không để khoá hãng này chạy sang địa chỉ hãng kia)
    if (parsed.data.provider_mode && parsed.data.provider_mode !== providerMode()) {
      const sw = await switchMode(activeModeOf(providerMode()), parsed.data.provider_mode);
      if (!sw.ok) return c.json({ error: sw.message, code: sw.code }, 409);
    }
    const held = getPlatformConfig();
    const cell = readCellLlmConfig();
    /** Chuẩn hoá một bộ gửi lên: bỏ hàng trống, giữ trường lạ đã có của hàng đó */
    const clean = (sent: Record<string, z.infer<typeof cellPurposeSchema>>, before: Record<string, unknown>): Record<string, unknown> => {
      const out: Record<string, unknown> = {};
      for (const [id, p] of Object.entries(sent)) {
        if (isBlank(p)) continue;
        out[id] = { ...((before[id] as object | undefined) ?? {}), ...p, primary: p.primary.trim(), fallback: p.fallback.map((f) => f.trim()).filter(Boolean) };
      }
      return out;
    };
    const purposes = parsed.data.purposes ? clean(parsed.data.purposes, cell?.purposes ?? held?.purposes ?? {}) : undefined;
    // đổi sang chế độ OpenAI mà bảng OpenAI chưa từng lưu và không gửi kèm ⇒ gieo bộ mặc định (không để Cell chạy chế độ OpenAI với bảng trống)
    const seedDefaults = parsed.data.provider_mode === "openai" && !parsed.data.openai_purposes && Object.keys(cell?.openai_purposes ?? {}).length === 0;
    const openaiPurposes = parsed.data.openai_purposes ? clean(parsed.data.openai_purposes, cell?.openai_purposes ?? {}) : seedDefaults ? openAiDefaultPurposes() : undefined;
    const prefs = structuredClone(held?.provider_prefs ?? {}) as Record<string, Record<string, unknown>>;
    if (parsed.data.sort !== undefined) {
      const or = { ...(prefs.openrouter ?? {}) };
      if (parsed.data.sort) or.sort = parsed.data.sort;
      else delete or.sort;
      if (Object.keys(or).length > 0) prefs.openrouter = or;
      else delete prefs.openrouter;
    }
    await saveCellLlmConfig({
      // lần đầu chưa có bản cell mà người dùng chỉ gửi bộ OpenAI: nhập bộ OpenRouter từ bản hiệu lực để không mất
      purposes: purposes ?? (cell ? undefined : ((held?.purposes ?? {}) as Record<string, unknown>)),
      openai_purposes: openaiPurposes,
      provider_mode: parsed.data.provider_mode,
      provider_prefs: prefs,
    });
    if (parsed.data.tenant_concurrency !== undefined) await writeSetting(TENANT_CONCURRENCY_KEY, String(parsed.data.tenant_concurrency));
    if (parsed.data.first_event_s !== undefined) await writeSetting(FIRST_EVENT_KEY, String(parsed.data.first_event_s));
    return c.json({ ok: true, ...view() });
  });
