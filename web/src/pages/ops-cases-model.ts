/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-27 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-C2 (doc 55 §5, doc 56 §7, D145-17) — view "⑨ Ca nghiệp vụ": pure rows / KPIs from
// GET /api/ops/case-scoreboard (shape = case-feedback@1 fixture `scoreboard_response` + whatever the route adds). Defensive: the route (S145-B15) is written
// in parallel, so unknown / missing fields fall back instead of breaking. No user text is ever shown; anything phone-like is masked. Every vote counts the
// same whatever the role (D145-17): the per-role rate is a vote-weighted mean of the per-case rates.

export const ROLE_KEYS = ["number_owner", "staff", "admin", "tester"] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];
export const ROLE_LABEL: Record<RoleKey, string> = { number_owner: "Chủ số", staff: "Nhân viên", admin: "Quản trị", tester: "Kiểm thử" };
/** < 5 people ⇒ "ít phiếu", no pass / fail colour (doc 55 §5) */
export const LOW_CONFIDENCE_VOTES = 5;
export const CASE_DAYS_MAX = 30;

export type RoleCell = { votes: number; rate: number | null };
export type CaseRow = { case: string; title: string | null; priority: string | null; votes: number; rate: number | null; low_confidence: boolean; alarm: boolean; by_role: Partial<Record<RoleKey, RoleCell>> };
export type CaseRound = { id: string; name: string };
export type CaseBoard = { days: number; round: string | null; rounds: CaseRound[]; cases: CaseRow[]; ballots: number | null; respondents: number | null; by_role: Partial<Record<RoleKey, RoleCell>> | null };
export type CaseKpis = { ballots: number; respondents: number | null; alarms: number; cases_voted: number; by_role: { role: RoleKey; label: string; votes: number; rate: number | null }[] };
export type RateTone = "grey" | "green" | "amber" | "red";

/** a run of ≥ 8 digits (spaces / dots / dashes between allowed) ⇒ "***": phone numbers, Zalo UIDs, account ids */
const PHONE_LIKE = /\+?\d(?:[\s.-]?\d){7,}/g;
export function maskPhoneLike(s: string): string {
  return s.replace(PHONE_LIKE, "***");
}

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const numOr = (x: unknown, d: number | null): number | null => (typeof x === "number" && Number.isFinite(x) ? x : typeof x === "string" && x.trim() !== "" && Number.isFinite(Number(x)) ? Number(x) : d);
const safeText = (x: unknown, max = 80): string | null => {
  if (typeof x !== "string" || !x.trim()) return null;
  const t = maskPhoneLike(x.replace(/\s+/g, " ").trim());
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
const isRole = (k: string): k is RoleKey => (ROLE_KEYS as readonly string[]).includes(k);

function roleCells(x: unknown): Partial<Record<RoleKey, RoleCell>> {
  const out: Partial<Record<RoleKey, RoleCell>> = {};
  for (const [k, v] of Object.entries(obj(x))) {
    if (!isRole(k)) continue; // unknown roles are not drawn (no free text from the payload)
    const o = obj(v);
    out[k] = { votes: numOr(o.votes, 0) ?? 0, rate: numOr(o.rate, null) };
  }
  return out;
}

/** pure: whatever the route sends ⇒ one board */
export function normalizeCaseBoard(raw: unknown): CaseBoard {
  const top = obj(raw);
  const d = top.data && typeof top.data === "object" && !Array.isArray(top.data) ? obj(top.data) : top;
  const list = Array.isArray(d.cases) ? d.cases : [];
  const cases: CaseRow[] = list
    .map((c): CaseRow | null => {
      const o = obj(c);
      const id = safeText(o.case, 24);
      if (!id) return null;
      const votes = numOr(o.votes, 0) ?? 0;
      return {
        case: id,
        title: safeText(o.title, 80),
        priority: typeof o.priority === "string" && /^P\d$/.test(o.priority) ? o.priority : null,
        votes,
        rate: numOr(o.rate, null),
        low_confidence: typeof o.low_confidence === "boolean" ? o.low_confidence : votes < LOW_CONFIDENCE_VOTES,
        alarm: o.alarm === true,
        by_role: roleCells(o.by_role),
      };
    })
    .filter((x): x is CaseRow => x !== null);
  const rounds = (Array.isArray(d.rounds) ? d.rounds : [])
    .map((r): CaseRound | null => {
      if (typeof r === "string") return safeText(r, 40) ? { id: r, name: safeText(r, 40)! } : null;
      const o = obj(r);
      const id = typeof o.id === "string" && o.id ? o.id : null;
      return id ? { id, name: safeText(o.name ?? o.label, 60) ?? safeText(id, 40)! } : null;
    })
    .filter((x): x is CaseRound => x !== null);
  const roleTop = roleCells(d.by_role);
  return {
    days: Math.min(CASE_DAYS_MAX, Math.max(1, numOr(d.days, CASE_DAYS_MAX) ?? CASE_DAYS_MAX)),
    round: typeof d.round === "string" && d.round ? d.round : null,
    rounds,
    cases,
    ballots: numOr(d.ballots ?? d.total, null),
    respondents: numOr(d.respondents ?? d.people, null),
    by_role: Object.keys(roleTop).length ? roleTop : null,
  };
}

/** pure: rate (0–100) ⇒ tone; few votes or no rate ⇒ grey, never a pass / fail colour */
export function rateTone(rate: number | null, low: boolean): RateTone {
  if (rate === null || low) return "grey";
  return rate >= 85 ? "green" : rate >= 60 ? "amber" : "red";
}

/** pure: per-role mean across cases, each vote weighted the same (D145-17) */
export function roleSplit(cases: CaseRow[]): Record<RoleKey, RoleCell> {
  const out = {} as Record<RoleKey, RoleCell>;
  for (const r of ROLE_KEYS) {
    let votes = 0;
    let sum = 0;
    let rated = 0;
    for (const c of cases) {
      const x = c.by_role[r];
      if (!x || !x.votes) continue;
      votes += x.votes;
      if (x.rate !== null) {
        sum += x.rate * x.votes;
        rated += x.votes;
      }
    }
    out[r] = { votes, rate: rated ? Math.round((10 * sum) / rated) / 10 : null };
  }
  return out;
}

/** pure: the KPI strip — phiếu · người trả lời · ca ⚠ · % theo vai */
export function caseKpis(b: CaseBoard): CaseKpis {
  const split = b.by_role ? { ...roleSplit(b.cases), ...b.by_role } : roleSplit(b.cases);
  return {
    ballots: b.ballots ?? b.cases.reduce((s, c) => s + c.votes, 0),
    respondents: b.respondents,
    alarms: b.cases.filter((c) => c.alarm).length,
    cases_voted: b.cases.filter((c) => c.votes > 0).length,
    by_role: ROLE_KEYS.map((role) => ({ role, label: ROLE_LABEL[role], votes: split[role]?.votes ?? 0, rate: split[role]?.rate ?? null })),
  };
}

/** pure: the table order — ⚠ first, then by case code */
export function caseRows(b: CaseBoard): CaseRow[] {
  return [...b.cases].sort((x, y) => Number(y.alarm) - Number(x.alarm) || x.case.localeCompare(y.case));
}

/** pure: the query string of the route (days capped at 30, empty values dropped) */
export function caseQuery(p: { days?: number; round?: string; tenant?: string }): string {
  const days = Math.min(CASE_DAYS_MAX, Math.max(1, Math.round(p.days ?? CASE_DAYS_MAX)));
  const qs = new URLSearchParams({ days: String(days) });
  if (p.round) qs.set("round", p.round);
  if (p.tenant) qs.set("tenant", p.tenant);
  return `?${qs.toString()}`;
}

/** pure: "91.7%" / "—" */
export function fmtRate(rate: number | null): string {
  return rate === null ? "—" : `${Math.round(rate * 10) / 10}%`;
}
