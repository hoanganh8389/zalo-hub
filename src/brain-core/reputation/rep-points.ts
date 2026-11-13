/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL2 — sổ thành tích uy tín của tenant (doc 35 C-BM3 bảng điểm `rep.point`, C-BM4; doc 30 BM-8) — tệp mới.
//
// THUẦN (không DB, không env): từ dữ kiện của MỘT tenant ⇒ các dòng `rep.point` ĐẾN HẠN (chưa có khoá trong sổ). Sổ = audit_log action `rep.point`, chỉ ghi thêm,
// chống trùng theo khoá `rep:<tenant>:<kind>:<ref>` (đọc trước khi ghi — rep-ledger.ts). Bảng điểm là HẰNG SỐ ở MỘT nơi (dưới đây).
//   Nhiệm vụ (một lần): connect_zalo · guru_bound · first_10_replies · case_up / case_fix (phiếu case.feedback đầu tiên của ca, có turn_ref, run_kind=user) · case_group A–D
//   KPI (theo ngày, có trần): workday (Guru trả lời ≥ 5 khách) · streak7 (ngày 7/14/21… của chuỗi workday) · tool_ok (+1 / 20 lần, trần 10 / ngày, chỉ ngày đã qua)
//   Chất lượng: praise +1 (trần 30 / ngày / tenant) · complaint −3 (gồm redo, không trần) · case_down_wrong −5 (phiếu down lý do sai_ket_qua)
// Uy tín (reputation_365) = Σ điểm 365 ngày; Phong độ (form_30) = Σ điểm 30 ngày. `missions_done` / `next_missions` của brain-standing@2 cũng tính ở đây.

export const REP_POINT_ACTION = "rep.point";

/** Bảng điểm C-BM3 — MỘT nơi duy nhất (Hub chỉ cộng nhiệm vụ Tầm nhìn từ bậc Brain Master, C-BM4) */
export const REP_POINTS = {
  connect_zalo: 20,
  guru_bound: 20,
  first_10_replies: 20,
  case_up: 20,
  case_fix: 10,
  case_group: 50,
  workday: 2,
  streak7: 10,
  /** +1 cho mỗi TOOL_OK_PER_POINT lời gọi tool thành công trong ngày */
  tool_ok: 1,
  praise: 1,
  complaint: -3,
  case_down_wrong: -5,
} as const;
export type RepKind = keyof typeof REP_POINTS;

export const FIRST_REPLIES_MIN = 10;
export const WORKDAY_MIN_CUSTOMERS = 5;
export const STREAK_STEP = 7;
export const TOOL_OK_PER_POINT = 20;
export const TOOL_OK_DAY_CAP = 10;
export const PRAISE_DAY_CAP = 30;
export const MISSIONS_DONE_MAX = 60;
export const NEXT_MISSIONS_MAX = 3;

/** Nhóm ca hướng dẫn doc 145 (doc 50 §3): A lô 01–08 · B OCR + tag 09–14 · C tìm + gửi 15–23 · D lịch 24–29 · G golden đại lý 33–36 (doc 57; [2026-10-28 11:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 — trước đây ca 33–37 không thuộc nhóm nào nên không được cộng điểm) */
export const CASE_GROUPS: Readonly<Record<"A" | "B" | "C" | "D" | "G", readonly string[]>> = {
  A: range(1, 8),
  B: range(9, 14),
  C: range(15, 23),
  D: range(24, 29),
  G: range(33, 36),
};
/** P1 (doc 50 §3: 27, 30–32) — không thuộc điều kiện "xong trọn nhóm" */
export const P1_CASE_IDS: readonly string[] = ["B145-27", "B145-30", "B145-31", "B145-32", "B145-37"];
/**
 * Ca "sẵn sàng" mặc định = mọi ca P0 của bốn nhóm. Cell không có cờ `requires` của gói case-guide@1 (ở site) ⇒ dùng tập P0;
 * nơi gọi truyền `readyCases` khi biết chính xác hơn.
 */
export const DEFAULT_READY_CASES: readonly string[] = Object.values(CASE_GROUPS).flat().filter((c) => !P1_CASE_IDS.includes(c));
const CASE_GROUP_OF = new Map<string, string>(Object.entries(CASE_GROUPS).flatMap(([g, list]) => list.map((c) => [c, g] as [string, string])));

function range(a: number, b: number): string[] {
  return Array.from({ length: b - a + 1 }, (_, i) => `B145-${String(a + i).padStart(2, "0")}`);
}

export type RepPoint = { k: string; kind: RepKind; ref: string; points: number; day: string; guru_id?: number; case?: string };
/** detail ghi vào audit_log (C-BM3): chỉ mã + số */
export const repDetail = (p: RepPoint): Record<string, unknown> => ({ v: 1, k: p.k, kind: p.kind, ref: p.ref, points: p.points, ...(p.guru_id !== undefined ? { guru_id: p.guru_id } : {}), ...(p.case ? { case: p.case } : {}), day: p.day });

export type CaseVote = { id: number; case: string; verdict: string; turn_ref: string | null; run_kind: string; reasons: readonly string[]; day: string };
export type GuruFeedbackFact = { id: number; kind: "praise" | "complaint" | "redo"; guru_id: number; day: string };
export type DayFact = { day: string; customers: number; tool_ok: number };
export type ExistingPoint = { k: string; kind: string; ref: string; points: number; day: string };

export type RepInputs = {
  tenantId: number;
  /** ngày giờ bot hôm nay (YYYY-MM-DD) */
  today: string;
  /** ≥ 1 số Zalo đã đăng nhập hoặc ≥ 1 kết nối kênh đang bật */
  zaloConnected: boolean;
  /** ≥ 1 kết nối / số có guru_id > 0 */
  guruBound: boolean;
  /** tổng `replies` của mọi Guru, mọi ngày (guru_day_counters) */
  repliesTotal: number;
  /** theo ngày: khách được Guru trả lời (cộng qua số / Guru) + lời gọi tool thành công */
  days: readonly DayFact[];
  caseVotes: readonly CaseVote[];
  guruFeedback: readonly GuruFeedbackFact[];
  /** các dòng rep.point đã có của tenant (đọc trước khi ghi) */
  existing: readonly ExistingPoint[];
  readyCases?: readonly string[];
};

export const repKey = (tenantId: number, kind: string, ref: string): string => `rep:${tenantId}:${kind}:${ref}`;

const DAY_MS = 86_400_000;
export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** THUẦN — các dòng rep.point đến hạn (chưa có khoá), theo thứ tự ghi. Gọi lại với cùng dữ kiện + các dòng vừa ghi ⇒ [] (idempotent). */
export function duePoints(i: RepInputs): RepPoint[] {
  const t = i.tenantId;
  const have = new Set(i.existing.map((e) => e.k));
  const out: RepPoint[] = [];
  const emit = (kind: RepKind, ref: string, points: number, day: string, extra: { guru_id?: number; case?: string } = {}): boolean => {
    const k = repKey(t, kind, ref);
    if (have.has(k) || points === 0) return false;
    have.add(k);
    out.push({ k, kind, ref, points, day, ...extra });
    return true;
  };
  const ready = new Set(i.readyCases ?? DEFAULT_READY_CASES);

  // ── nhiệm vụ khởi động ──
  if (i.zaloConnected) emit("connect_zalo", "once", REP_POINTS.connect_zalo, i.today);
  if (i.guruBound) emit("guru_bound", "once", REP_POINTS.guru_bound, i.today);
  if (i.repliesTotal >= FIRST_REPLIES_MIN) emit("first_10_replies", "once", REP_POINTS.first_10_replies, i.today);

  // ── thẻ hướng dẫn 145: phiếu đầu tiên của mỗi ca (up +20 / fix +10); fix rồi mới up ⇒ case_up bù +10 (ca không bao giờ quá 20) ──
  const votes = [...i.caseVotes].sort((a, b) => a.id - b.id);
  const qualifies = (v: CaseVote) => (v.verdict === "up" || v.verdict === "fix") && !!v.turn_ref && v.run_kind === "user" && CASE_GROUP_OF.has(v.case);
  for (const v of votes) {
    if (!qualifies(v)) continue;
    const upK = repKey(t, "case_up", v.case);
    const fixK = repKey(t, "case_fix", v.case);
    if (have.has(upK)) continue;
    if (v.verdict === "up") emit("case_up", v.case, have.has(fixK) ? REP_POINTS.case_up - REP_POINTS.case_fix : REP_POINTS.case_up, v.day, { case: v.case });
    else if (!have.has(fixK)) emit("case_fix", v.case, REP_POINTS.case_fix, v.day, { case: v.case });
  }
  for (const [g, list] of Object.entries(CASE_GROUPS)) {
    const need = list.filter((c) => ready.has(c));
    if (need.length && need.every((c) => have.has(repKey(t, "case_up", c)))) emit("case_group", g, REP_POINTS.case_group, i.today);
  }
  for (const v of votes) {
    if (v.verdict === "down" && v.run_kind === "user" && v.reasons.includes("sai_ket_qua")) emit("case_down_wrong", String(v.id), REP_POINTS.case_down_wrong, v.day, { case: v.case });
  }

  // ── KPI theo ngày ──
  const days = [...i.days].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.day) && d.day <= i.today).sort((a, b) => a.day.localeCompare(b.day));
  const work = new Set(days.filter((d) => d.customers >= WORKDAY_MIN_CUSTOMERS).map((d) => d.day));
  for (const d of days) {
    if (work.has(d.day)) {
      emit("workday", d.day, REP_POINTS.workday, d.day);
      let n = 0;
      for (let x = d.day; work.has(x); x = addDays(x, -1)) n++;
      if (n % STREAK_STEP === 0) emit("streak7", d.day, REP_POINTS.streak7, d.day);
    }
    // tool_ok chỉ chấm cho ngày ĐÃ QUA (số của hôm nay còn tăng; sổ chỉ ghi thêm, không sửa dòng)
    if (d.day < i.today) emit("tool_ok", d.day, Math.min(TOOL_OK_DAY_CAP, Math.floor(Math.max(0, d.tool_ok) / TOOL_OK_PER_POINT)) * REP_POINTS.tool_ok, d.day);
  }

  // ── khen / chê của khách cho Guru ──
  const praisePerDay = new Map<string, number>();
  for (const e of i.existing) if (e.kind === "praise") praisePerDay.set(e.day, (praisePerDay.get(e.day) ?? 0) + 1);
  for (const f of [...i.guruFeedback].sort((a, b) => a.id - b.id)) {
    if (f.kind === "praise") {
      const n = praisePerDay.get(f.day) ?? 0;
      if (n >= PRAISE_DAY_CAP) continue;
      if (emit("praise", String(f.id), REP_POINTS.praise, f.day, { guru_id: f.guru_id })) praisePerDay.set(f.day, n + 1);
    } else emit("complaint", String(f.id), REP_POINTS.complaint, f.day, { guru_id: f.guru_id });
  }
  return out;
}

export type ReputationFields = {
  reputation_365: number;
  form_30: number;
  praise_30d: number;
  complaints_30d: number;
  missions_done: string[];
  next_missions: string[];
};

/**
 * THUẦN — các trường brain-standing@2 (C-BM4) từ sổ `rep.point` + sự kiện guru.feedback.
 *   missions_done: connect_zalo · guru_bound · first_10_replies · case:<B145-xx> (đã có case_up) · group:<A-D> — ≤ 60
 *   next_missions (≤ 3): ưu tiên ca hướng dẫn chưa xong (nhóm đã làm nhiều nhất trước, rồi theo số ca) — tối đa 2 ca, rồi nhóm của ca đầu,
 *   rồi thêm ca; hết ca ⇒ nhóm còn thiếu ⇒ nhiệm vụ khởi động chưa xong.
 */
export function reputationFields(points: readonly ExistingPoint[], feedback: readonly GuruFeedbackFact[], today: string, readyCases: readonly string[] = DEFAULT_READY_CASES): ReputationFields {
  const from365 = addDays(today, -364);
  const from30 = addDays(today, -29);
  let r365 = 0;
  let f30 = 0;
  for (const p of points) {
    const pts = Math.trunc(Number(p.points)) || 0;
    if (p.day >= from365 && p.day <= today) r365 += pts;
    if (p.day >= from30 && p.day <= today) f30 += pts;
  }
  const recent = feedback.filter((f) => f.day >= from30 && f.day <= today);
  const kinds = new Set(points.map((p) => `${p.kind}:${p.ref}`));
  const done: string[] = [];
  for (const m of ["connect_zalo", "guru_bound", "first_10_replies"] as const) if (kinds.has(`${m}:once`)) done.push(m);
  const casesUp = [...new Set(points.filter((p) => p.kind === "case_up").map((p) => p.ref))].filter((c) => CASE_GROUP_OF.has(c)).sort();
  done.push(...casesUp.map((c) => `case:${c}`));
  const groupsDone = Object.keys(CASE_GROUPS).filter((g) => kinds.has(`case_group:${g}`));
  done.push(...groupsDone.map((g) => `group:${g}`));

  const up = new Set(casesUp);
  const ready = new Set(readyCases);
  const progress = (g: string) => (CASE_GROUPS[g as keyof typeof CASE_GROUPS] ?? []).filter((c) => up.has(c)).length;
  const groupOrder = Object.keys(CASE_GROUPS).sort((a, b) => progress(b) - progress(a) || a.localeCompare(b));
  const todoCases = groupOrder.flatMap((g) => CASE_GROUPS[g as keyof typeof CASE_GROUPS].filter((c) => ready.has(c) && !up.has(c)));
  const next: string[] = [];
  const push = (id: string) => {
    if (next.length < NEXT_MISSIONS_MAX && !next.includes(id)) next.push(id);
  };
  for (const c of todoCases.slice(0, 2)) push(`case:${c}`);
  const firstGroup = todoCases[0] ? CASE_GROUP_OF.get(todoCases[0]) : undefined;
  if (firstGroup && !groupsDone.includes(firstGroup)) push(`group:${firstGroup}`);
  for (const c of todoCases.slice(2)) push(`case:${c}`);
  for (const g of Object.keys(CASE_GROUPS)) if (!groupsDone.includes(g) && CASE_GROUPS[g as keyof typeof CASE_GROUPS].some((c) => ready.has(c))) push(`group:${g}`);
  for (const m of ["connect_zalo", "guru_bound", "first_10_replies"]) if (!done.includes(m)) push(m);

  return {
    reputation_365: r365,
    form_30: f30,
    praise_30d: recent.filter((f) => f.kind === "praise").length,
    complaints_30d: recent.filter((f) => f.kind !== "praise").length,
    missions_done: done.slice(0, MISSIONS_DONE_MAX),
    next_missions: next,
  };
}
