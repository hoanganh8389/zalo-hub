/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 12:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.135 C-1 (doc 20 §3) — right-first-time@1: "đúng ngay lượt đầu", one row per REQUEST, computed by code from what is already stored
// (messages: the request, the reply, the person's next message · agent_turns: steps + meta.door). No model call, no question to the person (anti-gaming rule of doc 20 §3).
// Pure: the caller loads the rows (scripts/baseline-0135.sh reads them read-only in the container and imports this file from dist).

export type RftKind = "document" | "research" | "ledger" | "reminder" | "lookup" | "other";
export type RftFollowup = "none" | "correction" | "redo" | "thumbs_down" | "more_info";
/** L0 = answered from the Turn Context (no tool) · L1-L2 = a tool in the turn (builtin or MCP: not told apart from the turn row) · job = the planner door opened */
export type RftRung = "L0" | "L1-L2" | "job";

export type RftMessage = { id: number; account_id: string; thread_id: string; role: string; sender_id: string | null; content: string; created_at: string };
export type RftTurn = { account_id: string; thread_id: string; created_at: string; steps: number; meta: unknown };
export type RftRow = {
  request_ref: string; kind: RftKind; rung: RftRung; asked_before_result: boolean; result_in_first_turn: boolean; followup: RftFollowup; right_first_time: boolean;
};

/** The person's next message counts as a follow-up of the reply only inside this window; later ⇒ a new request. */
export const RFT_FOLLOWUP_WINDOW_MS = 30 * 60 * 1000;

/** lower case, no Vietnamese marks, đ ⇒ d: one keyword list matches "hợp đồng", "hop dong" and "HỢP ĐỒNG" */
export function foldVi(s: string): string {
  return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[đĐ]/g, "d").toLowerCase();
}

const w = (body: string) => new RegExp(`(^|[^a-z0-9])(${body})(?=$|[^a-z0-9])`);

// fixed keyword lists (doc 20 §3: "phân loại bằng mã + từ khoá cố định"); order = priority
const KIND_RULES: Array<[RftKind, RegExp]> = [
  ["reminder", w("nhac|hen gio|dat lich|lich hen|bao thuc|nhac viec")],
  ["ledger", w("so thu chi|thu chi|chi tieu|cong no|so quy|so ban hang|doanh thu|ghi so|vao so|tien no")],
  ["document", w("hop dong|soan|van ban|bao gia|cong van|bien ban|word|docx|pdf|tai lieu|file|mau don|don xin")],
  ["research", w("nghien cuu|tra cuu|tim hieu|phan tich|bao cao thi truong|so sanh|tong hop thong tin")],
  ["lookup", w("tim|o dau|bao nhieu|khi nao|xem lai|danh sach|liet ke|con khong|da gui chua|la gi")],
];

export function kindOf(request: string): RftKind {
  const t = foldVi(request);
  for (const [k, re] of KIND_RULES) if (re.test(t)) return k;
  return "other";
}

const FOLLOWUP_RULES: Array<[Exclude<RftFollowup, "none">, RegExp]> = [
  ["thumbs_down", /👎|(^|[^a-z0-9])(te qua|do qua|vo dung|chan qua|khong on|kem qua|chang ra gi)(?=$|[^a-z0-9])/],
  ["redo", w("lam lai|gui lai|thu lai|viet lai|soan lai|tao lai|xuat lai|chay lai|lai di")],
  ["correction", w("sai(?! ?gon)|sai roi|khong phai|ko phai|k phai|nham|chua dung|khong dung|ko dung|sua lai|y (anh|em|toi|minh|chi) la|khong can cai do")],
  ["more_info", w("chi tiet hon|cu the hon|ro hon|day du hon|dai hon|bo sung|con thieu|thieu|them chi tiet")],
];

/** The person's next message (inside the window), classified by fixed keywords. No next message, or a new request ⇒ "none". */
export function followupOf(next: string | null | undefined): RftFollowup {
  if (next == null) return "none";
  const t = foldVi(next);
  for (const [k, re] of FOLLOWUP_RULES) if (re.test(t)) return k;
  return "none";
}

/** The reply asks instead of giving the result: its last line is a question, or it offers numbered options with a question (R-ASK-SUGGEST "1. …"). */
export function askedOf(reply: string): boolean {
  const lines = String(reply || "").trim().split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return false;
  if (/[?？]\s*$/.test(lines[lines.length - 1])) return true;
  return lines.filter((l) => /^[1-4][.)]\s/.test(l)).length >= 2 && /[?？]/.test(reply);
}

function metaOf(v: unknown): Record<string, unknown> | null {
  if (v && typeof v === "object") return v as Record<string, unknown>;
  try {
    const o = JSON.parse(String(v ?? ""));
    return o && typeof o === "object" ? o : null;
  } catch {
    return null;
  }
}

export function rungOfTurn(t: Pick<RftTurn, "steps" | "meta">): RftRung {
  const m = metaOf(t.meta);
  const door = m && m.door && typeof m.door === "object" ? (m.door as Record<string, unknown>) : null;
  if (door && door.open) return "job";
  return (+t.steps || 0) > 0 ? "L1-L2" : "L0";
}

const ms = (s: string) => {
  const n = Date.parse(s);
  return Number.isFinite(n) ? n : 0;
};

function groupBy<T>(list: T[], key: (x: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const x of list) {
    const k = key(x);
    const g = out.get(k);
    if (g) g.push(x);
    else out.set(k, [x]);
  }
  return out;
}

/**
 * Pairs requests with their reply, turn and follow-up. A request = the person's LAST message before an assistant reply in the same thread; the turn = the first agent turn of that
 * thread at or after the request and before the person's next message (no turn ⇒ not an agent reply, e.g. staff typed it ⇒ no row); the follow-up = the same sender's next
 * message within the window (a group has other people in between).
 */
export function rftRows(messages: RftMessage[], turns: RftTurn[]): RftRow[] {
  const turnsBy = groupBy(turns, (t) => t.account_id + "|" + t.thread_id);
  const rows: RftRow[] = [];
  for (const [k, list] of groupBy(messages, (m) => m.account_id + "|" + m.thread_id)) {
    list.sort((a, b) => a.id - b.id);
    const tl = (turnsBy.get(k) ?? []).slice().sort((a, b) => ms(a.created_at) - ms(b.created_at));
    for (let i = 0; i + 1 < list.length; i++) {
      const u = list[i];
      const a = list[i + 1];
      if (u.role !== "user" || a.role !== "assistant") continue;
      let next: RftMessage | null = null;
      for (let j = i + 2; j < list.length; j++) {
        if (list[j].role === "user" && (list[j].sender_id ?? "") === (u.sender_id ?? "")) {
          next = list[j];
          break;
        }
      }
      const until = next ? ms(next.created_at) : Number.POSITIVE_INFINITY;
      const turn = tl.find((t) => ms(t.created_at) >= ms(u.created_at) && ms(t.created_at) < until);
      if (!turn) continue;
      const inWindow = next && ms(next.created_at) - ms(a.created_at) <= RFT_FOLLOWUP_WINDOW_MS ? next.content : null;
      const rung = rungOfTurn(turn);
      const asked = askedOf(a.content);
      // a planner job never has its result in the first turn: true for a real background job, and exactly the over-planning a one-document request must not have
      const resultInFirstTurn = rung !== "job" && !asked;
      const followup = followupOf(inWindow);
      rows.push({
        request_ref: `msg:${u.id}`, kind: kindOf(u.content), rung, asked_before_result: asked, result_in_first_turn: resultInFirstTurn, followup,
        right_first_time: resultInFirstTurn && followup === "none",
      });
    }
  }
  return rows;
}

export type RftRate = { n: number; right: number; rate: number | null };
export type RftSummary = { total: RftRate; by_kind: Record<string, RftRate>; by_rung: Record<string, RftRate>; followups: Record<string, number>; asked_before_result: number };

export function summarizeRft(rows: RftRow[]): RftSummary {
  const rate = (n: number, r: number): RftRate => ({ n, right: r, rate: n ? Math.round((1000 * r) / n) / 1000 : null });
  const by = (key: (r: RftRow) => string) => {
    const out: Record<string, RftRate> = {};
    for (const [k, g] of groupBy(rows, key)) out[k] = rate(g.length, g.filter((r) => r.right_first_time).length);
    return out;
  };
  const followups: Record<string, number> = {};
  for (const r of rows) followups[r.followup] = (followups[r.followup] ?? 0) + 1;
  return {
    total: rate(rows.length, rows.filter((r) => r.right_first_time).length),
    by_kind: by((r) => r.kind),
    by_rung: by((r) => r.rung),
    followups,
    asked_before_result: rows.filter((r) => r.asked_before_result).length,
  };
}
