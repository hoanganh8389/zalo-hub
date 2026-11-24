/**
 * Bizcity Central Brain - skill của lượt chat: K1 khớp + K2 ghim (PHASE-0.101 S102-B2/B3, doc 102 §6.3, R-BCB-14 (g)).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md / LICENSE.
 *
 * Đọc kế hoạch đã dịch của các skill trong gói `skills` (chỉ skill đã duyệt, đã qua readPack: vai + mode). Kế hoạch chỉ dùng khi `body_hash`
 * khớp `hash` của gói (thân chưa đổi từ lúc dịch); gói cũ không có `hash` ⇒ tin theo `version`. Thiếu / cũ ⇒ KHÔNG ghim, và (nền, ≤ 2 skill
 * mỗi lượt, mỗi skill ≤ 1 lần / 10 phút) đọc thân bằng `skills.get` của chính người đang chat rồi xếp hàng dịch — đường cho skill được duyệt
 * ngoài 📘 Skill (MCP `skills.set_status`, nháp harness). Không chờ, không ném, không thêm bước nào vào lượt.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B2/B3 — new file.

import type { AccountConfig } from "../config/account-store.js";
import type { SkillItem } from "../brain-core/packs/pack-items.js";
import { callSiteTool, type SiteToolScope } from "../brain-core/mcp/site-tools.js";
import { interpretMcpResult } from "../agent/tools/mcp-result.js";
import { createLogger } from "../shared/logger.js";
import { skillToolCatalog } from "./skill-catalog.js";
import { requestSkillCompile } from "./skill-compile.js";
import { listUsableSkillPlans, type SkillPlanRow } from "./skill-plan-store.js";
import { matchSkillCandidates, matchSkillPlans, type SkillMatch, type SkillPlan } from "./skill-plan.js"; // [2026-10-22 11:43 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W4 S127-SK1 — + top-3
import { z } from "zod";
import type { SmallLlm } from "../agent/outreach-wording.js";

const log = createLogger("skill-turn");

export const SKILL_REFRESH_PER_TURN = 2;
export const SKILL_REFRESH_GAP_MS = 10 * 60_000;
const tried = new Map<string, number>();

/** Kế hoạch còn đúng với bản skill trong gói? (THUẦN) */
export function planIsFresh(item: Pick<SkillItem, "version" | "hash">, row: Pick<SkillPlanRow, "bodyHash" | "version">): boolean {
  if (item.hash) return item.hash === row.bodyHash;
  return item.version === row.version;
}

export type SkillTurnDeps = {
  listPlans?: typeof listUsableSkillPlans;
  refresh?: (name: string) => void;
};

/**
 * K1: skill ghim cho lượt (hoặc null) + danh sách skill cần dịch lại. THUẦN với deps (test không cần DB).
 */
export async function skillForTurn(input: { tenantId: number; items: readonly SkillItem[]; text: string; /** [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B7 — lịch chạy skill: ghim THEO TÊN, không khớp câu */ pinName?: string }, deps: SkillTurnDeps = {}): Promise<{ match: SkillMatch | null; stale: string[]; /** S127-SK4: a stale skill whose trigger PHRASE matched (its old plan) — not pinned; the turn says it is being rebuilt */ staleHit?: string | null; /** S127-SK1: the top-3 fresh candidates, best first (match = candidates[0]) */ candidates?: SkillMatch[] }> {
  if (input.items.length === 0 || (!input.text.trim() && !input.pinName)) return { match: null, stale: [] };
  const rows = await (deps.listPlans ?? listUsableSkillPlans)(input.tenantId, input.items.map((i) => i.name)).catch(() => [] as SkillPlanRow[]);
  const fresh: SkillPlanRow[] = [];
  const stale: string[] = [];
  for (const it of input.items) {
    const row = rows.find((r) => r.name === it.name);
    if (row?.plan && planIsFresh(it, row)) fresh.push(row);
    else stale.push(it.name);
  }
  if (input.pinName) {
    const row = fresh.find((r) => r.name === input.pinName);
    return { match: row?.plan ? { name: row.name, plan: row.plan, score: 0, strength: "scheduled" } : null, stale: stale.filter((n) => n === input.pinName) };
  }
  // [2026-10-22 11:43 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W4 S127-SK1 — top-3 candidates (G-SK-1); `match` stays #1 so old callers read the same thing
  const candidates = matchSkillCandidates(input.text, fresh.map((r) => r.plan!));
  const match = candidates[0] ?? null;
  // [2026-10-22 05:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S127-SK4 (G-SK-3) — no fresh match: does the sentence hit the OLD plan of a stale skill by its exact trigger phrase?
  // Only "phrase" (a "words" hit would need the checker, and a wrong note is worse than none). Never pinned: the old plan may no longer say what the owner wrote.
  let staleHit: string | null = null;
  if (!match && stale.length) {
    const old = rows.filter((r) => r.plan && stale.includes(r.name)).map((r) => r.plan!);
    const hit = old.length ? matchSkillPlans(input.text, old) : null;
    if (hit?.strength === "phrase") staleHit = hit.name;
  }
  return { match, stale, staleHit, candidates };
}

/**
 * [2026-10-22 11:43 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W4 S127-SK1 (G-SK-1/2, doc 58 §6 ②) — ONE router-model call picks ONE skill or NONE among the top-3
 * candidates by their DESCRIPTION ("what it does and when to use it"), not by shared words. The model is asked only when there is a choice to make: ≥ 2 candidates,
 * or a single "words" hit (which always needed the B1 check). A single exact-phrase hit keeps today's road (pinned, no call).
 * No model / error / unreadable answer ⇒ the CODE fallback = today's behaviour: #1 if it is a "phrase" hit, otherwise nothing (a wrong pin hurts more than a miss).
 */
export const skillChoiceSchema = z.object({ skill: z.string().max(64).nullable() }).strict();
export type SkillChoice = { pick: SkillMatch | null; reason: "confirmed" | "denied" | "no_router_model" | "llm_error" | "unreadable" | "not_needed" | "chooser_off"; by: "model" | "code" };

/**
 * [2026-11-23 06:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K8 (doc 22 K8, R-ASSISTANT-FIRST AF-12: no LLM call before the turn to pick) — the small-model chooser sits behind `SKILL_CHOOSER` (env, way back):
 * `off` (default, also when empty) ⇒ code only: the #1 candidate is pinned when it is an exact trigger-phrase hit, otherwise none (the model can still
 * read a skill itself with `skills.get` inside its own loop) · `on` ⇒ the old chooser. Removed for good through R-REDUCTION-AUDIT after measurement.
 */
export function skillChooserMode(): "on" | "off" {
  return (process.env.SKILL_CHOOSER ?? "off").trim().toLowerCase() === "on" ? "on" : "off";
}

/** pure: does this list need the router model? */
export const skillNeedsChooser = (c: readonly SkillMatch[]): boolean => c.length >= 2 || (c.length === 1 && c[0]!.strength === "words");

export async function chooseSkill(i: { text: string; candidates: readonly SkillMatch[]; descriptionOf: (name: string) => string; llm: SmallLlm | null; /** [2026-11-23 06:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K8 */ off?: boolean }): Promise<SkillChoice> {
  const c = i.candidates.slice(0, 3);
  if (c.length === 0) return { pick: null, reason: "not_needed", by: "code" };
  if (!skillNeedsChooser(c)) return { pick: c[0]!, reason: "not_needed", by: "code" };
  const fallback = (reason: "no_router_model" | "llm_error" | "unreadable" | "chooser_off"): SkillChoice => ({ pick: c[0]!.strength === "phrase" ? c[0]! : null, reason, by: "code" });
  if (i.off) return fallback("chooser_off"); // [2026-11-23 06:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K8 — AF-12: no model call before the turn
  if (!i.llm) return fallback("no_router_model");
  const sys =
    `Bạn là ${SKILL_CONFIRM_MARKER} của trợ lý trên Zalo. Chủ đã duyệt các SKILL (mỗi skill là quy trình làm MỘT loại việc). Dưới đây là tối đa 3 skill ứng viên mà câu của chủ trùng chữ. ` +
    "Đọc MÔ TẢ (skill làm gì, khi nào dùng) và chọn ĐÚNG MỘT skill mà câu này đang nhờ làm — hoặc KHÔNG skill nào nếu chỉ trùng chữ. " +
    'Trả về DUY NHẤT một JSON: {"skill":"<tên skill>"} hoặc {"skill":null}.';
  const blocks = c.map((m, k) => {
    const d = i.descriptionOf(m.name).trim();
    return [
      `${k + 1}. SKILL «${m.name}» (khớp ${m.strength === "phrase" ? "nguyên câu kích hoạt" : "trùng từ"})`,
      d ? `   Mô tả: ${d.slice(0, 600)}` : "",
      m.plan.triggers.length ? `   Câu kích hoạt: ${m.plan.triggers.slice(0, 4).map((t) => `«${t.slice(0, 80)}»`).join(", ")}` : "",
      m.plan.steps.length ? `   Các bước: ${m.plan.steps.slice(0, 5).map((s) => s.say.slice(0, 60)).join(" → ")}` : "",
    ].filter(Boolean).join("\n");
  });
  const user = `ỨNG VIÊN:\n${blocks.join("\n")}\n\nCÂU CỦA CHỦ:\n${i.text.trim().slice(0, 800)}`;
  let raw: string;
  try {
    raw = await i.llm(sys, user, { maxTokens: 300, timeoutMs: 12_000 });
  } catch {
    return fallback("llm_error");
  }
  const j = /\{[\s\S]*?\}/.exec(String(raw ?? ""));
  let parsed: z.infer<typeof skillChoiceSchema> | null = null;
  try {
    const r = j ? skillChoiceSchema.safeParse(JSON.parse(j[0])) : null;
    parsed = r?.success ? r.data : null;
  } catch {
    parsed = null;
  }
  if (!parsed) return fallback("unreadable");
  if (parsed.skill === null) return { pick: null, reason: "denied", by: "model" };
  const pick = c.find((m) => m.name === parsed!.skill!.trim());
  return pick ? { pick, reason: "confirmed", by: "model" } : fallback("unreadable"); // a name outside the list is not an answer
}

/**
 * [2026-10-20 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 B1 — khớp "words" (≥ 2 từ trùng, KHÔNG model) phải được model NHỎ (mục đích router) xác nhận
 * trước khi ghim. Ca thật 2026-10-20 lượt 13199/13200: câu nhờ nghiên cứu dinh dưỡng + viết Word ghim nhầm skill `hoc-tu-vung` vì trùng 2 từ ⇒ skill
 * chặn lớp ý định, thẻ làm rõ, bộ chọn tool và cổng việc nền. Không có model / lỗi / không đọc được ⇒ KHÔNG ghim (skill vẫn nằm trong danh mục của
 * prompt, model tự đọc được khi cần) — ghim sai hại hơn bỏ lỡ. "phrase" (nguyên câu kích hoạt) và "scheduled" (lịch theo tên) không cần xác nhận.
 */
export const SKILL_CONFIRM_MARKER = "BỘ KIỂM SKILL";

export async function confirmSkillMatch(i: { text: string; plan: SkillPlan; description: string; llm: SmallLlm | null }): Promise<{ ok: boolean; reason: "confirmed" | "denied" | "no_router_model" | "llm_error" | "unreadable" }> {
  if (!i.llm) return { ok: false, reason: "no_router_model" };
  const sys =
    `Bạn là ${SKILL_CONFIRM_MARKER} của trợ lý trên Zalo. Chủ đã duyệt một SKILL (quy trình làm một loại việc). Câu của chủ chỉ TRÙNG VÀI TỪ với câu kích hoạt của skill. ` +
    "Hỏi: câu này có đang nhờ làm ĐÚNG loại việc của skill đó không (không phải chỉ trùng chữ)? Trả về DUY NHẤT một JSON: {\"same\":true} hoặc {\"same\":false}.";
  const about = [
    `SKILL «${i.plan.name}»${i.description.trim() ? `: ${i.description.trim().slice(0, 300)}` : ""}`,
    i.plan.triggers.length ? `Câu kích hoạt: ${i.plan.triggers.slice(0, 6).map((t) => `«${t.slice(0, 80)}»`).join(", ")}` : "",
    i.plan.steps.length ? `Các bước: ${i.plan.steps.slice(0, 6).map((s) => s.say.slice(0, 80)).join(" → ")}` : "",
  ].filter(Boolean);
  const user = `${about.join("\n")}\n\nCÂU CỦA CHỦ:\n${i.text.trim().slice(0, 800)}`;
  let raw: string;
  try {
    raw = await i.llm(sys, user, { maxTokens: 300, timeoutMs: 12_000 });
  } catch {
    return { ok: false, reason: "llm_error" };
  }
  const m = /"same"\s*:\s*(true|false)/i.exec(raw);
  if (!m) return { ok: false, reason: "unreadable" };
  return m[1]!.toLowerCase() === "true" ? { ok: true, reason: "confirmed" } : { ok: false, reason: "denied" };
}

/** Nền: đọc thân của skill chưa dịch / đã đổi bằng principal của lượt rồi xếp hàng dịch. Không chờ, không ném. */
export function refreshSkillPlans(tenantId: number, account: AccountConfig, scope: SiteToolScope, items: readonly SkillItem[], names: readonly string[], nowMs = Date.now()): void {
  const todo = names
    .filter((n) => {
      const k = `${tenantId}|${n}`;
      const last = tried.get(k) ?? 0;
      if (nowMs - last < SKILL_REFRESH_GAP_MS) return false;
      tried.set(k, nowMs);
      return true;
    })
    .slice(0, SKILL_REFRESH_PER_TURN);
  if (todo.length === 0) return;
  void (async () => {
    const catalog = await skillToolCatalog(tenantId, account).catch(() => [] as string[]);
    for (const name of todo) {
      const r = interpretMcpResult(await callSiteTool(scope, "skills.get", { name }, { readOnly: true }));
      if (r.kind !== "ok") {
        log.info({ tenantId, skill: name, code: r.kind === "fail" || r.kind === "tool_error" ? r.code : "" }, "không đọc được skill để dịch lại");
        continue;
      }
      const d = r.data as { body_md?: unknown; description?: unknown; version?: unknown };
      const body = typeof d.body_md === "string" ? d.body_md : "";
      if (!body.trim()) continue;
      const item = items.find((i) => i.name === name);
      await requestSkillCompile({ tenantId, accountId: account.id, name, version: Number(d.version) || item?.version || 1, description: String(d.description ?? item?.description ?? ""), body, catalog }).catch(() => null);
    }
  })().catch(() => {});
}

/** test seam */
export function resetSkillTurnState(): void {
  tried.clear();
}
