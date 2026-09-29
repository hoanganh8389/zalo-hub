import { readSetting, writeSetting } from "../../config/settings-cache.js";
import { faqToPersonaSuffix } from "../../wp-surface/config-bundle.js";
import { brainLogger } from "../log.js";
import { defaultPersonaSchema, getPlatformConfig, type DefaultPersona } from "../platform/config-store.js";

const log = brainLogger("persona");

/**
 * A5.3 (D-S81-4, R-GURU-SOURCE R-GS-8a, C-9) - persona mặc định của cell cho số zalo_hub của tenant CHƯA cấu hình
 * (`tenants.config_version = 0`) hoặc agent tenant có persona rỗng. Nguồn theo thứ tự: bản ops console đẩy trong
 * platform config (C-2) → cài đặt chung của cell (`runtime_settings.tenant_default_persona`) → mặc định dựng sẵn.
 * Bundle của site tới ⇒ Guru site thay HẲN (không trộn hai persona). Cổng snapshot C-1 vẫn áp: không quyền ⇒ im.
 */

export const SETTING_KEY = "tenant_default_persona";

/** Mặc định dựng sẵn - cell mới chưa ai nhập gì vẫn trả lời tử tế thay vì persona rỗng */
export const BUILTIN_DEFAULT_PERSONA: DefaultPersona = {
  instruction:
    "Bạn là trợ lý chăm sóc khách hàng của cửa hàng. Xưng \"em\", gọi khách là \"anh/chị\". Trả lời ngắn gọn, lịch sự, bằng tiếng Việt. Không biết chắc thì nói sẽ chuyển nhân viên hỗ trợ; không hứa điều chưa được cửa hàng xác nhận (giá, khuyến mãi, thời gian giao).",
  greeting: "",
  faq: [],
  version: 0,
};

export type CellDefaultSource = "platform" | "cell_setting" | "builtin";

export function readCellSettingPersona(): DefaultPersona | null {
  const raw = readSetting(SETTING_KEY);
  if (!raw) return null;
  try {
    const r = defaultPersonaSchema.safeParse(JSON.parse(raw));
    return r.success ? r.data : null;
  } catch {
    log.warn("tenant_default_persona trong runtime_settings hỏng JSON - bỏ qua");
    return null;
  }
}

export function cellDefaultPersona(): { value: DefaultPersona; from: CellDefaultSource } {
  const pushed = getPlatformConfig()?.tenant_default_persona;
  if (pushed && pushed.instruction.trim()) return { value: pushed, from: "platform" };
  const local = readCellSettingPersona();
  if (local && local.instruction.trim()) return { value: local, from: "cell_setting" };
  return { value: BUILTIN_DEFAULT_PERSONA, from: "builtin" };
}

/** Văn bản persona (instruction + câu chào + FAQ) - cùng khuôn FAQ với bundle để model đọc một kiểu */
export function personaText(p: DefaultPersona): string {
  const faq = p.faq.filter((f) => f.q.trim() && f.a.trim());
  const greeting = p.greeting.trim() ? `\n\nCâu chào khi khách mở đầu cuộc trò chuyện: "${p.greeting.trim()}"` : "";
  return `${p.instruction.trim()}${greeting}${faqToPersonaSuffix(faq)}`;
}

export async function saveCellDefaultPersona(input: unknown): Promise<DefaultPersona> {
  const v = defaultPersonaSchema.parse(input);
  await writeSetting(SETTING_KEY, JSON.stringify(v));
  return v;
}

/**
 * Persona hiệu lực của lượt tenant. `persona` = sau Guru profile/bundle; `guruSource` = nguồn tới lúc này.
 * Tenant 0 (cell-local) không bao giờ đổi.
 */
export function resolveTenantPersona(i: {
  tenantId: number;
  configVersion: number;
  persona: string;
  guruSource: "profile" | "bundle" | "none";
}): { persona: string; source: "profile" | "bundle" | "cell_default" | "none" } {
  if (i.tenantId <= 0) return { persona: i.persona, source: i.guruSource };
  if (i.configVersion > 0 && i.persona.trim()) return { persona: i.persona, source: i.guruSource === "none" ? "bundle" : i.guruSource };
  return { persona: personaText(cellDefaultPersona().value), source: "cell_default" };
}
