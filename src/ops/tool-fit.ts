// [2026-10-26 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B16/B17 (D141-17/18, doc 55) — tool-fit@1: một dòng cho MỖI yêu cầu: câu hỏi ⇒ tool mong đợi ⇒ tool đã gọi ⇒ điểm 0–100.
// THUẦN, KHÔNG gọi model: điểm = 100 trừ theo bảng cố định, mỗi điểm trừ có mã lý do (`why`). Dữ liệu nằm trong `agent_turns.meta.fit` (không bảng mới — R-TABLE-FREEZE).
import { noFileAsked, formatSaid } from "../agent/intake/job-request.js";
import { FILE_TOOL_KEYS } from "../jobs/small-win.js";
import { askedOf, followupOf, foldVi, kindOf, type RftFollowup, type RftKind } from "./right-first-time.js";

export const TOOL_FIT_VERSION = 1;
export type FitFlow = "owner_chat" | "care" | "group" | "other";
export type ToolFit = {
  v: 1;
  ask: string;
  kind: RftKind;
  flow: FitFlow;
  expect: { domain: "schedule" | "document" | null; tools: string[]; no_file: boolean; src: "rule" | "none" };
  called: { tool: string; ok: boolean; ms: number }[];
  dropped_expected: string[];
  asked: boolean;
  files: number;
  score: number | null;
  why: string[];
  followup: RftFollowup | null;
};

/** every ≥ 8 digit run (phone, account number) and every long word that looks like a token is masked; the ask is cut at 200 chars */
export function maskAsk(text: string): string {
  return String(text ?? "")
    .replace(/\d[\d .-]{6,}\d/g, "…")
    .replace(/[A-Za-z0-9_-]{28,}/g, "…")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

const REMINDER_RE = /(^|[^a-z0-9])(nhac|hen gio|dat lich|tao lich|lich hen|bao thuc|hang ngay|moi ngay|moi sang|moi chieu|moi tuan|hang tuan)(?=$|[^a-z0-9])/;
const MAKE_DOC_RE = /(^|[^a-z0-9])(tao|lam|soan|viet|lap|xuat|dung)(?=$|[^a-z0-9])/;

export function flowOf(i: { role: string; isGroup: boolean; surface: string }): FitFlow {
  if (i.isGroup) return "group";
  if (i.surface === "channel" || i.role === "customer") return "care";
  if (i.role === "owner" || i.role === "staff") return "owner_chat";
  return "other";
}

/** PURE — what the request should have used, by FIXED rules (no model). `none` = not known ⇒ the turn is not scored on tools */
export function expectOf(ask: string): ToolFit["expect"] {
  const noFile = noFileAsked(ask);
  const t = foldVi(ask);
  if (REMINDER_RE.test(t) && !noFile) return { domain: "schedule", tools: ["schedule_task"], no_file: false, src: "rule" };
  if (REMINDER_RE.test(t) && /(^|[^a-z0-9])(nhac hen|nhac lich|tao nhac|dat nhac|nhac)(?=$|[^a-z0-9])/.test(t)) return { domain: "schedule", tools: ["schedule_task"], no_file: true, src: "rule" }; // "tạo nhắc hẹn … không tạo file"
  if (noFile) return { domain: null, tools: [], no_file: true, src: "rule" };
  if (MAKE_DOC_RE.test(t) && formatSaid(ask)) return { domain: "document", tools: [...FILE_TOOL_KEYS], no_file: false, src: "rule" };
  return { domain: null, tools: [], no_file: false, src: "none" };
}

type Called = ToolFit["called"];
/** "… ạ? 1. Word · 2. Excel · 3. PDF · 0. thôi" on ONE line: askedOf only sees options that start a line */
const inlineOptions = (reply: string): boolean => /[?？]/.test(reply) && /(?:^|\s)1[.)]\s.+\s2[.)]\s/.test(reply);

/** PURE — the score table of doc 55 §3.1 (starts at 100; `null` when nothing is expected) */
export function scoreFit(f: Pick<ToolFit, "expect" | "called" | "dropped_expected" | "asked" | "files" | "followup">): { score: number | null; why: string[] } {
  if (f.expect.src === "none") return { score: null, why: ["no_expectation"] };
  let s = 100;
  const why: string[] = [];
  const cut = (n: number, code: string): void => {
    s -= n;
    why.push(code);
  };
  const exp = f.expect.tools;
  const calledOk = f.called.filter((c) => c.ok);
  if (exp.length) {
    const hit = f.called.some((c) => exp.includes(c.tool));
    const hitOk = calledOk.some((c) => exp.includes(c.tool));
    if (!hit) cut(50, "expected_tool_missing");
    else if (!hitOk) cut(35, "expected_tool_failed");
    if (f.dropped_expected.length && !hit) cut(15, "expected_dropped");
  }
  if (f.expect.no_file && f.files > 0) cut(40, "file_against_no_file");
  else if (f.expect.domain === "schedule" && calledOk.some((c) => FILE_TOOL_KEYS.has(c.tool))) cut(25, "wrong_domain_tool");
  if (f.asked && f.expect.src === "rule" && f.expect.domain === "schedule") cut(20, "asked_instead");
  if (f.followup === "thumbs_down") cut(40, "followup_thumbs_down");
  else if (f.followup === "correction") cut(30, "followup_correction");
  else if (f.followup === "redo") cut(20, "followup_redo");
  else if (f.followup === "more_info") cut(10, "followup_more_info");
  if (!why.length) why.push("ok");
  return { score: Math.max(0, Math.min(100, s)), why };
}

/** PURE — the whole tool-fit@1 object of one turn */
export function buildToolFit(i: { ask: string; role: string; isGroup: boolean; surface: string; called: Called; dropped: readonly { keys: string[] }[]; reply: string }): ToolFit {
  const expect = expectOf(i.ask);
  const droppedKeys = new Set(i.dropped.flatMap((d) => d.keys));
  const dropped_expected = expect.tools.filter((k) => droppedKeys.has(k));
  const files = i.called.filter((c) => c.ok && FILE_TOOL_KEYS.has(c.tool)).length;
  const base = { expect, called: i.called, dropped_expected, asked: askedOf(i.reply) || inlineOptions(i.reply), files, followup: null as RftFollowup | null };
  const { score, why } = scoreFit(base);
  return { v: TOOL_FIT_VERSION, ask: maskAsk(i.ask), kind: kindOf(i.ask), flow: flowOf(i), ...base, score, why };
}

/** PURE — a late follow-up (the person's NEXT message within the window) re-scores the previous turn. Returns null when nothing changes. */
export function withFollowup(fit: ToolFit, nextText: string): ToolFit | null {
  if (fit.followup) return null;
  const fu = followupOf(nextText);
  if (fu === "none") return null;
  const { score, why } = scoreFit({ ...fit, followup: fu });
  return { ...fit, followup: fu, score, why };
}
