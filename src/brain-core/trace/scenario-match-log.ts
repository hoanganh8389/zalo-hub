/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// @axis twin-agent-axis@1 pack automation
// [2026-10-07 11:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-B3 — nhật ký nhận diện kịch bản (doc 10 D94-14, fixture automation/scenario.match-log.json)
import { createHash } from "node:crypto";
import { getDb } from "../../db/index.js";
import { nowIso } from "../../db/port.js";
import { bizcityNormalizeTerm } from "../../agent/tools/scenario-match.js";
import type { TurnMeta } from "./turn-meta.js";

export const SCENARIO_LOG_DAYS = 7;
export const SCENARIO_LOG_ROWS_PER_ACCOUNT = 500;
export const SCENARIO_LOG_PREVIEW_CHARS = 60;
export const SCENARIO_LOG_MAX_LIMIT = 100;

export type BizcityScenarioOutcome = "ran" | "asked" | "refused_not_configured" | "model_ignored" | "no_match";
export type BizcityScenarioLogRow = {
  at: string;
  role: string;
  text_preview: string;
  text_hash: string;
  top: { slug: string; score: number; strength: string; status: string }[];
  chosen_slug: string;
  would: string;
  outcome: BizcityScenarioOutcome;
};

/** Che số điện thoại (≥ 8 chữ số liền hoặc có dấu cách/chấm) và email trước khi cắt 60 ký tự */
export function bizcityMaskPreview(text: string, max = SCENARIO_LOG_PREVIEW_CHARS): string {
  const masked = String(text ?? "")
    .replace(/\s+/g, " ")
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[email]")
    .replace(/(?:\+?\d[\d .-]{6,}\d)/g, (m) => (m.replace(/\D/g, "").length >= 8 ? "[sđt]" : m))
    .trim();
  return [...masked].slice(0, max).join("");
}

export function bizcityTextHash(text: string): string {
  return createHash("sha256").update(bizcityNormalizeTerm(text)).digest("hex").slice(0, 16);
}

/**
 * Kết cục của lượt từ bằng chứng đã có trong meta: gọi `automation.run_scenario` ok ⇒ ran; dự đoán là hỏi ⇒ asked;
 * khớp kịch bản chưa cấu hình ⇒ refused_not_configured; có gợi ý mà không gọi ⇒ model_ignored; không gợi ý ⇒ no_match.
 */
export function bizcityScenarioOutcomeOf(hint: NonNullable<TurnMeta["scenario_hint"]>, mcpCalls: TurnMeta["mcp_calls"]): { outcome: BizcityScenarioOutcome; chosen: string } {
  const ran = (mcpCalls ?? []).some((c) => c.tool === "automation.run_scenario" && c.ok);
  if (ran) return { outcome: "ran", chosen: hint.matches[0]?.slug ?? "" };
  if (hint.would === "ask_channel" || hint.would === "confirm_channel" || hint.would === "ask_inputs") return { outcome: "asked", chosen: "" };
  if (hint.would === "explain_not_configured") return { outcome: "refused_not_configured", chosen: "" };
  if (hint.matches.length > 0) return { outcome: "model_ignored", chosen: "" };
  return { outcome: "no_match", chosen: "" };
}

/** Ghi một dòng; chỉ gọi khi lượt có gợi ý hoặc có ý định đăng (D94-14). Dọn > 7 ngày và > 500 dòng/số ngay sau khi ghi. */
export async function bizcityLogScenarioMatch(input: { tenantId: number; accountId: string; role: string; text: string; hint: NonNullable<TurnMeta["scenario_hint"]>; mcpCalls?: TurnMeta["mcp_calls"]; now?: Date }): Promise<void> {
  const { outcome, chosen } = bizcityScenarioOutcomeOf(input.hint, input.mcpCalls);
  const at = (input.now ?? new Date()).toISOString();
  const db = getDb();
  await db.run(
    `INSERT INTO scenario_match_log (tenant_id, account_id, at, role, text_preview, text_hash, top, chosen_slug, would, outcome) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [input.tenantId, input.accountId, at, input.role, bizcityMaskPreview(input.text), bizcityTextHash(input.text), JSON.stringify(input.hint.matches.slice(0, 3)), chosen, input.hint.would, outcome],
  );
  const cut = new Date((input.now ?? new Date()).getTime() - SCENARIO_LOG_DAYS * 86_400_000).toISOString();
  await db.run("DELETE FROM scenario_match_log WHERE tenant_id = ? AND account_id = ? AND at < ?", [input.tenantId, input.accountId, cut]);
  const edge = await db.get<{ id: number }>("SELECT id FROM scenario_match_log WHERE tenant_id = ? AND account_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?", [input.tenantId, input.accountId, SCENARIO_LOG_ROWS_PER_ACCOUNT]);
  if (edge) await db.run("DELETE FROM scenario_match_log WHERE tenant_id = ? AND account_id = ? AND id <= ?", [input.tenantId, input.accountId, Number(edge.id)]);
}

export async function bizcityListScenarioMatches(tenantId: number, accountId: string, limit = 50): Promise<BizcityScenarioLogRow[]> {
  const n = Math.min(SCENARIO_LOG_MAX_LIMIT, Math.max(1, Math.floor(limit)));
  const rows = await getDb().all<{ at: string; role: string; text_preview: string; text_hash: string; top: string; chosen_slug: string; would: string; outcome: string }>(
    "SELECT at, role, text_preview, text_hash, top, chosen_slug, would, outcome FROM scenario_match_log WHERE tenant_id = ? AND account_id = ? ORDER BY id DESC LIMIT ?",
    [tenantId, accountId, n],
  );
  return rows.map((r) => {
    let top: BizcityScenarioLogRow["top"] = [];
    try {
      const v = JSON.parse(r.top) as unknown;
      top = Array.isArray(v) ? (v as BizcityScenarioLogRow["top"]) : [];
    } catch {
      top = [];
    }
    return { at: r.at, role: r.role, text_preview: r.text_preview, text_hash: r.text_hash, top, chosen_slug: r.chosen_slug, would: r.would, outcome: r.outcome as BizcityScenarioOutcome };
  });
}

/** Giờ ghi dùng chuẩn của cell (ISO UTC) - để test và trang quản trị so chuỗi được */
export const bizcityScenarioLogNow = nowIso;
