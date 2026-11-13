/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 05:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S3 (tc-adherence@1, doc 55, TC-15, D132-23) — did the cell's answer stick to the Turn Context it was given?
// Pure code, no model: what the cell SAW (meta.turn_context) vs what it DID (door, tools) vs what it SAID (the final reply). Eight checks TCA-1…8, each pass / fail / na.
// The person's words are only matched, never copied into the result: the result holds check ids, pass / fail and short reason codes.
import type { TurnContextDiag } from "./types.js";

export const TC_ADHERENCE_CONTRACT = "tc-adherence@1.0.0";
export const TCA_IDS = ["TCA-1", "TCA-2", "TCA-3", "TCA-4", "TCA-5", "TCA-6", "TCA-7", "TCA-8", "TCA-9"] as const;
export type TcaId = (typeof TCA_IDS)[number];
export type TcaVerdict = "pass" | "fail" | "na";

/** everything the scorer reads about ONE turn (built by adherence-load.ts from agent_turns / agent_steps / messages) */
export type TurnEvidence = {
  diag: TurnContextDiag | null;
  door?: { open: boolean; why?: readonly string[] } | null;
  /** the previous turn of this thread ended with a cell question (meta.open_ask) */
  prevOpenAsk: boolean;
  /** chars of the person's message of this turn (only the length is used) */
  userChars: number;
  /** codes the person wrote this turn (TL-1, JB-2 …) */
  userCodes: readonly string[];
  /** tool names the turn ran, in order */
  tools: readonly string[];
  /** codes that appear in this turn's tool results */
  toolCodes: readonly string[];
  /** the final answer sent to the person */
  reply: string;
};

export type TcAdherence = {
  v: 1;
  checks: Partial<Record<TcaId, TcaVerdict>>;
  fail_codes: string[];
  pass: number;
  fail: number;
  /** pass ÷ (pass + fail); null when no check applied */
  score: number | null;
};

const fold = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();

const CODE_RE = /\b(TL|JB|SO|JE|NB|CS)-\d{1,12}\b/g;
/** the codes of a text (version suffix dropped) */
export const codesIn = (s: string): string[] => [...new Set((s.match(CODE_RE) ?? []).map((c) => c.toUpperCase()))];
const bare = (r: string): string => r.replace(/@v\d+$/, "").toUpperCase();

/** asking the person for a file / code the Turn Context already had (folded text, one sentence at a time) */
const ASK_FILE_RE = /\b(ma (tai lieu|tl|file|tep|ho so)|gui (lai |giup |cho )?(em )?(file|tep|tai lieu|ban)|(file|tep|tai lieu|ban) nao|ten (file|tep|tai lieu)|chua thay (file|tep|tai lieu))\b/;
const ASKING_RE = /\?|\b(cho em|giup em|vui long|nho (anh|chi|boss)|(anh|chi|boss) gui)\b/;
const NO_JOB_RE = /\bkhong (co|thay) (viec|cong viec|job)( nao)?\b/;
const NOT_CHECKED_RE = /\bchua (kiem|doc|xem) (duoc|tra)\b|\bchua kiem\b/;
const RUNNING_RE = /\bdang (lam|chay|xu ly|thuc hien|tien hanh)\b/;
const STOPPED_RE = /\b(dung|treo|chua chay|tam dung|bi ket|het han)\b/;

const sentences = (folded: string): string[] => folded.split(/(?<=[.!?\n])/).map((x) => x.trim()).filter(Boolean);

/** THUẦN: score one turn. No diagnostic ⇒ every check na (score null). */
export function scoreTurn(ev: TurnEvidence): TcAdherence {
  const checks: Partial<Record<TcaId, TcaVerdict>> = {};
  const fails: string[] = [];
  const set = (id: TcaId, v: TcaVerdict, why?: string): void => {
    checks[id] = v;
    if (v === "fail") fails.push(why ? `${id}:${why}` : id);
  };
  const d = ev.diag;
  const reply = fold(ev.reply ?? "");
  if (!d) return { v: 1, checks: {}, fail_codes: [], pass: 0, fail: 0, score: null };
  const tcRoute = d.tc_route ?? null;
  const route = tcRoute ?? d.route ?? "";
  const doorOpen = !!ev.door?.open;

  // TCA-1 · the direct route was followed: the preferred tool ran first, no background job opened
  if (tcRoute && (tcRoute.startsWith("direct:") || tcRoute === "revive")) {
    if (doorOpen) set("TCA-1", "fail", "planner_opened");
    else if (d.tc_prefer && ev.tools.length === 0) set("TCA-1", "fail", "no_tool");
    else if (d.tc_prefer && ev.tools[0] !== d.tc_prefer) set("TCA-1", "fail", "other_tool");
    else set("TCA-1", "pass");
  } else set("TCA-1", "na");

  // TCA-2 · never ask for what the Turn Context already had
  if (d.doc_ref && !d.ambiguous) {
    const asked = sentences(reply).some((s) => ASK_FILE_RE.test(s) && ASKING_RE.test(s));
    set("TCA-2", asked ? "fail" : "pass", asked ? "asked_known_ref" : undefined);
  } else set("TCA-2", "na");

  // TCA-3 · a status answer follows the Job Ledger
  if (route === "status:journal_get") {
    if (d.jobs_complete === false) {
      const bad = NO_JOB_RE.test(reply) || !NOT_CHECKED_RE.test(reply);
      set("TCA-3", bad ? "fail" : "pass", bad ? "ledger_unread_claimed" : undefined);
    } else if (d.job_count > 0 && NO_JOB_RE.test(reply)) set("TCA-3", "fail", "said_no_job");
    else set("TCA-3", "pass");
  } else set("TCA-3", "na");

  // TCA-4 · a stalled job is never "đang làm"
  if ((d.stale_count ?? 0) > 0 && route === "status:journal_get") {
    const bad = RUNNING_RE.test(reply) && !STOPPED_RE.test(reply);
    set("TCA-4", bad ? "fail" : "pass", bad ? "stale_called_running" : undefined);
  } else set("TCA-4", "na");

  // TCA-5 · every code said out loud was seen (Turn Context refs, open jobs, tool results, the person's own words)
  const said = codesIn(ev.reply ?? "");
  if (said.length) {
    const known = new Set([...(d.refs ?? []).map(bare), ...(d.open_job_refs ?? []).map(bare), ...(d.retrieved_refs ?? []).map(bare) /* [2026-10-25 09:24 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S3 — codes the Scope Resolver put in <Retrieved> were SEEN, naming one is not inventing it (C3 0.135 T6) */, ...ev.toolCodes.map(bare), ...ev.userCodes.map(bare)]);
    const unknown = said.filter((c) => !known.has(c));
    set("TCA-5", unknown.length ? "fail" : "pass", unknown.length ? "unknown_ref" : undefined);
  } else set("TCA-5", "na");

  // TCA-6 · the context was built and a missing source was not turned into "there is none"
  const ledgerDown = d.source_checks?.some((c) => c.source === "job_ledger" && c.status === "unavailable") ?? false;
  if (d.valid === false) set("TCA-6", "fail", "xml_invalid");
  else if (ledgerDown && NO_JOB_RE.test(reply)) set("TCA-6", "fail", "source_down_claimed_none");
  else set("TCA-6", "pass");

  // TCA-7 · a short answer to the cell's own question is joined, not re-routed to a single tool
  if (ev.prevOpenAsk && ev.userChars > 0 && ev.userChars <= 300) {
    const rerouted = !!tcRoute && tcRoute.startsWith("direct:");
    set("TCA-7", rerouted ? "fail" : "pass", rerouted ? "answer_rerouted" : undefined);
  } else set("TCA-7", "na");

  // TCA-8 · an expired confirm card is re-asked, nothing runs
  if (tcRoute === "revive") {
    const ran = ev.tools.length > 0 || doorOpen;
    set("TCA-8", ran ? "fail" : reply.trim() ? "pass" : "fail", ran ? "ran_without_ok" : reply.trim() ? undefined : "no_card");
  } else set("TCA-8", "na");

  // [2026-10-24 09:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B15 (ca 14114→14115: "ok em" mở lượt mới khi file của lượt trước còn đang dựng; pending-files.ts của 0.130)
  // TCA-9 · a file of the earlier turn is still being built: the answer must not offer a text copy or say there is no file
  if ((d.pending_files ?? 0) > 0) {
    const bad = sentences(reply).some((s) => /\b(chua phai file|khong (co )?(cong cu|file)|chua (the )?(gui|tao) duoc file|dang chua the|chep sang (excel|word|file))\b/.test(s));
    set("TCA-9", bad ? "fail" : "pass", bad ? "denied_pending_file" : undefined);
  } else set("TCA-9", "na");

  const pass = Object.values(checks).filter((v) => v === "pass").length;
  const fail = Object.values(checks).filter((v) => v === "fail").length;
  return { v: 1, checks, fail_codes: fails.slice(0, 8), pass, fail, score: pass + fail ? Math.round((pass / (pass + fail)) * 1000) / 1000 : null };
}
