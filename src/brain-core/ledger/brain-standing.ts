/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.108 S108-B3 — số đo thành tích theo DOMAIN của cell (20-REVENUE-PER-NUMBER.md §6, Q108-R5/R7/R8 chủ duyệt 2026-10-13).
//
// Danh hiệu công khai ở bizcity.vn không được dựa trên số của site (DB của site do chủ site nắm). Cell đo từ sổ cái của chính nó (token_ledger, chuỗi băm theo tenant),
// mỗi ngày một lần gửi Hub `brain-standing@1`; HUB mới là nơi cấp nấc + bảng vàng. Cell không biết nấc, không biết bảng xếp hạng, không biết tiền (R-CELL-METER-ONLY).
//
// Luật đếm `cap20_customer_only@1` — GIỐNG HỆT luật của site (R-BRAIN-JOURNEY luật 3), chạy cùng fixture ở hai phía (s108/standing-rules.cases.json):
//   • chỉ lượt của KHÁCH (`actor_role = customer`) và chỉ lời gọi LLM (`entry_kind = llm`); chủ số / nhân viên / tool không cộng;
//   • mỗi (khách, ngày) tối đa 20 lượt (đếm theo `turn_id`, không đếm số bước LLM của một lượt);
//   • "khách" = `contact_ref` khác nhau; ngày = ngày UTC của `occurred_at` (lệch ≤ 7 giờ so với ngày giờ site, không ảnh hưởng số đo 30 ngày).
// Nhóm: `threads.thread_type = 1` (Zalo Group) — cell tự đếm được, không cần chờ trường `thread_kind` trên hàng sổ (Q108-2 vẫn cần cho mốc nhóm của TỪNG trợ lý ở site).
// Không có số điện thoại, contact, nội dung, tiền trong thân gửi.
import { env } from "../../config/env.js";
import { botTimeZone } from "../../config/runtime-tuning-settings.js";
import { getDb } from "../../db/index.js";
import { createLogger } from "../../shared/logger.js";
import { todayKey } from "../../shared/zone-time.js";
import { reputationOf } from "../reputation/rep-ledger.js"; // [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL2 (C-BM4) — sổ uy tín ⇒ trường brain-standing@2
import type { ReputationFields } from "../reputation/rep-points.js";

const log = createLogger("brain-standing");

// [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL2 (doc 35 C-BM4) — @1 ⇒ @2: mỗi tenant CỘNG THÊM reputation_365, form_30, praise_30d, complaints_30d,
// missions_done[] (≤ 60), next_missions[] (≤ 3). Hub mới nhận cả @1 và @2; Hub cũ chỉ nhận @1 ⇒ DEPLOY HUB TRƯỚC (C-BM4). Fixture: s108/brain-standing.v2.json (v1 giữ nguyên).
export const STANDING_CONTRACT = "brain-standing@2";
export const STANDING_RULES = "cap20_customer_only@1";
export const CUSTOMER_DAILY_CAP = 20;
const TIMEOUT_MS = 15_000;
const DAY_MS = 86_400_000;
const STREAK_WINDOW_DAYS = 400; // giữ sổ 400 ngày (ledger-retention)
const GROUP_THREAD_TYPE = 1; // zca-js ThreadType.Group

export type DayGroup = { contact: string; day: string; turns: number };
export type TenantStanding = {
  tenant_id: number;
  key_id: number;
  numbers_total: number;
  numbers_active_7d: number;
  customer_turns_30d: number;
  customers_30d: number;
  groups_active_30d: number;
  tool_calls_ok_30d: number;
  active_streak_days: number;
  first_active_day: string | null;
  metric_rules: typeof STANDING_RULES;
} & ReputationFields; // [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL2 — brain-standing@2 (C-BM4): uy tín 365 ngày, phong độ 30 ngày, khen / chê 30 ngày, nhiệm vụ
export type StandingBody = { contract: typeof STANDING_CONTRACT; cell_id: string; day: string; tenants: TenantStanding[] };

/** [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL2 — tenant chưa có sổ uy tín / tenant 0: mọi trường @2 = 0 / [] (như Hub đọc một thân @1) */
export const EMPTY_REPUTATION: ReputationFields = { reputation_365: 0, form_30: 0, praise_30d: 0, complaints_30d: 0, missions_done: [], next_missions: [] };

/* ───────────── pure rules (shared fixture with the site's PHP) ───────────── */

/** Mỗi (khách, ngày) tối đa `cap` lượt rồi cộng; khách khác nhau = số `contact` khác rỗng có ≥ 1 lượt. */
export function cappedTurns(groups: readonly DayGroup[], cap: number = CUSTOMER_DAILY_CAP): { turns: number; customers: number } {
  let turns = 0;
  const who = new Set<string>();
  for (const g of groups) {
    if (!g.contact || g.turns <= 0) continue;
    turns += Math.min(cap, g.turns);
    who.add(g.contact);
  }
  return { turns, customers: who.size };
}

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Số ngày liền có khách tính ngược từ hôm nay. Hôm nay chưa có khách thì chuỗi vẫn tính từ hôm qua (ngày chưa kết thúc không làm đứt chuỗi) —
 * nhưng hôm qua cũng không có thì chuỗi = 0.
 */
export function streakDays(activeDays: Iterable<string>, today: string): number {
  const set = new Set(activeDays);
  let d = set.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (set.has(d)) {
    n++;
    d = addDays(d, -1);
  }
  return n;
}

/** Thuần: thân gửi Hub. Bỏ tenant 0 (cell không có Hub client) và tenant không có số nào. */
export function buildStandingBody(tenants: readonly TenantStanding[], day: string, cellId = env.CELL_ID): StandingBody | null {
  const list = tenants.filter((t) => t.tenant_id > 0 && t.numbers_total > 0);
  if (list.length === 0) return null;
  return { contract: STANDING_CONTRACT, cell_id: cellId, day, tenants: list };
}

/* ───────────── measurement (DB) ───────────── */

type AllFn = <T>(sql: string, params?: unknown[]) => Promise<T[]>;
const defaultAll: AllFn = (sql, params = []) => getDb().all(sql, params as never[]) as never;

/** Đo toàn bộ tenant tại `now`. `all` tiêm được để test; mặc định đọc DB của cell. */
export async function computeStanding(now: Date = new Date(), all: AllFn = defaultAll): Promise<TenantStanding[]> {
  const iso = (d: Date) => d.toISOString();
  const from30 = iso(new Date(now.getTime() - 30 * DAY_MS));
  const from7 = iso(new Date(now.getTime() - 7 * DAY_MS));
  const fromStreak = iso(new Date(now.getTime() - STREAK_WINDOW_DAYS * DAY_MS));
  const to = iso(now);
  const today = to.slice(0, 10);
  const base = "FROM token_ledger WHERE entry_kind = 'llm' AND actor_role = 'customer'";

  const acc = await all<{ tenant_id: number; n: number }>("SELECT tenant_id, COUNT(*) AS n FROM accounts GROUP BY tenant_id");
  const perDay = await all<{ tenant_id: number; contact_ref: string; d: string; n: number }>(
    `SELECT tenant_id, contact_ref, substr(occurred_at, 1, 10) AS d, COUNT(DISTINCT turn_id) AS n ${base} AND contact_ref IS NOT NULL AND contact_ref <> '' AND occurred_at >= ? AND occurred_at < ? GROUP BY tenant_id, contact_ref, d`,
    [from30, to],
  );
  const active7 = await all<{ tenant_id: number; n: number }>(`SELECT tenant_id, COUNT(DISTINCT account_id) AS n ${base} AND occurred_at >= ? AND occurred_at < ? GROUP BY tenant_id`, [from7, to]);
  const groups = await all<{ tenant_id: number; account_id: string; thread_id: string }>(
    `SELECT DISTINCT l.tenant_id AS tenant_id, l.account_id AS account_id, l.thread_id AS thread_id FROM token_ledger l JOIN threads t ON t.account_id = l.account_id AND t.thread_id = l.thread_id WHERE l.entry_kind = 'llm' AND l.actor_role = 'customer' AND t.thread_type = ? AND l.occurred_at >= ? AND l.occurred_at < ?`,
    [GROUP_THREAD_TYPE, from30, to],
  );
  const tools = await all<{ tenant_id: number; n: number }>("SELECT tenant_id, COUNT(*) AS n FROM token_ledger WHERE entry_kind = 'tool' AND is_error = 0 AND occurred_at >= ? AND occurred_at < ? GROUP BY tenant_id", [from30, to]);
  const days = await all<{ tenant_id: number; d: string }>(`SELECT DISTINCT tenant_id, substr(occurred_at, 1, 10) AS d ${base} AND occurred_at >= ? AND occurred_at < ?`, [fromStreak, to]);

  const ids = new Set<number>();
  for (const r of acc) ids.add(Number(r.tenant_id));
  const byTenant = <T extends { tenant_id: number }>(rows: readonly T[]) => {
    const m = new Map<number, T[]>();
    for (const r of rows) {
      const k = Number(r.tenant_id);
      (m.get(k) ?? m.set(k, []).get(k)!).push(r);
    }
    return m;
  };
  const perDayBy = byTenant(perDay);
  const groupsBy = byTenant(groups);
  const daysBy = byTenant(days);
  const count = (rows: readonly { tenant_id: number; n: number }[]) => new Map(rows.map((r) => [Number(r.tenant_id), Number(r.n)]));
  const accN = count(acc);
  const act7 = count(active7);
  const toolN = count(tools);

  const out: TenantStanding[] = [];
  for (const id of [...ids].sort((a, b) => a - b)) {
    const capped = cappedTurns((perDayBy.get(id) ?? []).map((r) => ({ contact: String(r.contact_ref), day: String(r.d), turns: Number(r.n) })));
    const activeDays = (daysBy.get(id) ?? []).map((r) => String(r.d)).sort();
    out.push({
      tenant_id: id,
      key_id: id,
      numbers_total: accN.get(id) ?? 0,
      numbers_active_7d: act7.get(id) ?? 0,
      customer_turns_30d: capped.turns,
      customers_30d: capped.customers,
      groups_active_30d: new Set((groupsBy.get(id) ?? []).map((g) => `${g.account_id}:${g.thread_id}`)).size,
      tool_calls_ok_30d: toolN.get(id) ?? 0,
      active_streak_days: streakDays(activeDays, today),
      first_active_day: activeDays[0] ?? null,
      metric_rules: STANDING_RULES,
      // [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL2 (C-BM4) — sổ rep.point (audit_log) của tenant; đọc hỏng ⇒ 0 / [] (Hub hiểu như @1)
      ...(id > 0 ? await reputationOf(id, now, botTimeZone(), all).catch(() => EMPTY_REPUTATION) : EMPTY_REPUTATION),
    });
  }
  return out;
}

/* ───────────── push (daily) ───────────── */

export type StandingPushResult = "sent" | "nothing" | "no_hub" | "rejected" | "failed";
type Deps = { fetch?: typeof fetch; baseUrl?: string; cellSecret?: string; now?: () => Date; tenants?: readonly TenantStanding[] };

export function standingUrl(baseUrl = env.HUB_BASE_URL): string {
  return `${baseUrl.replace(/\/+$/, "")}/zalo-hub/brain-standing`;
}

/** Đo và gửi Hub (`day` = ngày BOT_TIMEZONE hôm nay; Hub giữ một hàng / tenant / ngày nên gửi lại không đẻ hàng). Không ném. */
export async function pushStanding(deps: Deps = {}): Promise<StandingPushResult> {
  const secret = deps.cellSecret ?? env.CELL_SECRET;
  const base = deps.baseUrl ?? env.HUB_BASE_URL;
  if (!secret || !base) return "no_hub"; // cell dev không Hub
  try {
    const now = (deps.now ?? (() => new Date()))();
    const tenants = deps.tenants ?? (await computeStanding(now));
    const body = buildStandingBody(tenants, todayKey(botTimeZone(), now));
    if (!body) return "nothing";
    const res = await (deps.fetch ?? globalThis.fetch)(standingUrl(base), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${secret}`, "x-bizcity-cell-id": env.CELL_ID },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status >= 200 && res.status < 300) return "sent";
    if (res.status !== 404) log.warn({ status: res.status }, "Hub từ chối số đo domain (brain-standing@2)");
    return res.status === 404 || res.status >= 500 ? "failed" : "rejected";
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Gửi số đo domain cho Hub lỗi - thử lại ở nhịp sau");
    return "failed";
  }
}

let lastSentDay = "";
/** Nhịp giờ: sau 01:00 BOT_TIMEZONE, mỗi ngày gửi MỘT lần (chỉ đánh dấu khi Hub nhận hoặc không có gì để gửi — thất bại thì giờ sau thử lại). */
export async function standingTick(now: Date = new Date(), push: (d: Deps) => Promise<StandingPushResult> = pushStanding): Promise<StandingPushResult | "skipped"> {
  const tz = botTimeZone();
  const day = todayKey(tz, now);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: tz }).format(now)) % 24;
  if (hour < 1 || lastSentDay === day) return "skipped";
  const r = await push({ now: () => now });
  if (r === "sent" || r === "nothing") lastSentDay = day;
  return r;
}
export function resetStandingTickState(): void {
  lastSentDay = "";
}
