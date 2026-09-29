import { Hono } from "hono";
import { z } from "zod";
import { BUILTIN_DEFAULT_PERSONA, cellDefaultPersona, readCellSettingPersona, saveCellDefaultPersona } from "../../brain-core/persona/cell-default.js";

/**
 * /api/tenant-persona - PHASE-0.81 A5.3b (D-S81-4, C-9): "Persona mặc định cho tenant chưa cấu hình" ở Cấu hình → Chung.
 * Dùng cho số zalo_hub của tenant CHƯA có bundle Bot Studio (hoặc persona rỗng); bundle tới thì Guru site thay hẳn.
 * Ops console đẩy bản trong platform config thì bản đó thắng - trả `effective_from` để giao diện nói rõ.
 */
const bodySchema = z.object({
  instruction: z.string().max(20_000),
  greeting: z.string().max(2_000).default(""),
  faq: z.array(z.object({ q: z.string().max(2_000), a: z.string().max(8_000) })).max(200).default([]),
});

export const tenantPersonaRoutes = new Hono()
  .get("/", (c) => {
    const local = readCellSettingPersona();
    const eff = cellDefaultPersona();
    return c.json({ value: local ?? BUILTIN_DEFAULT_PERSONA, is_builtin: !local, effective_from: eff.from });
  })
  .put("/", async (c) => {
    const parsed = bodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Dữ liệu không hợp lệ", issues: parsed.error.issues }, 400);
    if (!parsed.data.instruction.trim()) return c.json({ error: "Lời dặn không được để trống" }, 400);
    const prev = readCellSettingPersona();
    const value = await saveCellDefaultPersona({ ...parsed.data, version: (prev?.version ?? 0) + 1 });
    return c.json({ value, is_builtin: false, effective_from: cellDefaultPersona().from });
  });
