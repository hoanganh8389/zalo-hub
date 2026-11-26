import { z } from "zod";
import { TOOL_DEFINITIONS, TOOL_KEYS } from "../agent/tools/tool-catalog.js";
import { ACCOUNT_PLATFORMS, getAccount, updateAccount, type AccountConfig, type AccountMode, type OfficeHours } from "../config/account-store.js";
import { createAgent, getAgent, tenantAgentId, updateAgent, type FaqItem } from "../config/agent-store.js";
import { getTuning, setAccountTuning } from "../config/runtime-tuning-settings.js";
import { TUNING_DEFS, type TuningKey } from "../config/tuning-definitions.js";
import { REACTION_ICON_KEYS } from "../zalo/reaction-icons.js";
import { listAccountIdsOfTenant } from "../tenant/tenant-registry.js";
import { DELIVERY_TARGETS, advanceConfigVersion, getTenant, setAcceptedPlatforms, setDeliveryTargets } from "../tenant/tenant-store.js";
import { readSetting } from "../config/settings-cache.js";
import { getDb } from "../db/index.js";
import { setBinding } from "../brain-core/knowledge/store.js";
import { scheduleKnowledgeSync } from "../brain-core/knowledge/sync.js";
import { schedulePackSync } from "../brain-core/packs/sync.js";
import { ownerAgentBundleSchema, ownerAgentFromBundle } from "../config/owner-agent-block.js";
import { linkOwnerAgentPersons } from "../config/owner-agent-persons.js";

/**
 * `PUT /wp/config` (1a-6 tối thiểu + 1c-2 đầy đủ) - nhận `config_bundle` (01 §5.5)
 * từ WP qua Hub, ánh xạ vào `agents`/`accounts`/`account_settings` (10 §5).
 *
 * Luật:
 *   - `version` tăng dần theo key (T-7); bundle cũ hơn ⇒ `{ok, ignored:['stale_version']}`.
 *   - Không bí mật trong bundle (D-L12); model phải chạy on-behalf (không có key).
 *   - Khoá không hiểu/không hỗ trợ ⇒ `ignored[]`; giá trị sai ⇒ `warnings[]`;
 *     KHÔNG bao giờ từ chối cả bundle vì một ô lẻ - WP hiện `ignored/warnings`.
 *   - Agent id trong cell = `t<key>:<agent_ref>`; account chỉ gán agent cùng tenant.
 */

const faqSchema = z.object({ q: z.string().max(2000), a: z.string().max(8000) });

const agentSchema = z.object({
  ref: z.string().min(1).max(150),
  name: z.string().max(100).optional(),
  system_prompt: z.string().max(60_000).optional(),
  faq: z.array(faqSchema).max(500).optional(),
  model: z.string().max(191).optional().nullable(),
  reasoning_effort: z.enum(["off", "low", "medium", "high", "xhigh"]).optional().nullable(),
  tools_enabled: z.array(z.string()).optional(),
  tools_disabled: z.array(z.string()).optional(),
  vision_mode: z.string().optional(),
  tts: z.record(z.string(), z.unknown()).optional(),
  stt: z.record(z.string(), z.unknown()).optional(),
  max_steps: z.number().int().min(1).max(30).optional().nullable(),
  // R-GURU-SOURCE (doc 24 GS-6): etag of the Guru profile this copy came from; the cell refetches `GET zalo-hub/guru/{ref}` when it moves.
  guru_version: z.string().max(64).optional(),
  // PHASE-0.81 C-5 (`zalo-hub-bridge/1.1`): notebook gắn với Guru (scope base+notebooks) + version để cell biết phải kéo C-4
  knowledge: z
    .object({
      notebook_ids: z.array(z.number().int().min(1)).max(200).default([]),
      versions: z.record(z.string(), z.string().max(64)).default({}),
    })
    .optional(),
});

const policySchema = z
  .object({
    allowlist_mode: z.string().optional(),
    allowlist_uids: z.array(z.union([z.string(), z.number()])).optional(),
    reply_in_group: z.boolean().optional(),
    passive_listen_in_group: z.boolean().optional(),
    require_mention_in_group: z.boolean().optional(),
    owner_uid: z.union([z.string(), z.number()]).optional(),
    typing_indicator: z.boolean().optional(),
    read_receipts: z.boolean().optional(),
    auto_react: z.boolean().optional(),
    react_icon: z.string().optional(),
    antispam_enabled: z.boolean().optional(),
    antispam_auto_kick: z.boolean().optional(),
  })
  .partial();

const officeHoursSchema = z
  .object({
    enabled: z.boolean().optional(),
    days: z.record(z.string(), z.array(z.tuple([z.string(), z.string()]))).optional(),
    timezone: z.string().optional(),
    pause_on_manual_reply: z.boolean().optional(),
    pause_window_minutes: z.number().int().min(0).max(1440).optional(),
  })
  .partial();

const accountSchema = z.object({
  // 1.1 cho phép số JSON (C-5 ví dụ) - cell luôn giữ id dạng chuỗi
  account_id: z.union([z.string().min(1).max(64), z.number().int().min(1).transform(String)]),
  label: z.string().max(100).optional(),
  owner_user_id: z.union([z.string(), z.number()]).optional(),
  agent_ref: z.string().max(150).optional(),
  policy: policySchema.optional(),
  office_hours: officeHoursSchema.optional(),
  mode: z.enum(["auto", "hybrid", "manual"]).optional(),
  // C-5: site ánh hybrid → manual và ghi nguồn để UI giải thích; cell chỉ nhận, không dùng
  mode_source: z.string().max(32).optional(),
  tuning: z.record(z.string(), z.unknown()).optional(),
  // PHASE-0.87 BC-2 (owner-agent-block@1 §4): khối Owner Agent - tuỳ chọn, bundle cũ không có vẫn áp (số chỉ có lượt khách)
  owner_agent: ownerAgentBundleSchema.optional().nullable(),
});

export const configBundleSchema = z.object({
  // PHASE-0.81 C-5: nhận cả 1.0 và 1.1 (1.1 chỉ thêm trường tuỳ chọn). PHASE-0.87 BC-2: 1.2 = bundle mang `owner_agent` -
  // site gửi 1.2 khi có khối đó, nên cell CŨ (chỉ biết 1.0|1.1) từ chối rõ `invalid_bundle` thay vì âm thầm bỏ qua ⇒ deploy cell trước.
  // [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z10: 1.3 = bundle mang `accepts_platforms` (site nhận được Facebook cá nhân). Chỉ thêm trường.
  contract: z.enum(["zalo-hub-bridge/1.0", "zalo-hub-bridge/1.1", "zalo-hub-bridge/1.2", "zalo-hub-bridge/1.3"]),
  version: z.number().int().min(1),
  key_id: z.number().int().min(1),
  generated_at: z.string().optional(),
  accounts: z.array(accountSchema).max(200).default([]),
  agents: z.array(agentSchema).max(200).default([]),
  tuning: z.record(z.string(), z.unknown()).optional(),
  // PHASE-017 D017-5: nền tảng site ghi được vào hộp thư. Vắng = giữ nguyên lần khai trước; [] = chỉ Zalo.
  accepts_platforms: z.array(z.string().max(32)).max(10).optional(),
  // [2026-11-26 06:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-6 (D018-2): đích phát tin. Vắng = giữ lần khai trước; ["wp"] = tắt Cake; có "cake" ⇒ phát thêm bizcity_touch@1.
  targets: z.array(z.string().max(16)).max(4).optional(),
});

export type ConfigBundle = z.infer<typeof configBundleSchema>;

export type ApplyResult = {
  ok: boolean;
  version_applied: number;
  ignored: string[];
  warnings: string[];
  applied: { agents: string[]; accounts: string[] };
};

/**
 * Tên tool WP (30 §4.2) → key catalog của cell. Chưa có bảng chính thức từ
 * Track C nên nhận trùng tên + vài bí danh; tên lạ ⇒ `ignored`.
 */
const TOOL_ALIASES: Record<string, string> = {
  web: "web_search",
  search: "web_search",
  fetch: "web_fetch",
  datetime: "get_datetime",
  memory: "save_memory",
  schedule: "schedule_task",
  word: "create_word_document",
  excel: "create_excel_file",
  powerpoint: "create_powerpoint_file",
  pptx: "create_powerpoint_file",
  docx: "create_word_document",
  xlsx: "create_excel_file",
  sticker: "send_sticker",
  reaction: "add_reaction",
  image: "create_image",
  voice: "create_voice",
};

export { TENANT_UNAVAILABLE_TOOLS } from "../agent/tools/tenant-tool-policy.js";

function toolKey(name: string): string | null {
  const n = name.trim().toLowerCase();
  if ((TOOL_KEYS as readonly string[]).includes(n)) return n;
  const alias = TOOL_ALIASES[n];
  return alias && (TOOL_KEYS as readonly string[]).includes(alias) ? alias : null;
}

/** [2026-10-12 12:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B6 — cùng ánh xạ tên ⇒ khoá tool cho `policy.guru_tools_off` (tắt cấp Guru) */
/** id chip của sheet "Cài đặt bot" chưa có trong TOOL_ALIASES (doc 85 §1 D100-18: Dạy học tắt video, nhạc, cào MXH, đọc nhóm khác) */
const GURU_TOOL_OFF_ALIASES: Record<string, string> = { video: "create_video", music: "create_music", scrape: "scrape_social_data", social: "scrape_social_data", read_other_threads: "read_thread", threads: "list_threads" };
export const bizcityToolKeyOf = (name: string): string | null => {
  const k = toolKey(name);
  if (k) return k;
  const a = GURU_TOOL_OFF_ALIASES[name.trim().toLowerCase()];
  return a && (TOOL_KEYS as readonly string[]).includes(a) ? a : null;
};

/** Khoá tuning bundle (01 §5.5) → TuningKey + hàm đổi đơn vị */
const TUNING_MAP: Record<string, { key: TuningKey; convert?: (v: number) => number; cellWins?: true; clamp?: true }> = {
  debounce_seconds: { key: "MESSAGE_BATCH_DEBOUNCE_MS", convert: (v) => v * 1000 },
  // PHASE-0.81 quyết định chủ chương trình (01 §11 Q-C5-2, 2026-09-27): cell tôn trọng cài đặt PHÍA CELL - trang Cấu hình
  // của cell đã đặt trần tin chủ động thì bundle không đè; cell chưa đặt ⇒ nhận giá trị Bot Studio, kẹp vào 1-100.
  daily_message_cap: { key: "SCHEDULER_MAX_PROACTIVE_PER_DAY", cellWins: true, clamp: true },
  history_limit: { key: "HISTORY_CONTEXT_LIMIT" },
  history_retention_days: { key: "HISTORY_RETENTION_DAYS" },
  history_char_budget: { key: "LLM_CONTEXT_WINDOW", convert: (v) => Math.round(v / 4) },
  // [2026-10-19 09:06 PM Johnny Chu - Chu Hoàng Anh] lời chủ 19/10: bundle vẫn NHẬN turn_timeout_seconds (hợp đồng + fixture không đổi) nhưng lượt đọc `getCellTuning` ⇒ trần thời gian một lượt CHỈ theo trang Cấu hình của cell (như max_tool_steps, R-AF-15)
  turn_timeout_seconds: { key: "LLM_TURN_TIMEOUT_MS", convert: (v) => v * 1000 },
  // R-AF-15 (owner 2026-10-09): bundle vẫn NHẬN max_tool_steps (hợp đồng + fixture không đổi) nhưng vòng lặp agent đọc `getCellTuning` ⇒ số bước CHỈ theo trang Cấu hình của cell
  max_tool_steps: { key: "LLM_MAX_STEPS" },
  human_delay_ms: { key: "SEND_DELAY_MAX_MS" },
  antispam_threshold: { key: "GROUP_FLOOD_MSG_THRESHOLD" },
  antispam_window_seconds: { key: "GROUP_FLOOD_WINDOW_SECONDS" },
  max_message_parts: { key: "ZALO_MAX_MESSAGE_PARTS" },
  reasoning_effort: { key: "LLM_REASONING_EFFORT" },
  pause_window_minutes: { key: "MANUAL_REPLY_PAUSE_MINUTES" },
};

export function faqToPersonaSuffix(faq: FaqItem[]): string {
  if (faq.length === 0) return "";
  return "\n\n## Câu hỏi thường gặp (trả lời theo đúng nội dung này)\n" + faq.map((f) => `- Hỏi: ${f.q}\n  Đáp: ${f.a}`).join("\n");
}

async function applyTuning(
  accountId: string,
  tenantId: number,
  tuning: Record<string, unknown> | undefined,
  ignored: Set<string>,
  warnings: string[],
): Promise<void> {
  if (!tuning) return;
  for (const [k, raw] of Object.entries(tuning)) {
    const map = TUNING_MAP[k];
    if (!map) {
      ignored.add(`tuning.${k}`);
      continue;
    }
    const def = TUNING_DEFS[map.key]!;
    if (map.cellWins && readSetting(`tuning_${map.key}`) !== undefined) {
      ignored.add(`tuning.${k}:cell_setting_wins`);
      continue;
    }
    if (raw === null) {
      await setAccountTuning(accountId, tenantId, map.key, null);
      continue;
    }
    if (def.kind === "number") {
      const n = Number(raw);
      if (!Number.isFinite(n)) {
        warnings.push(`tuning.${k}: không phải số`);
        continue;
      }
      let v = map.convert ? map.convert(n) : n;
      if (map.clamp && (v < def.min || v > def.max)) {
        const kep = Math.min(def.max, Math.max(def.min, Math.round(v)));
        warnings.push(`tuning.${k}: ${v} ngoài khoảng ${def.min}-${def.max} của cell - dùng ${kep}`);
        v = kep;
      }
      if (v < def.min || v > def.max) {
        warnings.push(`tuning.${k}: ngoài khoảng ${def.min}-${def.max} (${map.key}) - giữ giá trị cell`);
        continue;
      }
      await setAccountTuning(accountId, tenantId, map.key, v);
    } else if (def.kind === "boolean") {
      await setAccountTuning(accountId, tenantId, map.key, Boolean(raw));
    } else if (def.kind === "enum") {
      if (!def.options.includes(String(raw))) {
        warnings.push(`tuning.${k}: chỉ nhận ${def.options.join(", ")}`);
        continue;
      }
      await setAccountTuning(accountId, tenantId, map.key, String(raw));
    } else {
      ignored.add(`tuning.${k}`);
    }
  }
}

export async function applyConfigBundle(keyId: number, bundle: ConfigBundle): Promise<ApplyResult> {
  const ignored = new Set<string>();
  const warnings: string[] = [];
  const applied = { agents: [] as string[], accounts: [] as string[] };

  if (bundle.key_id !== keyId) {
    return { ok: false, version_applied: 0, ignored: [], warnings: ["key_id trong bundle khác tenant của header"], applied };
  }
  const tenant = await getTenant(keyId);
  const current = tenant?.configVersion ?? 0;
  if (bundle.version <= current) {
    return { ok: true, version_applied: current, ignored: ["stale_version"], warnings: [], applied };
  }

  // ── agents ──
  const refsTrongBundle = new Set<string>();
  let coKnowledge = false;
  for (const a of bundle.agents) {
    const id = tenantAgentId(keyId, a.ref);
    refsTrongBundle.add(a.ref);
    const faq = (a.faq ?? []).filter((f) => f.q.trim() && f.a.trim());
    const persona = `${(a.system_prompt ?? "").trim()}${faqToPersonaSuffix(faq)}`;

    let disabledTools: string[] | undefined;
    if (a.tools_enabled || a.tools_disabled) {
      const enabled = new Set<string>();
      for (const n of a.tools_enabled ?? []) {
        const k = toolKey(n);
        if (k) enabled.add(k);
        else ignored.add(`agents.${a.ref}.tools_enabled.${n}`);
      }
      const disabled = new Set<string>();
      // PHASE-0.87: tool của khối Owner Agent (có `mode`) do mode của chủ quyết, không theo danh sách tool của Guru
      // Tool theo ngữ cảnh lượt (mode của chủ/nhân sự, hoặc cổng turnAvailable như notebook_search - BC-16) không do
      // danh sách tool của Guru quyết: mode/scope quyết, nếu không Guru sẽ vô tình tắt sổ ghi chú của chính chủ
      if (a.tools_enabled) for (const d of TOOL_DEFINITIONS) if (!d.mode && !d.turnAvailable && !enabled.has(d.key)) disabled.add(d.key);
      for (const n of a.tools_disabled ?? []) {
        const k = toolKey(n);
        if (k) disabled.add(k);
        else ignored.add(`agents.${a.ref}.tools_disabled.${n}`);
      }
      // create_pdf_file đã bỏ (D-L22) - tên đó có thể còn trong danh sách WP
      disabledTools = [...disabled].filter((k) => (TOOL_KEYS as readonly string[]).includes(k));
    }
    if (a.vision_mode !== undefined) ignored.add(`agents.${a.ref}.vision_mode`);
    if (a.tts !== undefined) ignored.add(`agents.${a.ref}.tts`);
    if (a.stt !== undefined) ignored.add(`agents.${a.ref}.stt`);

    const patch = {
      name: a.name?.trim() || `Guru ${a.ref}`,
      persona,
      faq,
      agentRef: a.ref,
      modelProvider: a.model ? ("openai-compatible" as const) : null,
      modelName: a.model ?? null,
      reasoningEffort: a.reasoning_effort ?? null,
      maxSteps: a.max_steps ?? null,
      ...(disabledTools ? { disabledTools } : {}),
    };
    const existing = await getAgent(id);
    if (!existing) {
      await createAgent({ id, name: patch.name, persona, tenantId: keyId, agentRef: a.ref, faq });
    } else if (existing.tenantId !== keyId) {
      warnings.push(`agents.${a.ref}: id trùng agent của tenant khác - bỏ qua`);
      continue;
    }
    await updateAgent(id, patch);
    // PHASE-0.81 A5.5: binding notebook của Guru này (thiếu = không có notebook ⇒ bỏ binding, sync sẽ xoá bản tại cell)
    await setBinding(keyId, { guruRef: a.ref, notebookIds: a.knowledge?.notebook_ids ?? [], versions: a.knowledge?.versions ?? {} });
    if ((a.knowledge?.notebook_ids.length ?? 0) > 0) coKnowledge = true;
    applied.agents.push(a.ref);
  }

  // PHASE-0.81 S81-S5: Guru mặc định đổi (vd guru:2 → guru:0) thì bundle chỉ còn agent mới; ghim agent theo THREAD (dashboard
  // `setThreadAgentId`) trỏ vào agent tenant KHÔNG còn trong bundle sẽ đè agent của account ⇒ trả lời bằng persona cũ. Gỡ ghim
  // đó (thread rơi về agent của account). Chỉ khi bundle có agent - bundle chỉ chỉnh account (agents rỗng) không đụng ghim.
  if (bundle.agents.length > 0) {
    const conDung = [...refsTrongBundle].map((ref) => tenantAgentId(keyId, ref));
    const r = await getDb().run(
      `UPDATE threads SET agent_id = NULL WHERE tenant_id = ? AND agent_id LIKE ? AND agent_id NOT IN (${conDung.map(() => "?").join(", ")})`,
      [keyId, `${tenantAgentId(keyId, "")}%`, ...conDung],
    );
    if (r.changes > 0) warnings.push(`threads: gỡ ${r.changes} ghim agent không còn trong Bot Studio`);
  }

  // ── accounts ──
  let coOwnerAgent = false;
  const cuaTenant = new Set(listAccountIdsOfTenant(keyId));
  for (const acc of bundle.accounts) {
    if (!cuaTenant.has(acc.account_id)) {
      warnings.push(`accounts.${acc.account_id}: không thuộc tenant - bỏ qua`);
      continue;
    }
    const current = await getAccount(acc.account_id);
    if (!current) continue;
    const patch: Partial<Omit<AccountConfig, "id">> = {};

    if (acc.label?.trim()) patch.label = acc.label.trim();
    if (acc.owner_user_id !== undefined) patch.ownerUserId = String(acc.owner_user_id);

    if (acc.agent_ref) {
      const agentId = tenantAgentId(keyId, acc.agent_ref);
      const ag = await getAgent(agentId);
      if (ag && ag.tenantId === keyId) patch.agentId = agentId;
      else warnings.push(`accounts.${acc.account_id}.agent_ref: agent "${acc.agent_ref}" không có trong tenant`);
    }

    const p = acc.policy;
    if (p) {
      if (p.allowlist_mode !== undefined) {
        if (p.allowlist_mode === "all" || p.allowlist_mode === "list") {
          patch.allowlist = { mode: p.allowlist_mode, userIds: (p.allowlist_uids ?? current.allowlist.userIds).map(String) };
        } else {
          // `contacts_only` cần danh bạ CRM - chưa có ở cell (01 §5.5) ⇒ ignored, giữ nguyên
          ignored.add(`accounts.${acc.account_id}.policy.allowlist_mode:${p.allowlist_mode}`);
        }
      } else if (p.allowlist_uids !== undefined) {
        patch.allowlist = { mode: current.allowlist.mode, userIds: p.allowlist_uids.map(String) };
      }
      if (p.reply_in_group !== undefined) patch.respondToGroups = p.reply_in_group;
      if (p.passive_listen_in_group !== undefined) patch.groupPassiveListen = p.passive_listen_in_group;
      // [2026-10-15 Johnny Chu - Chu Hoàng Anh] @nhắc tên trong nhóm là chính sách của CELL: client gửi gì cũng không đổi được (xem groupMentionRequired)
      if (p.require_mention_in_group === false) ignored.add(`accounts.${acc.account_id}.policy.require_mention_in_group`);
      if (p.owner_uid !== undefined) patch.ownerUserId = String(p.owner_uid);
      if (p.typing_indicator !== undefined) patch.typingIndicatorEnabled = p.typing_indicator;
      if (p.auto_react !== undefined) patch.autoReactEnabled = p.auto_react;
      if (p.react_icon !== undefined) {
        if ((REACTION_ICON_KEYS as readonly string[]).includes(p.react_icon)) patch.autoReactIcon = p.react_icon;
        else warnings.push(`accounts.${acc.account_id}.policy.react_icon: "${p.react_icon}" không hợp lệ`);
      }
      if (p.antispam_auto_kick !== undefined) patch.autoKickFloodEnabled = p.antispam_auto_kick;
      if (p.read_receipts !== undefined) ignored.add(`accounts.${acc.account_id}.policy.read_receipts`);
      if (p.antispam_enabled !== undefined) ignored.add(`accounts.${acc.account_id}.policy.antispam_enabled`);
    }

    if (acc.office_hours) {
      const oh = acc.office_hours;
      if (oh.enabled === false) {
        // PHASE-0.81 A5.1 (S81-S2): TẮT giờ trực phải xoá giờ đang giữ - trước đây `enabled:false` không kèm `days`
        // vẫn giữ lịch cũ nên bot tiếp tục im "ngoài giờ" dù Bot Studio đã tắt
        patch.officeHours = null;
      } else if (oh.days || oh.enabled === true) {
        const officeHours: OfficeHours = {
          enabled: oh.enabled ?? Boolean(oh.days && Object.keys(oh.days).length > 0),
          days: oh.days ?? current.officeHours?.days ?? {},
          timezone: oh.timezone,
        };
        patch.officeHours = officeHours;
      }
      // thiếu cả `enabled` lẫn `days` (bundle 1.0 chỉ gửi pause_*) ⇒ giữ nguyên giờ trực
      if (oh.pause_on_manual_reply !== undefined) patch.pauseOnManualReply = oh.pause_on_manual_reply;
      if (oh.pause_window_minutes !== undefined) {
        await setAccountTuning(acc.account_id, keyId, "MANUAL_REPLY_PAUSE_MINUTES", oh.pause_window_minutes);
      }
    }

    // [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 D017-7 — P1 không có AI tự trả lời trên Facebook: bundle không bật được mode khác manual cho nick FB
    if (current.platform === "facebook_personal" && acc.mode && acc.mode !== "manual") {
      ignored.add(`accounts.${acc.account_id}.mode:facebook_personal_manual_only`);
    } else if (acc.mode === "hybrid") {
      // PHASE-0.81 D-S81-3 (A5.2): "Chỉ gợi ý" chưa có đường nháp-về-CRM trên cell ⇒ lưu manual (fail closed), báo lại
      patch.mode = "manual";
      if (!warnings.includes("hybrid_mapped_manual")) warnings.push("hybrid_mapped_manual");
    } else if (acc.mode) patch.mode = acc.mode as AccountMode;

    if (acc.owner_agent !== undefined) {
      if (acc.owner_agent === null) patch.ownerAgent = null;
      else {
        const { block, ignoredModes, ignoredStaff, warnings: oaWarnings } = ownerAgentFromBundle(acc.owner_agent);
        // [2026-11-21 02:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.156 HOTFIX — no groups[] in the bundle = the site could not read them (not "none"): keep the
        // stored group-secretary settings, so the secretary keeps working and no "dừng nhiệm vụ" wave goes out (case 2026-11-21 13:55).
        const keptGroups = block.groups === undefined ? current.ownerAgent?.groups : undefined;
        if (keptGroups?.length) warnings.push(`accounts.${acc.account_id}.owner_agent: thiếu groups - giữ ${keptGroups.length} cài đặt thư ký nhóm đã lưu`);
        patch.ownerAgent = keptGroups?.length ? { ...block, groups: keptGroups } : block;
        for (const m of ignoredModes) ignored.add(m === "principal.user_hash" ? `accounts.${acc.account_id}.owner_agent.principal.user_hash` : `accounts.${acc.account_id}.owner_agent.modes.${m}`);
        // W2-8: dòng staff hỏng/trùng ⇒ chỉ báo chỉ số dòng (không UID/hash); > 20 ⇒ cảnh báo, giữ 20 người đầu
        for (const s of ignoredStaff) ignored.add(`accounts.${acc.account_id}.owner_agent.${s}`);
        for (const w of oaWarnings) warnings.push(`accounts.${acc.account_id}.${w}`);
        if (block.enabled && block.principal && !(patch.ownerUserId ?? current.ownerUserId).trim()) {
          // Không log UID/hash - chỉ báo thiếu ô "UID chủ tài khoản": không ai là chủ (fail closed)
          warnings.push(`accounts.${acc.account_id}.owner_agent: thiếu policy.owner_uid - chưa có lượt chủ`);
        }
      }
      coOwnerAgent = true;
    }

    await updateAccount(acc.account_id, patch);
    // [2026-10-19 11:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 B10 (D124-13) — chủ bật / tắt "Theo dõi nhóm" trên WEB ⇒ một tin báo vào nhóm (lệnh chat đã tự báo ⇒ bỏ qua). Nền, không chặn áp cấu hình.
    if (patch.ownerAgent !== undefined) {
      const prevGroups = current.ownerAgent?.groups;
      const nextGroups = patch.ownerAgent?.groups;
      const accountId = acc.account_id;
      void (async () => {
        const { announceWebFollowChanges } = await import("../agent/group-secretary/web-follow-notice.js");
        const { getRunningAccountApi } = await import("../zalo/account-manager.js");
        await announceWebFollowChanges(accountId, prevGroups, nextGroups, { api: getRunningAccountApi(accountId) });
      })().catch(() => undefined);
    }
    // PHASE-0.90 S90-Z3 (R-CID-6a): owner/staff with a projected person ⇒ their channel rows join that person
    if (patch.ownerAgent) {
      const persons = await linkOwnerAgentPersons(acc.account_id, patch.ownerUserId ?? current.ownerUserId, patch.ownerAgent);
      if (persons.skipped > 0 && persons.linked === 0 && patch.ownerAgent.principal?.personId) {
        warnings.push(`accounts.${acc.account_id}.owner_agent: có person_id nhưng UID chủ chưa xác minh - chưa nối Zalo với web`);
      }
    }
    await applyTuning(acc.account_id, keyId, { ...(bundle.tuning ?? {}), ...(acc.tuning ?? {}) }, ignored, warnings);
    applied.accounts.push(acc.account_id);
  }

  // tuning cấp bundle mà không có account nào ⇒ vẫn báo khoá lạ
  if (bundle.tuning && bundle.accounts.length === 0) {
    for (const k of Object.keys(bundle.tuning)) if (!TUNING_MAP[k]) ignored.add(`tuning.${k}`);
  }

  // Hợp đồng phản hồi (fixture config_bundle) giữ nguyên dòng cảnh báo này; giá trị KHÔNG còn dùng cho lượt (getCellTuning, lời chủ 19/10)
  if (bundle.tuning && Object.keys(bundle.tuning).some((k) => TUNING_MAP[k]?.key === "LLM_TURN_TIMEOUT_MS")) {
    if (Number(bundle.tuning.turn_timeout_seconds) * 1000 <= getTuning("IMAGE_GEN_TIMEOUT_MS")) {
      warnings.push("tuning.turn_timeout_seconds thấp hơn trần vẽ ảnh của cell - tool vẽ ảnh đã tắt cho tenant nên không ảnh hưởng");
    }
  }

  if (bundle.accepts_platforms) {
    const biet = bundle.accepts_platforms.filter((p) => (ACCOUNT_PLATFORMS as readonly string[]).includes(p));
    for (const p of bundle.accepts_platforms) if (!biet.includes(p)) ignored.add(`accepts_platforms:${p}`);
    await setAcceptedPlatforms(keyId, biet);
  }

  if (bundle.targets) {
    const biet = bundle.targets.filter((t) => (DELIVERY_TARGETS as readonly string[]).includes(t));
    for (const t of bundle.targets) if (!biet.includes(t)) ignored.add(`targets:${t}`);
    await setDeliveryTargets(keyId, biet);
  }

  await advanceConfigVersion(keyId, bundle.version);
  // PHASE-0.81 A6.3: có notebook ⇒ kéo C-4 ngay sau khi áp (nền, debounce); không có ⇒ vẫn chạy để xoá bản đã bỏ gắn
  if (coKnowledge || bundle.agents.length > 0) scheduleKnowledgeSync(keyId);
  // PHASE-0.87 BC-3: khối owner_agent đổi ⇒ kéo (hoặc dọn) gói chiếu của tenant, nền + debounce
  if (coOwnerAgent) schedulePackSync(keyId);
  return { ok: true, version_applied: bundle.version, ignored: [...ignored].sort(), warnings, applied };
}
