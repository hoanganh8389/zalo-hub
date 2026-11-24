/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 05:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S4 (doc 35 "Tra lượt", doc 55 tc-adherence@1) — the READ-ONLY data of the support trace tab of /tuning/context:
// find a customer's conversations by tenant + phone / number label / customer name, the timeline of one conversation (saw · did · said · TCA chip), one turn's four blocks and
// the adherence scoreboard. No table, no column, no write: agent_turns (meta.turn_context / door / inbox / request), agent_steps, messages, threads, contacts. Text that leaves
// here is masked (phone · email · URL · 64-hex · long uid); a tenant number's text is hidden altogether while DASHBOARD_TENANT_REDACT is on (R-GURU-PRIVATE, tenant-redact.ts).
import { createHash } from "node:crypto";
import { getDb } from "../db/index.js";
import { addToSummary, emptySummary, loadTurnEvidence, scoreTurnRow, scoreTurnsInRange, type AdherenceSummary, type TurnRow } from "../agent/turn-context/adherence-load.js";
import { scoreTurn, TCA_IDS, type TcAdherence } from "../agent/turn-context/adherence.js";
import type { TurnContextDiag } from "../agent/turn-context/types.js";
import { readsVsScope, refsOfToolInput, sourceOfTool } from "../agent/turn-context/scope.js"; // [2026-10-24 11:59 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6
import type { AccountConfig } from "../config/account-store.js";
import { AN_NOI_DUNG, anCuaAccount } from "./tenant-redact.js";

/** turns read per request (the diagnostic lives ≤ DIAG_RETENTION_H, so this is a guard) */
export const SUPPORT_SCAN_CAP = 2000;
/** turns scored per search (scoring reads steps + messages of each turn) */
export const SUPPORT_SCORE_CAP = 400;
/** timeline rows of one conversation */
export const SUPPORT_THREAD_CAP = 300;
export const EXCERPT_CHARS = 80;

// ---------- masking (pure) ----------
const URL_RE = /\bhttps?:\/\/\S+/gi;
/** a real address ends in a letter TLD — "turn-context@1.0.0" / "TL-7215@v2" are codes, not emails */
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g;
const HEX64_RE = /\b[0-9a-fA-F]{64}\b/g;
const PHONE_RE = /(?<!\d)(?:\+?84|0)(?:[\s.-]?\d){8,10}(?!\d)/g;
const LONG_DIGITS_RE = /(?<![\w-])\d{13,}(?!\d)/g;

/** THUẦN: no phone, email, URL, 64-hex hash or raw uid survives */
export function maskText(s: string): string {
  return String(s ?? "")
    .replace(URL_RE, "[link]")
    .replace(EMAIL_RE, "[email]")
    .replace(HEX64_RE, "[hash]")
    .replace(PHONE_RE, "***")
    .replace(LONG_DIGITS_RE, "***");
}

/** THUẦN: one line, masked, ≤ n chars */
export function excerpt(s: string, n = EXCERPT_CHARS): string {
  const one = maskText(String(s ?? "").replace(/\s+/g, " ").trim());
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
}

/** THUẦN: the digits of a phone as typed ("+84 562.608 899" ⇒ "0562608899") */
export const normDigits = (s: string): string => String(s ?? "").replace(/\+84/g, "0").replace(/\D/g, "");

/** THUẦN: case- and accent-insensitive form */
export const fold = (s: string): string =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .trim();

// [2026-10-24 05:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S4 (doc 35 §6 "không UID") — a conversation leaves as an opaque ref (th-<12 hex>), never the raw provider uid
export const THREAD_REF_RE = /^th-[0-9a-f]{12}$/;
export const threadRef = (accountId: string, threadId: string): string => `th-${createHash("sha256").update(`${accountId}:${threadId}`).digest("hex").slice(0, 12)}`;

/** the raw thread id of a ref (the account's conversations that carry a diagnostic); a raw id that is not a ref passes through; unknown ref ⇒ null */
export async function resolveThreadRef(accountId: string, thread: string): Promise<string | null> {
  if (!THREAD_REF_RE.test(thread)) return thread;
  const rows = await getDb().all<{ thread_id: string }>("SELECT DISTINCT thread_id FROM agent_turns WHERE account_id = ? AND meta LIKE ? LIMIT 5000", [accountId, '%"turn_context"%']);
  return rows.map((r) => String(r.thread_id)).find((t) => threadRef(accountId, t) === thread) ?? null;
}

const tailOf = (t: string): string => {
  const tail = String(t).replace(/[^0-9A-Za-z]/g, "").slice(-4);
  return tail ? `…${tail}` : "—";
};

/** the number as the support tab shows it: a tenant's number by its id tail; a cell number's label with its phone cut to the last 3 digits */
export function supportAccountLabel(acc: Pick<AccountConfig, "id" | "label"> | null, id: string): string {
  if (!acc) return `Số …${String(id).slice(-4)}`;
  if (anCuaAccount(id)) return `Số …${String(id).slice(-4)}`;
  const label = (acc.label || id).replace(PHONE_RE, (m) => `…${normDigits(m).slice(-3)}`);
  return maskText(label).slice(0, 60);
}

/** the conversation as the support tab shows it: the customer's display name (masked) for a cell number, only the id tail for a tenant number */
export function supportThreadLabel(accountId: string, threadId: string, displayName: string | undefined): string {
  const tail = tailOf(threadId);
  if (anCuaAccount(accountId) || !displayName || !displayName.trim()) return tail;
  return `${maskText(displayName.trim()).slice(0, 40)} · ${tail}`;
}

// ---------- meta (codes only) ----------
type Door = { open: boolean; why?: string[]; source?: string; kind?: string | null; conf?: number | null; tasks?: number; intent_miss?: string; tools?: number; plan_miss?: string };
type Inbox = { job_id: string; status: string; live: boolean; why: string; idle_min: number; road: string };
type Request = { kind?: string; decision?: unknown; asked?: boolean; slots_missing?: string[]; intent?: { source?: string; conf?: number | null; groups?: string[] } };
type MetaLite = { turn_context?: TurnContextDiag; door?: Door; inbox?: Inbox; request?: Request; open_ask?: unknown };

const parseMeta = (raw: string | null): MetaLite => {
  if (!raw || !raw.includes('"turn_context"')) return {};
  try {
    const m = JSON.parse(raw) as MetaLite;
    return m && typeof m === "object" ? m : {};
  } catch {
    return {};
  }
};
const diagOfMeta = (m: MetaLite): TurnContextDiag | null => (m.turn_context && typeof m.turn_context === "object" && typeof m.turn_context.turn_id === "string" ? m.turn_context : null);

/** the intent of a turn: the door (intent layer) first, else the job-request@1 */
export function intentOf(m: MetaLite): { source: string | null; kind: string | null; conf: number | null } | null {
  if (m.door) return { source: m.door.source ?? null, kind: m.door.kind ?? null, conf: typeof m.door.conf === "number" ? m.door.conf : null };
  if (m.request) return { source: m.request.intent?.source ?? null, kind: m.request.kind ?? null, conf: typeof m.request.intent?.conf === "number" ? m.request.intent.conf : null };
  return null;
}

/** the person's / the cell's messages of one turn: [its created_at, the next turn of the thread) — same window as adherence-load.ts */
async function windowMessages(row: TurnRow): Promise<{ user: string; said: string }> {
  const db = getDb();
  const next = await db.get<{ created_at: string }>("SELECT created_at FROM agent_turns WHERE account_id = ? AND thread_id = ? AND id > ? ORDER BY id ASC LIMIT 1", [row.account_id, row.thread_id, row.id]).catch(() => undefined);
  const until = next?.created_at ?? new Date(Date.parse(row.created_at) + 30 * 60_000).toISOString();
  const msgs = await db
    .all<{ role: string; content: string }>("SELECT role, content FROM messages WHERE account_id = ? AND thread_id = ? AND created_at >= ? AND created_at < ? ORDER BY id ASC LIMIT 40", [row.account_id, row.thread_id, row.created_at, until])
    .catch(() => [] as { role: string; content: string }[]);
  return { user: msgs.filter((m) => m.role === "user").map((m) => m.content ?? "").join("\n"), said: msgs.filter((m) => m.role === "assistant").map((m) => m.content ?? "").join("\n") };
}

// ---------- ① search ----------
export type SupportConversation = { account_id: string; account_label: string; thread_ref: string; thread_label: string; turns: number; failed_turns: number; scored_turns: number; last_at: string };

async function namesOf(accountIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!accountIds.length) return out;
  const ph = accountIds.map(() => "?").join(",");
  const db = getDb();
  const threads = await db.all<{ account_id: string; thread_id: string; display_name: string }>(`SELECT account_id, thread_id, display_name FROM threads WHERE account_id IN (${ph}) LIMIT 5000`, accountIds).catch(() => []);
  for (const t of threads) if (t.display_name) out.set(`${t.account_id}\u0000${t.thread_id}`, String(t.display_name));
  const contacts = await db.all<{ account_id: string; user_id: string; display_name: string }>(`SELECT account_id, user_id, display_name FROM contacts WHERE account_id IN (${ph}) LIMIT 5000`, accountIds).catch(() => []);
  for (const c of contacts) {
    const k = `${c.account_id}\u0000${c.user_id}`;
    if (c.display_name && !out.has(k)) out.set(k, String(c.display_name));
  }
  return out;
}

/**
 * Conversations of the accounts in scope with a Turn Context diagnostic in [from, to) that match `q`:
 * the number's label digits contain q's digits (≥ 3) or its label contains q (folded) ⇒ every conversation of that number;
 * a customer's display name contains q (folded, ≥ 2) or the conversation id ends with q's digits (≥ 4) ⇒ that conversation. Empty q ⇒ every conversation.
 * Throws on a database error (the route answers support_read_failed).
 */
export async function supportSearch(o: { accounts: AccountConfig[]; tenantId: number | null; q: string; from: string; to: string; failOnly: boolean }) {
  const q = o.q.trim();
  const qDigits = normDigits(q);
  const qFold = fold(q);
  const ids = o.accounts.map((a) => a.id);
  const empty = { conversations: [] as SupportConversation[], matched_accounts: 0, scanned: 0, scan_capped: false, score_capped: false };
  if (!ids.length) return empty;
  const accMatch = new Set(o.accounts.filter((a) => !q || a.id === q || (qDigits.length >= 3 && normDigits(a.label).includes(qDigits)) || (qFold.length >= 2 && fold(a.label).includes(qFold))).map((a) => a.id));
  const names = await namesOf(ids);
  const threadMatch = (acc: string, thread: string): boolean => {
    if (accMatch.has(acc)) return true;
    if (THREAD_REF_RE.test(q)) return threadRef(acc, thread) === q;
    if (qDigits.length >= 4 && normDigits(thread).endsWith(qDigits)) return true;
    const n = names.get(`${acc}\u0000${thread}`);
    return qFold.length >= 2 && !!n && fold(n).includes(qFold);
  };
  const where = ["meta LIKE ?", "created_at >= ?", "created_at < ?", `account_id IN (${ids.map(() => "?").join(",")})`];
  const args: (string | number)[] = ['%"turn_context"%', o.from, o.to, ...ids];
  if (o.tenantId !== null) (where.push("tenant_id = ?"), args.push(o.tenantId));
  const rows = await getDb().all<TurnRow>(`SELECT id, tenant_id, account_id, thread_id, created_at, meta FROM agent_turns WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT ${SUPPORT_SCAN_CAP}`, args);
  const accs = new Map(o.accounts.map((a) => [a.id, a]));
  const conv = new Map<string, SupportConversation>();
  let scored = 0;
  for (const r of rows) {
    const acc = String(r.account_id);
    const thread = String(r.thread_id);
    if (!threadMatch(acc, thread) || !diagOfMeta(parseMeta(r.meta))) continue;
    const k = `${acc}\u0000${thread}`;
    const c = conv.get(k) ?? { account_id: acc, account_label: supportAccountLabel(accs.get(acc) ?? null, acc), thread_ref: threadRef(acc, thread), thread_label: supportThreadLabel(acc, thread, names.get(k)), turns: 0, failed_turns: 0, scored_turns: 0, last_at: String(r.created_at) };
    c.turns += 1;
    if (scored < SUPPORT_SCORE_CAP) {
      scored += 1;
      c.scored_turns += 1;
      const s = await scoreTurnRow(r);
      if (s.fail > 0) c.failed_turns += 1;
    }
    conv.set(k, c);
  }
  const list = [...conv.values()].filter((c) => !o.failOnly || c.failed_turns > 0).sort((a, b) => (a.last_at < b.last_at ? 1 : a.last_at > b.last_at ? -1 : 0));
  return { conversations: list.slice(0, 50), matched_accounts: accMatch.size, scanned: rows.length, scan_capped: rows.length >= SUPPORT_SCAN_CAP, score_capped: scored >= SUPPORT_SCORE_CAP };
}

// ---------- ② timeline ----------
export type SupportTimelineRow = {
  turn_id: number;
  tc_turn_id: string;
  at: string;
  user_excerpt: string | null;
  intent: { source: string | null; kind: string | null; conf: number | null } | null;
  tc: { message_count: number; job_count: number; jobs_complete: boolean; ref_count: number; truncated: boolean; route: string | null; tc_route: string | null };
  tools: string[];
  reply_excerpt: string | null;
  content_hidden: boolean;
  adherence: { score: number | null; pass: number; fail: number; fail_codes: string[]; checks: TcAdherence["checks"] };
};

/** One conversation, oldest first (≤ SUPPORT_THREAD_CAP newest turns). Throws on a database error. */
export async function supportThread(o: { accountId: string; threadId: string; from: string; to: string }) {
  const rows = await getDb().all<TurnRow>(
    `SELECT id, tenant_id, account_id, thread_id, created_at, meta FROM agent_turns WHERE account_id = ? AND thread_id = ? AND meta LIKE ? AND created_at >= ? AND created_at < ? ORDER BY id DESC LIMIT ${SUPPORT_THREAD_CAP}`,
    [o.accountId, o.threadId, '%"turn_context"%', o.from, o.to],
  );
  const hidden = anCuaAccount(o.accountId);
  const items: SupportTimelineRow[] = [];
  for (const r of [...rows].reverse()) {
    const m = parseMeta(r.meta);
    const d = diagOfMeta(m);
    if (!d) continue;
    const ev = await loadTurnEvidence(r);
    const s = scoreTurn(ev);
    const w = hidden ? null : await windowMessages(r);
    items.push({
      turn_id: Number(r.id),
      tc_turn_id: String(d.turn_id),
      at: String(r.created_at),
      user_excerpt: w ? excerpt(w.user) : null,
      intent: intentOf(m),
      tc: { message_count: Number(d.message_count) || 0, job_count: Number(d.job_count) || 0, jobs_complete: d.jobs_complete !== false, ref_count: Number(d.ref_count) || 0, truncated: !!d.truncated, route: typeof d.route === "string" ? d.route : null, tc_route: typeof d.tc_route === "string" ? d.tc_route : null },
      tools: ev.tools.slice(0, 12).map(String),
      reply_excerpt: hidden ? null : excerpt(ev.reply),
      content_hidden: hidden,
      adherence: { score: s.score, pass: s.pass, fail: s.fail, fail_codes: s.fail_codes, checks: s.checks },
    });
  }
  return { items, scan_capped: rows.length >= SUPPORT_THREAD_CAP };
}

// ---------- ③ one turn ----------
export type SupportTurnRow = TurnRow & { input_tokens?: number | null };
type FullBlocked = { code: string; message: string; hint: string; help_code: string };

/** THUẦN: the case code pasted into a support ticket (codes only) */
export const caseCode = (r: { id: number; tenant_id: number; account_id: string; created_at: string }, failCodes: readonly string[]): string =>
  `turn=${r.id};tenant=${r.tenant_id};account=${r.account_id};at=${r.created_at};fail=${failCodes.length ? failCodes.join(",") : "-"}`;

// [2026-10-24 09:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-W6 — ONE predicate: may the dashboard operator see the number's message text (real Turn Context XML)? Change here to switch the policy.
export function operatorMaySeeText(accountId: string): boolean {
  return !anCuaAccount(accountId);
}

/** The four blocks of one turn. `full` = "Hiện đầy đủ tin" (the route logs it); a tenant number's text stays hidden while DASHBOARD_TENANT_REDACT is on. Null ⇒ no diagnostic. */
export async function supportTurn(r: SupportTurnRow, acc: AccountConfig | null, full: boolean, helpCode: string, now = new Date()) {
  const m = parseMeta(r.meta);
  const d = diagOfMeta(m);
  if (!d) return null;
  const ev = await loadTurnEvidence(r);
  const score = scoreTurn(ev);
  const steps = await getDb()
    .all<{ tool_calls: string; tool_errors: string }>("SELECT tool_calls, tool_errors FROM agent_steps WHERE turn_id = ? ORDER BY attempt ASC, step_number ASC, id ASC", [r.id])
    .catch(() => [] as { tool_calls: string; tool_errors: string }[]);
  const errNames = new Set<string>();
  const called: string[] = [];
  // [2026-10-24 11:59 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 B2 — the brain codes each tool call names in its input (codes only) + the source it reads, to join pass B with the Scope picks
  const calledRefs: string[][] = [];
  for (const s of steps) {
    try {
      for (const c of JSON.parse(s.tool_calls || "[]") as { name?: string; input?: unknown }[])
        if (c?.name) {
          called.push(String(c.name));
          calledRefs.push(refsOfToolInput(c.input));
        }
    } catch {
      /* broken JSON = no tool */
    }
    try {
      for (const e of JSON.parse(s.tool_errors || "[]") as { name?: string }[]) if (e?.name) errNames.add(String(e.name));
    } catch {
      /* broken JSON = no error */
    }
  }
  const routerTool = ev.tools.length && ev.tools[0] !== called[0] ? ev.tools[0]! : null;
  // S134-C6 B2: the router's own tool reads the document the Turn Context pointed at (diag.doc_ref); ms is not recorded per tool (agent_steps has no timing) ⇒ null, never guessed
  const routerRefs = typeof d.doc_ref === "string" && d.doc_ref ? [d.doc_ref] : [];
  const tools = [
    ...(routerTool ? [{ name: routerTool, ok: true, by: "router" as const, refs: routerRefs, source: sourceOfTool(routerTool), ms: null as number | null }] : []),
    ...called.slice(0, 20).map((name, i) => ({ name, ok: !errNames.has(name), by: "model" as const, refs: calledRefs[i] ?? [], source: sourceOfTool(name), ms: null as number | null })),
  ];

  const { snapshot, snapshot_until, ...diagRest } = d;
  const live = !!snapshot && !!snapshot_until && Date.parse(snapshot_until) > now.getTime();
  const hidden = anCuaAccount(String(r.account_id));
  const w = hidden ? null : await windowMessages(r);
  let fullBlocked: FullBlocked | null = null;
  if (full && hidden) fullBlocked = { code: "full_text_tenant_redacted", message: "Nội dung tin của số thuộc doanh nghiệp đang được ẩn trên dashboard cell.", hint: "Xem nội dung qua Bot Studio của doanh nghiệp đó.", help_code: helpCode };
  const showFull = full && !hidden;
  const said = {
    content_hidden: hidden,
    full: showFull,
    text: hidden ? AN_NOI_DUNG : showFull ? ev.reply : maskText(ev.reply),
    user: hidden ? AN_NOI_DUNG : showFull ? (w?.user ?? "") : maskText(w?.user ?? ""),
    ...(fullBlocked ? { full_blocked: fullBlocked } : {}),
  };
  const req = m.request;
  return {
    head: {
      turn_id: Number(r.id),
      tc_turn_id: String(d.turn_id),
      at: String(r.created_at),
      tenant_id: Number(r.tenant_id),
      account_id: String(r.account_id),
      account_label: supportAccountLabel(acc, String(r.account_id)),
      thread_ref: threadRef(String(r.account_id), String(r.thread_id)),
      thread_label: supportThreadLabel(String(r.account_id), String(r.thread_id), undefined),
      input_tokens: Number(r.input_tokens ?? 0) || 0,
    },
    saw: {
      ...diagRest,
      snapshot: live ? maskText(String(snapshot)) : null,
      snapshot_until: snapshot_until ?? null,
      ...(live ? {} : { rebuild_hint: snapshot ? "Ảnh chụp XML đã hết hạn giữ. \"Tái dựng\" dùng dữ liệu hôm nay, có thể khác lúc lượt chạy." : "Không có ảnh chụp XML cho lượt này. \"Tái dựng\" dùng dữ liệu hôm nay, có thể khác lúc lượt chạy." }),
    },
    did: {
      intent: intentOf(m),
      door: m.door ?? null,
      inbox: m.inbox ?? null,
      request: req ? { kind: req.kind ?? null, decision: req.decision ?? null, asked: !!req.asked, slots_missing: Array.isArray(req.slots_missing) ? req.slots_missing.slice(0, 8) : [] } : null,
      route: typeof d.route === "string" ? d.route : null,
      tc_route: d.tc_route ?? null,
      tc_prefer: d.tc_prefer ?? null,
      route_why: d.route_why ?? null,
      prev_open_ask: ev.prevOpenAsk,
      tools,
    },
    said,
    score,
    case_code: caseCode({ id: Number(r.id), tenant_id: Number(r.tenant_id), account_id: String(r.account_id), created_at: String(r.created_at) }, score.fail_codes),
  };
}

// ---------- ④ adherence ----------
export type CheckRate = { id: string; pass: number; fail: number; rate: number | null };
const ratesOf = (s: AdherenceSummary): CheckRate[] =>
  TCA_IDS.map((id) => {
    const b = s.by_check[id] ?? { pass: 0, fail: 0 };
    return { id, pass: b.pass, fail: b.fail, rate: b.pass + b.fail ? Math.round((b.pass / (b.pass + b.fail)) * 1000) / 1000 : null };
  });

/** the tc-adherence@1 scoreboard of a scope over the last `days` days: summary, one summary per UTC day, per number, per check, failed turns per check (≤ 20) */
export async function supportAdherence(scope: { tenantId: number | null; accountId: string | null }, days: number, accounts: Map<string, AccountConfig>, now = new Date()) {
  const to = now.toISOString();
  const from = new Date(now.getTime() - days * 86_400_000).toISOString();
  const { summary, rows } = await scoreTurnsInRange(scope, from, to, SUPPORT_SCAN_CAP);
  const perDay = new Map<string, AdherenceSummary>();
  const perAcc = new Map<string, AdherenceSummary>();
  const failed: Record<string, { turn_id: number; account_id: string; thread_ref: string; at: string }[]> = {};
  for (const { row, score } of rows) {
    const diag = diagOfMeta(parseMeta(row.meta));
    const day = String(row.created_at).slice(0, 10);
    addToSummary(perDay.get(day) ?? (perDay.set(day, emptySummary()), perDay.get(day)!), score, diag);
    const acc = String(row.account_id);
    addToSummary(perAcc.get(acc) ?? (perAcc.set(acc, emptySummary()), perAcc.get(acc)!), score, diag);
    for (const [id, v] of Object.entries(score.checks)) {
      if (v !== "fail") continue;
      const list = (failed[id] ??= []);
      if (list.length < 20) list.push({ turn_id: Number(row.id), account_id: acc, thread_ref: threadRef(acc, String(row.thread_id)), at: String(row.created_at) });
    }
  }
  return {
    from,
    to,
    days,
    summary,
    checks: ratesOf(summary),
    series: [...perDay.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, s]) => ({ day, turns: s.turns, scored: s.scored, pass: s.pass, fail: s.fail, rate: s.rate })),
    by_account: [...perAcc.entries()].map(([id, s]) => ({ account_id: id, account_label: supportAccountLabel(accounts.get(id) ?? null, id), turns: s.turns, rate: s.rate, fail: s.fail })).sort((a, b) => b.turns - a.turns),
    failed,
    scanned: rows.length,
    scan_capped: rows.length >= SUPPORT_SCAN_CAP,
  };
}

// ---------- ⑤ "Tra phạm vi" (PHASE-0.134 S134-C6, doc 50 §9) ----------
// [2026-10-24 11:59 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 B4 — one turn as six steps (Turn Context ⇒ Journal ⇒ Scope ⇒ pass B ⇒ Context ⇒ answer) and a day list; read-only,
// built from supportTurn (same redaction, same evidence) + diag.scope / block_tokens. No table, no user text beyond what supportTurn already releases.
type ScopeTool = { name: string; ok: boolean; by: "router" | "model"; refs: string[]; source: string; ms: number | null };
/** extract the <Scope> element from a (masked) snapshot, "" when absent */
export const scopeXmlOf = (snapshot: string | null): string => {
  if (!snapshot) return "";
  const a = snapshot.indexOf("<Scope");
  const b = snapshot.indexOf("</Scope>", a);
  return a >= 0 && b > a ? snapshot.slice(a, b + 8) : "";
};
/** the "Tra phạm vi" view of one turn; null ⇒ no diagnostic */
export async function supportScope(r: SupportTurnRow, acc: AccountConfig | null, helpCode: string, now = new Date()) {
  const t = await supportTurn(r, acc, false, helpCode, now);
  if (!t) return null;
  const saw = t.saw as TurnContextDiag & { snapshot: string | null };
  const sc = saw.scope ?? null;
  const tools = t.did.tools as ScopeTool[];
  const vs = readsVsScope(sc?.selected ?? [], tools);
  const journalChecks = (saw.source_checks ?? []).filter((c) => c.source === "journal");
  const bt = saw.block_tokens ?? null;
  return {
    head: t.head,
    said: { content_hidden: t.said.content_hidden, user: t.said.user },
    score: { score: t.score.score, pass: t.score.pass, fail: t.score.fail, fail_codes: t.score.fail_codes },
    case_code: t.case_code,
    steps: {
      turn_context: { messages: saw.message_count, truncated: saw.truncated, sources_ok: (saw.source_checks ?? []).filter((c) => c.status === "ok").length, sources: (saw.source_checks ?? []).length, build_ms: saw.build_ms, valid: saw.valid },
      journal: { refs: (saw.refs ?? []).length, ambiguous: !!saw.ambiguous, status: journalChecks[0]?.status ?? "skipped", ms: journalChecks[0]?.ms ?? null },
      scope: sc ? { intent: sc.intent, candidates: sc.candidates, above: sc.above ?? sc.top.filter((x) => x.score >= sc.threshold).length, selected: sc.selected.length, threshold: sc.threshold, limit: sc.limit } : null,
      pass_b: { tools: tools.length, read_selected: vs.read_selected, selected: sc?.selected.length ?? 0, outside: vs.outside, unread: vs.unread },
      context: bt ? { tc_tokens: bt.total, turn_tokens: t.head.input_tokens } : { tc_tokens: saw.token_estimate ?? null, turn_tokens: t.head.input_tokens },
      answer: { route: t.did.route, tc_route: t.did.tc_route, door_open: t.did.door?.open ?? null },
    },
    candidates: (sc?.top ?? []).map((c) => {
      const picked = sc!.selected.includes(c.ref);
      const read = tools.some((x) => x.refs.some((rf) => rf.replace(/@v\d+$/i, "").toUpperCase() === c.ref.replace(/@v\d+$/i, "").toUpperCase()));
      return { ...c, parts: c.parts ?? null, result: picked ? (read ? "selected_read" : "selected") : c.score >= sc!.threshold ? "above_no_slot" : "below" };
    }),
    reads: tools,
    tokens: bt,
    scope_xml: scopeXmlOf(saw.snapshot ?? null),
  };
}
/** one row per turn of a day window (scope ⇒ pass B match), ≤ cap turns */
export async function supportScopeDay(scope: { tenantId: number | null; accountId: string | null }, from: string, to: string, accounts: Map<string, AccountConfig>, cap = 200) {
  const { rows } = await scoreTurnsInRange(scope, from, to, cap);
  const items: { turn_id: number; at: string; account_id: string; account_label: string; intent: string | null; candidates: number; selected: number; read_selected: number; outside: number; tc_tokens: number | null; turn_tokens: number; score: number | null }[] = [];
  for (const { row, score } of rows) {
    const d = diagOfMeta(parseMeta(row.meta));
    if (!d) continue;
    const steps = await getDb().all<{ tool_calls: string }>("SELECT tool_calls FROM agent_steps WHERE turn_id = ?", [row.id]).catch(() => [] as { tool_calls: string }[]);
    const reads: { refs: string[] }[] = d.doc_ref ? [{ refs: [d.doc_ref] }] : [];
    for (const s of steps) {
      try {
        for (const c of JSON.parse(s.tool_calls || "[]") as { input?: unknown }[]) reads.push({ refs: refsOfToolInput(c?.input) });
      } catch {
        /* broken JSON = no tool */
      }
    }
    const sel = d.scope?.selected ?? [];
    const vs = readsVsScope(sel, reads);
    items.push({ turn_id: Number(row.id), at: String(row.created_at), account_id: String(row.account_id), account_label: supportAccountLabel(accounts.get(String(row.account_id)) ?? null, String(row.account_id)), intent: d.scope?.intent ?? null, candidates: d.scope?.candidates ?? 0, selected: sel.length, read_selected: vs.read_selected, outside: vs.outside.length, tc_tokens: d.block_tokens?.total ?? d.token_estimate ?? null, turn_tokens: Number(row.input_tokens ?? 0) || 0, score: score.score });
  }
  const withScope = items.filter((x) => x.selected > 0);
  const sumSel = withScope.reduce((a, x) => a + x.selected, 0);
  return {
    from, to,
    items: items.sort((a, b) => (a.at < b.at ? 1 : -1)),
    summary: { turns: items.length, with_scope: withScope.length, avg_candidates: withScope.length ? Math.round((withScope.reduce((a, x) => a + x.candidates, 0) / withScope.length) * 10) / 10 : null, avg_selected: withScope.length ? Math.round((sumSel / withScope.length) * 10) / 10 : null, read_selected_rate: sumSel ? Math.round((withScope.reduce((a, x) => a + x.read_selected, 0) / sumSel) * 1000) / 1000 : null, outside_turns: items.filter((x) => x.outside > 0).length },
    scanned: rows.length,
    scan_capped: rows.length >= cap,
  };
}

// ---------- ⑥ "Dán mã lượt" — turn_hash ⇒ turn (PHASE-0.136 S136-M4b, owner "ok rồi" 2026-10-25 01:32 PM) ----------
// [2026-10-25 01:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C8 — the site shows a 12-hex "mã lượt" per knowledge read (MCP audit): substr( sha256( scope.turnId ), 0, 12 ), scope.turnId = the cell trace id =
// diag.turn_id of the turn. One-way, so the cell finds it by hashing the trace ids of the turns inside the diagnostic window. Read-only, same tenant / redaction rules as /support/scope/:id.
export const TURN_HASH_RE = /^[0-9a-f]{12}$/;
/** PURE: the code the site prints for a trace id (UTF-8, as-is, first 12 hex of sha256) */
export const turnHashOf = (traceId: string): string => createHash("sha256").update(String(traceId), "utf8").digest("hex").slice(0, 12);
/** a pasted code ⇒ lower-cased 12 hex, or null (spaces and a leading "turn_hash=" are tolerated) */
export function normalizeTurnHash(raw: string): string | null {
  const s = String(raw ?? "").trim().toLowerCase().replace(/^turn[_-]?hash\s*[=:]\s*/, "").replace(/\s+/g, "");
  return TURN_HASH_RE.test(s) ? s : null;
}
/** find the turn whose trace id hashes to `hash` inside the diagnostic window (newest first, ≤ SUPPORT_SCAN_CAP rows); tenantId null ⇒ every tenant the operator may see */
export async function supportTurnByHash(hash: string, tenantId: number | null, retentionHours: number, now = new Date()): Promise<{ turn_id: number; tenant_id: number; account_id: string; at: string } | { not_found: true; scanned: number; capped: boolean; window_h: number }> {
  const hours = Math.max(1, Math.min(168, Math.trunc(retentionHours) || 168));
  const from = new Date(now.getTime() - hours * 3_600_000).toISOString();
  const where = ["meta LIKE ?", "created_at >= ?"];
  const args: (string | number)[] = ['%"turn_context"%', from];
  if (tenantId !== null) (where.push("tenant_id = ?"), args.push(tenantId));
  const rows = await getDb().all<TurnRow>(`SELECT id, tenant_id, account_id, thread_id, created_at, meta FROM agent_turns WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT ${SUPPORT_SCAN_CAP}`, args);
  for (const r of rows) {
    const d = diagOfMeta(parseMeta(r.meta));
    if (d && typeof d.turn_id === "string" && d.turn_id && turnHashOf(d.turn_id) === hash) return { turn_id: Number(r.id), tenant_id: Number(r.tenant_id), account_id: String(r.account_id), at: String(r.created_at) };
  }
  return { not_found: true, scanned: rows.length, capped: rows.length >= SUPPORT_SCAN_CAP, window_h: hours };
}
