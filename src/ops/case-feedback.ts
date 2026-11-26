/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-27 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B13 (doc 55 §3–§4, doc 56 §5, D145-13/14, fixture contracts/fixtures/s145/case-feedback.v1.json) — new file.
//
// One `case-feedback@1` answer = ONE audit_log row action='case.feedback' (D145-13, no new table). Codes + numbers only: no file name, no note, no
// phone (D145-14: the free note stays at the site as a Journal `feedback.note`; the cell only gets `has_note`). Who answered (principal short hash) and
// their role come from the site server / the cell axis, never from the browser. Re-answering the same case in the same survey round writes a NEW row
// that names the old one in `supersedes` (one answer per principal · case · round). The answer is tied to the latest chat turn (≤ 30 min) of the number
// it was tried on (`tested_on.account_ref` or `account_id`) whose steps called one of the case's evidence tools; none ⇒ `turn_ref: null` (unlinked,
// weight 0.5 in the scoreboard). Doc 56 §2: the respondent may not be the person who chatted ⇒ we link by the NUMBER tried, not by the principal.
import { createHash } from "node:crypto";
import { z } from "zod";
import { getDb } from "../db/index.js";
import { audit } from "../tenant/audit-log.js";

export const CASE_FEEDBACK_CONTRACT = "case-feedback@1";
export const CASE_FEEDBACK_ACTION = "case.feedback";
export const CASE_RE = /^B145-\d{2}$/;
// [2026-10-28 01:47 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 golden G (doc 57) — 32 ⇒ 37: B145-33…37 đại lý hỏi tour trong nhóm
export const CASE_IDS: readonly string[] = Array.from({ length: 37 }, (_, i) => `B145-${String(i + 1).padStart(2, "0")}`);
export const REASONS: readonly string[] = ["thieu_ket_qua", "sai_ket_qua", "chi_1_file", "khong_gui_file_goc", "cham", "kho_hieu", "thay_tai_lieu_nguoi_khac", "khac"];
export const RESPONDENT_ROLES = ["admin", "number_owner", "staff", "tester"] as const;
export const USER_MARKS = ["C1", "C2", "C5"] as const;
export const DEFAULT_ROUND = "always";
export const TURN_LINK_WINDOW_MS = 30 * 60_000;

/**
 * The cell tools whose call proves the person really did the case (doc 50 route / doc 55 `evidence_tool`). A small static copy: the site's case-guide@1
 * pack is not in the cell. Empty list ⇒ the case has no model tool (capture, site-only steps) ⇒ the latest turn of that number in the window is taken.
 */
export const CASE_EVIDENCE_TOOLS: Readonly<Record<string, readonly string[]>> = {
  ...Object.fromEntries(CASE_IDS.map((c) => [c, [] as string[]])),
  "B145-09": ["journal_find", "journal_get"],
  "B145-10": ["journal_find", "journal_get"],
  "B145-11": ["journal_find", "journal_get"],
  "B145-12": ["journal_find"],
  "B145-15": ["journal_find", "send_documents"],
  "B145-16": ["journal_find"],
  "B145-17": ["journal_find", "send_document", "send_documents"],
  "B145-18": ["send_document", "send_documents"],
  "B145-19": ["journal_find"],
  "B145-20": ["journal_find"],
  "B145-21": ["journal_find"],
  "B145-22": ["journal_find", "send_documents"],
  "B145-23": ["journal_find", "journal_get"],
  "B145-24": ["schedule_task"],
  "B145-25": ["schedule_task"],
  "B145-26": ["schedule_task"],
  "B145-27": ["schedule_task"],
  "B145-28": ["schedule_task"],
  "B145-29": ["schedule_task"],
  "B145-30": ["create_word_document"], // [2026-11-14 07:13 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-15 — contract tools removed (chủ 14/11: Word = create_word_document only)
  "B145-31": ["schedule_task", "book_record"],
  "B145-32": ["journal_find", "book_export"],
  "B145-34": ["send_vault_media"], // tool lands with S145-G5
  "B145-36": ["journal_find", "send_document", "send_documents"],
};

const SHORT = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const HEX = /^[0-9a-f]{4,40}$/;

/** the body the site (or the Zalo quick ask) sends; every string is a code (regex-bounded) — there is no free-text field to store */
export const caseFeedbackBodySchema = z.object({
  case: z.string().max(12),
  verdict: z.string().max(8),
  marks: z.record(z.string(), z.unknown()).optional(),
  reasons: z.array(z.string().max(40)).max(8).optional(),
  has_note: z.boolean().optional(),
  survey: z
    .object({
      round: z.string().regex(SHORT).optional(),
      respondent_role: z.enum(RESPONDENT_ROLES).optional(),
      tested_on: z.object({ channel: z.enum(["zalo_personal", "twinchat", "web"]).optional(), account_ref: z.string().regex(/^acct:[0-9a-f]{2,16}$/).optional() }).optional(),
    })
    .optional(),
  principal: z.string().regex(/^[a-z]{1,3}:[0-9a-f]{4,16}$/),
  account_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
  channel: z.enum(["cg_guide", "web_guide", "zalo_ask"]).optional(),
  run_kind: z.enum(["user", "qa"]).optional(),
  build: z.object({ cell: z.string().regex(HEX).optional(), site: z.string().regex(HEX).optional() }).optional(),
});
export type CaseFeedbackBody = z.infer<typeof caseFeedbackBodySchema>;
export type Verdict = "up" | "fix" | "down";
export type CaseMarks = Partial<Record<(typeof USER_MARKS)[number], number>>;

export type CaseFeedbackDetail = {
  contract: typeof CASE_FEEDBACK_CONTRACT;
  case: string;
  verdict: Verdict;
  marks: CaseMarks;
  reasons: string[];
  has_note: boolean;
  round: string;
  survey: { round: string; respondent_role: string | null; tested_on: { channel: string | null; account_ref: string | null } };
  principal: string;
  principal_role: string | null;
  turn_ref: string | null;
  tool_seen: string[];
  run_kind: "user" | "qa";
  channel: string;
  build: { cell?: string; site?: string };
  at: string;
  supersedes: number | null;
};

export type CaseFeedbackError = { ok: false; status: 400; error: "case_unknown" | "verdict_invalid" | "reasons_invalid" | "invalid_param"; message: string };

/** PURE — user marks: only C1 / C2 / C5 (other keys dropped), integers 0..5; absent ⇒ derived from the verdict (doc 55 §3) */
export function marksOf(raw: Record<string, unknown> | undefined, verdict: Verdict, reasons: readonly string[]): CaseMarks {
  const out: CaseMarks = {};
  for (const k of USER_MARKS) {
    const v = raw?.[k];
    if (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 5) out[k] = Math.round(v);
  }
  if (out.C1 === undefined && out.C2 === undefined) {
    if (verdict === "up") Object.assign(out, { C1: 5, C2: 5 });
    else if (verdict === "fix") Object.assign(out, { C1: 3, C2: reasons.includes("thieu_ket_qua") ? 2 : 3 });
    else out.C1 = 0;
  }
  return out;
}

/** PURE — validate + normalise (error codes of the fixture: case_unknown, verdict_invalid) */
export function normalizeCaseFeedback(raw: unknown): { ok: true; body: CaseFeedbackBody; verdict: Verdict; reasons: string[]; marks: CaseMarks; round: string } | CaseFeedbackError {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  if (typeof o.case !== "string" || !CASE_RE.test(o.case) || !CASE_IDS.includes(o.case)) return { ok: false, status: 400, error: "case_unknown", message: "Mã ca không có trong danh mục B145." };
  if (o.verdict !== "up" && o.verdict !== "fix" && o.verdict !== "down") return { ok: false, status: 400, error: "verdict_invalid", message: "verdict phải là up | fix | down." };
  const p = caseFeedbackBodySchema.safeParse(o);
  if (!p.success) return { ok: false, status: 400, error: "invalid_param", message: `Phiếu không đúng hình dạng: ${p.error.issues[0]?.path.join(".") ?? "?"}` };
  const reasons = [...new Set(p.data.reasons ?? [])];
  if (reasons.some((r) => !REASONS.includes(r))) return { ok: false, status: 400, error: "reasons_invalid", message: "Lý do ngoài danh sách đóng." };
  const verdict = o.verdict as Verdict;
  return { ok: true, body: p.data, verdict, reasons, marks: marksOf(p.data.marks, verdict, reasons), round: p.data.survey?.round ?? DEFAULT_ROUND };
}

/** `acct:<hex>` ⇒ the one account of the tenant whose id or sha256(id) starts with that hex; 0 or ≥ 2 ⇒ null (unlinked, never a guess) */
export function accountOfRef(ref: string | undefined, accountIds: readonly string[]): string | null {
  const hex = ref?.startsWith("acct:") ? ref.slice(5) : "";
  if (!hex) return null;
  const hits = accountIds.filter((id) => id.toLowerCase().startsWith(hex) || createHash("sha256").update(id).digest("hex").startsWith(hex));
  return hits.length === 1 ? hits[0]! : null;
}

/**
 * The latest turn (≤ 30 min before `nowMs`) of this number whose steps called one of `tools` ⇒ { turn_ref, tool_seen }. Reads ≤ 30 turns of the number
 * (index `idx_agent_turns_tenant` / `account_created`) then their steps by `turn_id` (index) — small and bounded. No tools ⇒ latest turn of the window.
 */
export async function findTurnRef(tenantId: number, accountId: string | null, tools: readonly string[], nowMs = Date.now()): Promise<{ turn_ref: string | null; tool_seen: string[] }> {
  if (!accountId) return { turn_ref: null, tool_seen: [] };
  const from = new Date(nowMs - TURN_LINK_WINDOW_MS).toISOString();
  const to = new Date(nowMs + 60_000).toISOString();
  const turns = await getDb().all<{ id: number }>("SELECT id FROM agent_turns WHERE tenant_id = ? AND account_id = ? AND created_at >= ? AND created_at <= ? ORDER BY id DESC LIMIT 30", [tenantId, accountId, from, to]);
  if (!turns.length) return { turn_ref: null, tool_seen: [] };
  if (!tools.length) return { turn_ref: `agent_turns:${Number(turns[0]!.id)}`, tool_seen: [] };
  for (const t of turns) {
    const steps = await getDb().all<{ tool_calls: string }>("SELECT tool_calls FROM agent_steps WHERE turn_id = ?", [Number(t.id)]);
    const seen = new Set<string>();
    for (const s of steps) {
      let calls: { name?: unknown }[] = [];
      try {
        calls = JSON.parse(s.tool_calls || "[]") as { name?: unknown }[];
      } catch {
        calls = [];
      }
      for (const c of Array.isArray(calls) ? calls : []) if (typeof c?.name === "string" && tools.includes(c.name)) seen.add(c.name);
    }
    if (seen.size) return { turn_ref: `agent_turns:${Number(t.id)}`, tool_seen: [...seen].sort() };
  }
  return { turn_ref: null, tool_seen: [] };
}

/** the row id of this principal's previous answer to the same case in the same round (newest), or null */
export async function previousAnswerId(tenantId: number, principal: string, caseId: string, round: string): Promise<number | null> {
  const rows = await getDb().all<{ id: number; detail: string }>("SELECT id, detail FROM audit_log WHERE tenant_id = ? AND action = ? AND actor = ? ORDER BY id DESC LIMIT 300", [tenantId, CASE_FEEDBACK_ACTION, principal]);
  for (const r of rows) {
    try {
      const d = JSON.parse(r.detail) as Partial<CaseFeedbackDetail>;
      if (d.case === caseId && (d.round ?? DEFAULT_ROUND) === round) return Number(r.id);
    } catch {
      /* unreadable row: skip */
    }
  }
  return null;
}

export type RecordCaseFeedbackInput = { tenantId: number; accountIds: readonly string[]; requestId?: string; raw: unknown; nowMs?: number; defaultChannel?: string };
export type RecordCaseFeedbackResult = { ok: true; id: number; turn_ref: string | null; supersedes: number | null; detail: CaseFeedbackDetail } | CaseFeedbackError;

/** validate ⇒ link the turn ⇒ dedupe ⇒ ONE audit row. `accountIds` = the tenant's numbers (account_id / account_ref must be one of them). */
export async function recordCaseFeedback(i: RecordCaseFeedbackInput): Promise<RecordCaseFeedbackResult> {
  const n = normalizeCaseFeedback(i.raw);
  if (!n.ok) return n;
  const nowMs = i.nowMs ?? Date.now();
  const b = n.body;
  const accountId = b.account_id && i.accountIds.includes(b.account_id) ? b.account_id : accountOfRef(b.survey?.tested_on?.account_ref, i.accountIds);
  const link = await findTurnRef(i.tenantId, accountId, CASE_EVIDENCE_TOOLS[b.case] ?? [], nowMs);
  const supersedes = await previousAnswerId(i.tenantId, b.principal, b.case, n.round);
  const role = b.survey?.respondent_role ?? null;
  const detail: CaseFeedbackDetail = {
    contract: CASE_FEEDBACK_CONTRACT,
    case: b.case,
    verdict: n.verdict,
    marks: n.marks,
    reasons: n.reasons,
    has_note: b.has_note === true,
    round: n.round,
    survey: { round: n.round, respondent_role: role, tested_on: { channel: b.survey?.tested_on?.channel ?? null, account_ref: b.survey?.tested_on?.account_ref ?? null } },
    principal: b.principal,
    principal_role: role,
    turn_ref: link.turn_ref,
    tool_seen: link.tool_seen,
    run_kind: b.run_kind ?? (role === "tester" ? "qa" : "user"),
    channel: b.channel ?? i.defaultChannel ?? "cg_guide",
    build: { ...(b.build?.cell ? { cell: b.build.cell } : {}), ...(b.build?.site ? { site: b.build.site } : {}) },
    at: new Date(nowMs).toISOString(),
    supersedes,
  };
  await audit({ tenantId: i.tenantId, accountId: accountId ?? "", actor: b.principal, action: CASE_FEEDBACK_ACTION, detail, requestId: i.requestId });
  const row = await getDb().get<{ id: number }>("SELECT id FROM audit_log WHERE tenant_id = ? AND action = ? AND actor = ? ORDER BY id DESC LIMIT 1", [i.tenantId, CASE_FEEDBACK_ACTION, b.principal]);
  return { ok: true, id: Number(row?.id ?? 0), turn_ref: link.turn_ref, supersedes, detail };
}
