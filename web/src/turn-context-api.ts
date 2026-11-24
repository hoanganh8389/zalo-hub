/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 03:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-C3 — client of /api/tuning/context (types mirror src/server/routes/turn-context-routes.ts). Own fetch because
// these routes answer the four R-ERROR-UX fields as an object (the shared `request()` reads `error` as a string). 401 ⇒ back to /login like everywhere else.

export type TcError = { code: string; message: string; hint: string; help_code: string; status: number };

export class TcApiError extends Error {
  constructor(readonly info: TcError) {
    super(info.message);
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { credentials: "same-origin", ...init, headers: { "content-type": "application/json", ...init.headers } });
  } catch {
    throw new TcApiError({ code: "network_error", message: "Không kết nối được tới cell.", hint: "Kiểm tra mạng rồi tải lại trang.", help_code: "turn_context", status: 0 });
  }
  if (res.status === 401) {
    if (window.location.pathname !== "/login") window.location.assign("/login");
    throw new TcApiError({ code: "not_logged_in", message: "Chưa đăng nhập dashboard.", hint: "Đăng nhập lại rồi mở trang này.", help_code: "turn_context", status: 401 });
  }
  const data = (await res.json().catch(() => ({}))) as { error?: unknown };
  if (!res.ok) {
    const e = data.error as Partial<TcError> | string | undefined;
    if (e && typeof e === "object" && e.code) throw new TcApiError({ code: e.code, message: e.message ?? `Lỗi ${res.status}`, hint: e.hint ?? "Tải lại trang.", help_code: e.help_code ?? "turn_context", status: res.status });
    throw new TcApiError({ code: res.status === 403 ? "permission_denied" : "http_error", message: typeof e === "string" ? e : `Lỗi ${res.status}`, hint: "Tải lại trang; nếu lặp, xem log cell.", help_code: "turn_context", status: res.status });
  }
  return data as T;
}

export type TcScope = { tenants: { tenant_id: number; label: string; accounts: { account_id: string; label: string }[] }[] };

export type TcConfigItem = {
  key: string;
  label: string;
  hint: string;
  kind: "number" | "boolean";
  min: number | null;
  max: number | null;
  unit: string | null;
  read_only: boolean;
  value: number | boolean;
  cell_value: number | boolean;
  source: "tenant default" | "number override";
  updated_at: string | null;
};
export type TcConfig = { scope: "number" | "tenant_default"; account: { account_id: string; label: string; tenant_id: number } | null; items: TcConfigItem[]; invariants: { include_file_content: false; diag_redact: true }; warnings: string[] };

export type TcSourceCheck = { source: string; status: "ok" | "unavailable" | "skipped"; ms: number; detail?: string };
export type TcTurn = {
  turn_db_id: number;
  created_at: string;
  tenant_id: number;
  account_id: string;
  account_label: string;
  thread_id: string;
  thread_label: string;
  turn_id: string;
  built_at: string;
  message_count: number;
  truncated: boolean;
  job_count: number;
  jobs_complete: boolean;
  ref_count: number;
  refs: string[];
  source_checks: TcSourceCheck[];
  token_estimate: number;
  build_ms: number;
  policy_version: string;
  route: string | null;
  valid: boolean;
  errors?: string[];
};
export type TcTurns = {
  total: number;
  limit: number;
  offset: number;
  scan_capped: boolean;
  counters: { turns: number; jobs_latest: number; jobs_incomplete: number; direct: number; truncated: number; invalid: number; file_content_bytes: number };
  threads: { thread_id: string; label: string; turns: number }[];
  items: TcTurn[];
};
export type TcDiag = Omit<TcTurn, "turn_db_id" | "created_at" | "tenant_id" | "account_id" | "account_label" | "thread_id" | "thread_label">;
export type TcRebuild = { xml_redacted: string; diag: TcDiag; validation: { valid: boolean; errors: string[] }; rebuilt_at: string; label: string };
export type TcTurnDetail = { item: TcTurn; xml_redacted: string; rebuild: ({ ok: true } & Omit<TcRebuild, "xml_redacted">) | { ok: false; error: Omit<TcError, "status"> } };

export type TcEvalCheck = { name: string; expected: string; actual: string; pass: boolean };
export type TcEvalResult =
  | { case: string; status: "runtime_only"; title: string; how: string }
  | { case: string; status: "pass" | "fail"; title: string; route: string | null; checks: TcEvalCheck[]; ms: number };

// [2026-10-24 05:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S4 (doc 35 "Tra lượt") — types of /api/tuning/context/support/* (mirror src/server/turn-context-support.ts)
export type TcaVerdict = "pass" | "fail" | "na";
export type TcAdherence = { v: 1; checks: Partial<Record<string, TcaVerdict>>; fail_codes: string[]; pass: number; fail: number; score: number | null };
export type TcIntent = { source: string | null; kind: string | null; conf: number | null } | null;
export type TcSupportConversation = { account_id: string; account_label: string; thread_ref: string; thread_label: string; turns: number; failed_turns: number; scored_turns: number; last_at: string };
export type TcSupportSearch = { conversations: TcSupportConversation[]; matched_accounts: number; scanned: number; scan_capped: boolean; score_capped: boolean; from: string; to: string; retention_h: number };
export type TcSupportTimelineRow = {
  turn_id: number;
  tc_turn_id: string;
  at: string;
  user_excerpt: string | null;
  intent: TcIntent;
  tc: { message_count: number; job_count: number; jobs_complete: boolean; ref_count: number; truncated: boolean; route: string | null; tc_route: string | null };
  tools: string[];
  reply_excerpt: string | null;
  content_hidden: boolean;
  adherence: { score: number | null; pass: number; fail: number; fail_codes: string[]; checks: TcAdherence["checks"] };
};
export type TcSupportThread = { items: TcSupportTimelineRow[]; scan_capped: boolean; account_id: string; thread_ref: string; from: string; to: string; retention_h: number };
// [2026-10-24 11:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C1 — scope-resolver@1 pass A, as kept in diag.scope (codes and numbers only)
export type TcScopeDiag = { contract: string; intent: string; candidates: number; selected: string[]; threshold: number; limit: number; top: { ref: string; kind: string; score: number; why: string[] }[] };
export type TcSupportTurn = {
  head: { turn_id: number; tc_turn_id: string; at: string; tenant_id: number; account_id: string; account_label: string; thread_ref: string; thread_label: string; input_tokens: number };
  saw: TcDiag & { doc_ref?: string | null; ambiguous?: boolean; open_job_refs?: string[]; stale_count?: number; expired_count?: number; tc_route?: string | null; tc_prefer?: string | null; route_why?: string | null; snapshot: string | null; snapshot_until: string | null; rebuild_hint?: string; /* [2026-10-24 11:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C1 scope-resolver@1 */ scope?: TcScopeDiag };
  did: {
    intent: TcIntent;
    door: { open: boolean; why?: string[]; source?: string; kind?: string | null; conf?: number | null; tasks?: number; intent_miss?: string; plan_miss?: string } | null;
    inbox: { job_id: string; status: string; live: boolean; why: string; idle_min: number; road: string } | null;
    request: { kind: string | null; decision: unknown; asked: boolean; slots_missing: string[] } | null;
    route: string | null;
    tc_route: string | null;
    tc_prefer: string | null;
    route_why: string | null;
    prev_open_ask: boolean;
    tools: { name: string; ok: boolean; by: "router" | "model" }[];
  };
  said: { content_hidden: boolean; full: boolean; text: string; user: string; full_blocked?: Omit<TcError, "status"> };
  score: TcAdherence;
  case_code: string;
  retention_h: number;
};
export type TcSummary = { turns: number; scored: number; pass: number; fail: number; rate: number | null; by_check: Record<string, { pass: number; fail: number }>; ref_hallucination: number; asked_known: number; truncated: number; source_unavailable: number };
export type TcSupportAdherence = {
  from: string;
  to: string;
  days: number;
  summary: TcSummary;
  checks: { id: string; pass: number; fail: number; rate: number | null }[];
  series: { day: string; turns: number; scored: number; pass: number; fail: number; rate: number | null }[];
  by_account: { account_id: string; account_label: string; turns: number; rate: number | null; fail: number }[];
  failed: Record<string, { turn_id: number; account_id: string; thread_ref: string; at: string }[]>;
  scanned: number;
  scan_capped: boolean;
  retention_h: number;
};

// [2026-10-25 12:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 — types of "Tra phạm vi" (/support/scope/:id, /support/scope-day; mirror supportScope / supportScopeDay of src/server/turn-context-support.ts)
export type TcScopeSource = "vault" | "sheet" | "journal" | "kg" | "other";
export type TcScopeResult = "selected_read" | "selected" | "above_no_slot" | "below";
export type TcScopeCandidate = { ref: string; kind: string; score: number; parts: [number, number, number, number, number] | null; why: string[]; result: TcScopeResult };
export type TcScopeRead = { name: string; ok: boolean; by: "router" | "model"; refs: string[]; source: TcScopeSource; ms: number | null };
export type TcBlockTokens = { recent: number; jobs: number; pending: number; references: number; scope: number; session: number; total: number };
export type TcSupportScope = {
  head: TcSupportTurn["head"];
  said: { content_hidden: boolean; user: string };
  score: { score: number | null; pass: number; fail: number; fail_codes: string[] };
  case_code: string;
  steps: {
    turn_context: { messages: number; truncated: boolean; sources_ok: number; sources: number; build_ms: number; valid: boolean };
    journal: { refs: number; ambiguous: boolean; status: string; ms: number | null };
    scope: { intent: string; candidates: number; above: number; selected: number; threshold: number; limit: number } | null;
    pass_b: { tools: number; read_selected: number; selected: number; outside: string[]; unread: string[] };
    context: { tc_tokens: number | null; turn_tokens: number };
    answer: { route: string | null; tc_route: string | null; door_open: boolean | null };
  };
  candidates: TcScopeCandidate[];
  reads: TcScopeRead[];
  tokens: TcBlockTokens | null;
  scope_xml: string;
  retention_h: number;
};
export type TcScopeDayItem = { turn_id: number; at: string; account_id: string; account_label: string; intent: string | null; candidates: number; selected: number; read_selected: number; outside: number; tc_tokens: number | null; turn_tokens: number; score: number | null };
export type TcSupportScopeDay = {
  from: string;
  to: string;
  date: string | null;
  items: TcScopeDayItem[];
  summary: { turns: number; with_scope: number; avg_candidates: number | null; avg_selected: number | null; read_selected_rate: number | null; outside_turns: number };
  scanned: number;
  scan_capped: boolean;
  retention_h: number;
};

// [2026-10-25 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C8 — "Dán mã lượt": the 12-hex code of the website's Phạm vi tri thức line ⇒ the turn it came from
export type TcScopeByHash = { turn_id: number; tenant_id: number; account_id: string; at: string; retention_h: number };

const qs = (o: Record<string, string | number | undefined | null>): string => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

export const tcApi = {
  scope: () => call<TcScope>("/api/tuning/context/scope"),
  config: (account?: string) => call<TcConfig>(`/api/tuning/context/config${qs({ account })}`),
  saveConfig: (body: { account?: string | null; values: Record<string, number | boolean | null>; validate_only?: boolean }) =>
    call<TcConfig & { ok: true; validate_only?: boolean }>("/api/tuning/context/config", { method: "PATCH", body: JSON.stringify(body) }),
  turns: (f: { tenant?: string; account?: string; thread?: string; from?: string; to?: string; q?: string; limit?: number; offset?: number }) => call<TcTurns>(`/api/tuning/context/turns${qs(f)}`),
  turn: (turnDbId: number) => call<TcTurnDetail>(`/api/tuning/context/turns/${encodeURIComponent(String(turnDbId))}`),
  preview: (body: { turnDbId: number } | { tenantId: number; accountId: string; threadId: string }) => call<TcRebuild & { ok: true }>("/api/tuning/context/preview", { method: "POST", body: JSON.stringify(body) }),
  // [2026-10-24 09:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-W6 — the gated door of the real XML (password + pledge each time)
  xmlReal: (body: { kind: "view" | "copy" | "export"; turn_id: number; password: string; pledge: true }) => call<{ ok: true; xml: string }>("/api/tuning/context/xml-real", { method: "POST", body: JSON.stringify(body) }),
  evalCase: (id: string) => call<{ ok: true; result: TcEvalResult }>("/api/tuning/context/eval", { method: "POST", body: JSON.stringify({ case: id }) }),
  // [2026-10-24 05:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S4 — Tra lượt: GET only (full=1 = "Hiện đầy đủ tin", the cell logs it)
  supportSearch: (f: { tenant?: string; q?: string; from?: string; to?: string; fail?: boolean }) => call<TcSupportSearch>(`/api/tuning/context/support/search${qs({ tenant: f.tenant, q: f.q, from: f.from, to: f.to, fail: f.fail ? 1 : undefined })}`),
  supportThread: (f: { tenant?: string; account: string; thread: string; from?: string; to?: string }) => call<TcSupportThread>(`/api/tuning/context/support/thread${qs(f)}`),
  supportTurn: (turnDbId: number, f: { tenant?: string; full?: boolean } = {}) => call<TcSupportTurn>(`/api/tuning/context/support/turn/${encodeURIComponent(String(turnDbId))}${qs({ tenant: f.tenant, full: f.full ? 1 : undefined })}`),
  supportAdherence: (f: { tenant?: string; account?: string; days?: number }) => call<TcSupportAdherence>(`/api/tuning/context/support/adherence${qs(f)}`),
  // [2026-10-25 12:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 — Tra phạm vi: one turn's six steps + one day's list (GET only, same error envelope)
  supportScope: (turnDbId: number, f: { tenant?: string } = {}) => call<TcSupportScope>(`/api/tuning/context/support/scope/${encodeURIComponent(String(turnDbId))}${qs({ tenant: f.tenant })}`),
  // [2026-10-25 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C8 — resolve a pasted turn_hash (hash already normalised by normalizeTurnHash)
  supportScopeByHash: (hash: string, f: { tenant?: string; account?: string } = {}) => call<TcScopeByHash>(`/api/tuning/context/support/scope-by-hash${qs({ hash, tenant: f.tenant, account: f.account })}`),
  supportScopeDay: (f: { tenant?: string; account?: string; date?: string }) => call<TcSupportScopeDay>(`/api/tuning/context/support/scope-day${qs(f)}`),
};

export const tcErrorOf = (e: unknown): TcError =>
  e instanceof TcApiError ? e.info : { code: "client_error", message: e instanceof Error ? e.message.slice(0, 120) : "Lỗi không rõ.", hint: "Tải lại trang.", help_code: "turn_context", status: 0 };
