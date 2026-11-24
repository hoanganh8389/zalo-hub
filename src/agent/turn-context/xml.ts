/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 02:53 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B1 — turn-context@1 XML: escape (text AND attribute values), strip control chars, render the fixed
// element set of doc 20 §1. Pure: no DB, no env. Every user word goes through `escText` / `escAttr` (TC-4): a message that looks like XML stays text.
import { TURN_CONTEXT_CONTRACT, type TcAttachment, type TcExpiredAsk, type TcPendingFile, type TcJob, type TcMessage, type TcReference, type TurnContextRole } from "./types.js";

/** control characters XML 1.0 cannot carry (tab / newline / carriage return stay) */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F￾￿]/g;

export function stripControl(s: string): string {
  return s.replace(CONTROL, "");
}

/** text node: & < > escaped, control chars dropped */
export function escText(s: string): string {
  return stripControl(String(s ?? ""))
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** attribute value (always written inside double quotes): & < > " ' escaped, newlines flattened, control chars dropped */
export function escAttr(s: string): string {
  return escText(String(s ?? "").replace(/[\r\n\t]+/g, " "))
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** ` a="1" b="x"` — null / undefined values are left out; booleans as "true" / "false" */
export function attrs(o: Record<string, string | number | boolean | null | undefined>): string {
  let out = "";
  for (const [k, v] of Object.entries(o)) {
    if (v === null || v === undefined) continue;
    out += ` ${k}="${escAttr(typeof v === "boolean" ? (v ? "true" : "false") : String(v))}"`;
  }
  return out;
}

export type RenderIdentity = { tenant_ref: string; principal_ref: string; role: TurnContextRole; channel: string; channel_account_ref: string; thread_ref: string; is_group: boolean };
export type RenderRecent = { limit: number; count: number; truncated: boolean; current_message_id: string; source_status: "ok" | "unavailable"; messages: readonly TcMessage[] };
export type RenderJobs = { complete: boolean; has_more: boolean; last_checked_at: string; limit: number; source_status: "ok" | "unavailable" | "skipped"; jobs: readonly TcJob[]; expired?: readonly TcExpiredAsk[]; revive_window_h?: number };
/** a nested contract fragment: `raw` = already well-formed XML we embed verbatim, `text` = escaped as text */
export type RenderFragment = { raw: string } | { text: string } | null;
export type RenderParts = {
  turn_id: string;
  built_at: string;
  policy_version: string;
  complete: boolean;
  identity: RenderIdentity;
  request: RenderFragment;
  recent: RenderRecent;
  /** null ⇒ the element is left out (a customer turn, doc 20 §6) */
  jobs: RenderJobs | null;
  /** [2026-10-24 09:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B15 (ca 14114→14115: "ok em" mở lượt mới khi file của lượt trước còn đang dựng; pending-files.ts của 0.130) */
  pending?: readonly TcPendingFile[];
  // [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B4 (D141-7, doc 20 §5.1)
  openAsk?: import("./types.js").TcOpenAsk | null;
  references: readonly TcReference[];
  /** [2026-10-24 11:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C1 (scope-resolver@1) — pass A picks; absent ⇒ element left out */
  scopePicks?: { intent: string; candidates: number; threshold: number; limit: number; picks: readonly { ref: string; kind: string; score: number; why: readonly string[] }[] } | null;
  /** [2026-10-25 09:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.135 C-21 (doc 30 §6) — the need@1 lookup's candidates: their OWN block, never mixed into References; absent / empty ⇒ element left out (byte-identical XML) */
  retrieved?: { for: string; coverage: "full" | "partial"; rows: readonly { ref: string; kind: string; score: number; why: readonly string[]; lookup_hint: string }[] } | null;
  /** null ⇒ left out (customer); `{status}` ⇒ present but empty */
  session: { status: "ok" | "unavailable" | "skipped" | "empty" | "in_request"; fragment: RenderFragment } | null;
  scope: "own" | `group:${string}`;
};

function fragment(f: RenderFragment): string {
  if (!f) return "";
  return "raw" in f ? `\n${f.raw}\n` : escText(f.text);
}

export function renderAttachment(a: TcAttachment): string {
  return `<Attachment${attrs({ journal_ref: a.journal_ref, version_ref: a.version_ref, root_ref: a.root_ref ?? null, mime: a.mime, filename: a.filename, source_message_ref: a.source_message_ref, lookup_hint: a.lookup_hint, ambiguous: a.ambiguous ? true : null })} />`;
}

export function renderMessage(m: TcMessage): string {
  const head = `<Message${attrs({ id: m.id, role: m.role, occurred_at: m.at, current: m.current ? true : null, images: m.images ? m.images : null })}>`;
  const body = [`<Text>${escText(m.text)}</Text>`, ...m.attachments.map(renderAttachment)];
  return `${head}${body.join("")}</Message>`;
}

export function renderJob(j: TcJob): string {
  return `<Job${attrs({ id: j.id, journal_ref: j.journal_ref, status: j.status, updated_at: j.updated_at, title: j.title, next_action: j.next_action, thread_ref: j.thread_ref ?? null, ask_id: j.ask_id ?? null, ask_kind: j.ask_kind ?? null, ask_expires_at: j.ask_expires_at ?? null, ...(j.live === false ? { live: false, stale_why: j.stale_why ?? null, idle_min: j.idle_min ?? null } : {}) })} />`; // PHASE-0.132 S132-B4b: only a stale job carries live="false"
}

const REF_TAG: Record<TcReference["kind"], string> = { document: "Document", job: "Job", notebook: "Notebook", sheet: "Sheet", skill: "Skill", other: "Ref" };
export function renderReference(r: TcReference): string {
  return `<${REF_TAG[r.kind]}${attrs({ journal_ref: r.journal_ref, version_ref: r.version_ref ?? null, source_message_ref: r.source_message_ref ?? null, retrieval: r.retrieval })} />`;
}

/** files still being built for this chat: format + age only (never the request text). The note tells the model not to offer a text copy. */
// [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B4 (D141-7, doc 20 §5.1) — `<OpenAsk>`: nói cho model biết tin hiện tại có phải câu trả lời của câu hỏi lượt trước hay là yêu cầu mới (mã phân loại, không phải model)
export const OPEN_ASK_NOTES: Readonly<Record<string, string>> = {
  request: "Tin này là YÊU CẦU MỚI, không phải câu trả lời câu hỏi lượt trước; câu hỏi cũ đã bỏ — làm đúng việc tin này nêu, không lấy nhóm việc / định dạng của yêu cầu cũ.",
  answer: "Tin này trả lời câu hỏi lượt trước — ghép với yêu cầu gốc.",
  go: "Tin này đồng ý với đề xuất lựa chọn 1 của câu hỏi lượt trước.",
  stop: "Tin này dừng việc đang hỏi; không làm tiếp việc cũ.",
};
export function renderOpenAsk(o: RenderParts["openAsk"]): string {
  if (!o) return "";
  return `<OpenAsk${attrs({ kind: o.kind, ask_kind: o.ask_kind, age_s: o.age_s, note: OPEN_ASK_NOTES[o.kind] })} />`;
}
export function renderPendingFiles(files: readonly TcPendingFile[]): string {
  const note = "file đang được dựng từ câu trả lời trước và sẽ gửi ngay; KHÔNG đề nghị làm lại bằng chữ, KHÔNG nói chưa có file";
  return `<PendingFiles${attrs({ count: files.length, note })}>\n${files.map((f) => `<File${attrs({ format: f.format, since_s: f.since_s })} />`).join("\n")}\n</PendingFiles>`;
}

export function renderJobs(j: RenderJobs): string {
  const head = `<ActiveJobs${attrs({ source: "cell_job_ledger", complete: j.complete, has_more: j.has_more, last_checked_at: j.last_checked_at, limit: j.limit, count: j.jobs.length, source_status: j.source_status === "ok" ? null : j.source_status })}`;
  const active = j.jobs.length ? `${head}>\n${j.jobs.map(renderJob).join("\n")}\n</ActiveJobs>` : `${head} />`;
  // [2026-10-24 04:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B14 (R-ONE-ASK cùng C3: thẻ xác nhận "start" 15 phút; thẻ hết hạn mở lại được) — expired confirm cards right after ActiveJobs; absent when there are none
  if (!j.expired?.length) return active;
  const asks = j.expired.map((e) => `<Ask${attrs({ job_id: e.id, journal_ref: e.journal_ref, title: e.title, expired_at: e.expired_at, revivable: e.revivable })} />`).join("\n");
  return `${active}\n<ExpiredAsks${attrs({ source: "cell_job_ledger", count: j.expired.length, window_h: j.revive_window_h ?? 24 })}>\n${asks}\n</ExpiredAsks>`;
}

export function renderReferences(refs: readonly TcReference[]): string {
  return refs.length ? `<References${attrs({ count: refs.length })}>\n${refs.map(renderReference).join("\n")}\n</References>` : `<References count="0" />`;
}

// [2026-10-24 11:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 B3 — <Scope> and <Session> as their own renderers so the builder can measure each block (block_tokens); output byte-identical to before
/** `<Scope>` of scope-resolver@1, "" when there is nothing picked */
export function renderScope(sp: RenderParts["scopePicks"]): string {
  if (!sp || !sp.picks.length) return "";
  const note = "đọc các mã dưới đây trước (brain-api get); mã khác trong References chỉ khi các mã này không đủ";
  return `<Scope${attrs({ contract: "scope-resolver@1", pass: "A", intent: sp.intent, candidates: sp.candidates, selected: sp.picks.length, threshold: sp.threshold, limit: sp.limit, note })}>\n${sp.picks.map((k) => `<Pick${attrs({ ref: k.ref, kind: k.kind, score: k.score, why: k.why.join(" ") })} />`).join("\n")}\n</Scope>`;
}
/** [2026-10-25 09:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.135 C-21 — `<Retrieved>`: candidates found for the turn's need (codes · kind · score · why codes · lookup hint; no titles, no text — TC-3); "" when none */
export const RETRIEVED_NOTE = "ứng viên tìm theo câu hỏi, CHƯA phải tài liệu đang bàn; chỉ dùng khi khớp đúng việc người dùng nhờ, đọc bằng lookup_hint trước khi dùng";
export function renderRetrieved(rt: RenderParts["retrieved"]): string {
  if (!rt || !rt.rows.length) return "";
  const rows = rt.rows.map((r) => `<Ref${attrs({ code: r.ref, kind: r.kind, score: r.score.toFixed(2), why: r.why.join(" "), lookup_hint: r.lookup_hint })} />`);
  return `<Retrieved${attrs({ for: rt.for, source: "doc_index", coverage: rt.coverage, count: rt.rows.length, note: RETRIEVED_NOTE })}>\n${rows.join("\n")}\n</Retrieved>`;
}
/** `<Session>`, "" when the element is left out */
export function renderSession(s: RenderParts["session"]): string {
  if (!s) return "";
  return s.fragment ? `<Session${attrs({ contract: "session-compact@1" })}>${fragment(s.fragment)}</Session>` : `<Session${attrs({ source_status: s.status, complete: s.status === "unavailable" ? false : null })} />`;
}

/** The whole TurnContext@1 document (doc 20 §1) — element order fixed */
export function renderTurnContextXml(p: RenderParts): string {
  const id = p.identity;
  const lines: string[] = [];
  lines.push(`<TurnContext${attrs({ contract: TURN_CONTEXT_CONTRACT, turn_id: p.turn_id, built_at: p.built_at, policy_version: p.policy_version, complete: p.complete })}>`);
  lines.push(`<Identity${attrs({ tenant_ref: id.tenant_ref, principal_ref: id.principal_ref, role: id.role, channel: id.channel, channel_account_ref: id.channel_account_ref, thread_ref: id.thread_ref, group: id.is_group ? true : null })} />`);
  lines.push(p.request ? `<Request>${fragment(p.request)}</Request>` : `<Request source_status="pending" />`);
  const r = p.recent;
  const recentHead = `<RecentMessages${attrs({ limit: r.limit, count: r.messages.length, truncated: r.truncated, current_message_id: r.current_message_id, source_status: r.source_status === "ok" ? null : r.source_status, complete: r.source_status === "ok" ? null : false })}`;
  lines.push(r.messages.length ? `${recentHead}>\n${r.messages.map(renderMessage).join("\n")}\n</RecentMessages>` : `${recentHead} />`);
  if (p.jobs) lines.push(renderJobs(p.jobs));
  // [2026-10-24 09:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B15 (ca 14114→14115: "ok em" mở lượt mới khi file của lượt trước còn đang dựng; pending-files.ts của 0.130)
  if (p.pending?.length) lines.push(renderPendingFiles(p.pending));
  const oa = renderOpenAsk(p.openAsk ?? null); // // [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B4 (D141-7, doc 20 §5.1)
  if (oa) lines.push(oa);
  lines.push(renderReferences(p.references));
  const rt = renderRetrieved(p.retrieved ?? null); // PHASE-0.135 C-21 — after the conversation refs, before the picks
  if (rt) lines.push(rt);
  // [2026-10-24 11:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C1 (scope-resolver@1, doc 50 §4) — what to read FIRST this turn: picks with score + why codes; the note is the one instruction
  const sc = renderScope(p.scopePicks ?? null);
  if (sc) lines.push(sc);
  const se = renderSession(p.session);
  if (se) lines.push(se);
  lines.push(`<ContextScope${attrs({ tenant_ref: id.tenant_ref, principal_ref: id.principal_ref, authorization: "source_enforced", scope: p.scope })} />`);
  lines.push("</TurnContext>");
  return lines.join("\n");
}
