/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 02:46 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B1 (turn-context@1, R-TURN-CONTEXT TC-1…12, doc 20) — the ONE interface both lanes code against:
// BC builds it (build.ts …), CU reads the diagnostic + calls the read-only preview. Ephemeral projection, never a store (TC-2); file content never in it (TC-3).

export const TURN_CONTEXT_CONTRACT = "turn-context@1.0.0";
export const TURN_CONTEXT_POLICY_VERSION = "1";

/** the Job Ledger statuses that count as "đang chạy" (same set as quest-inbox OPEN) */
export const TURN_CONTEXT_OPEN_STATUSES = ["queued", "running", "waiting_approval", "retryable_failed", "blocked_permission"] as const;

export type TurnContextRole = "owner" | "staff" | "customer";

/** What the builder needs — taken from the authenticated axis, NEVER from the message text (TC-4) */
export type TurnContextInput = {
  tenantId: number;
  accountId: string;
  threadId: string;
  /** user_hash of the principal (64 hex) — "" for a guest */
  userRef: string;
  role: TurnContextRole;
  modes?: readonly string[];
  channel: "zalo" | "twinchat" | "gpt" | "messenger" | string;
  isGroup: boolean;
  // [2026-10-24 02:58 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B2 — additive: a customer in a group sees only their OWN messages (doc 20 §6); raw id, compared only, never rendered
  /** sender id of the current message (group customer filter); never written into the XML */
  senderId?: string;
  /** the turn's trace id; the diagnostic `turn_id` */
  traceId: string;
  /** the messages of THIS batch (the current turn), oldest → newest; the last one is the current message (TC-5) */
  current: readonly { id: string; text: string; at: string; fileName?: string; images?: number }[];
  /** job-request@1 <yeu_cau> of the turn, when already built (nested verbatim) */
  requestXml?: string;
  now: Date;
  /** effective tuning (tenant default → number override) */
  settings: TurnContextSettings;
  /** preview / tái dựng: no diagnostic write, no site write, never a tool (TC-11) */
  dryRun?: boolean;
  // [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B4 (D141-7, doc 20 §5.1) — câu hỏi mở của lượt trước (meta.open_ask) đã phân loại với tin hiện tại; vắng ⇒ không có câu hỏi mở
  openAsk?: TcOpenAsk | null;
};

export type TurnContextSettings = {
  enabled: boolean;
  maxRecent: number; // 1..50
  preserveLatest: number; // 1..20, ≤ maxRecent
  tokenBudget: number; // 500..16000 (estimate = chars / 4)
  jobLimit: number; // 1..50
  includeJobs: boolean;
  diagRetentionH: number; // 0..168
  /** hours an expired confirm card stays revivable (1..72) — R-ONE-ASK */
  reviveWindowH?: number;
  /** D132-21: hours a redacted XML snapshot is kept for support (0 = off, ≤ 168) */
  snapshotH?: number;
};

export const TURN_CONTEXT_DEFAULTS: TurnContextSettings = { enabled: true, maxRecent: 20, preserveLatest: 6, tokenBudget: 4000, jobLimit: 10, includeJobs: true, diagRetentionH: 168, reviveWindowH: 24, snapshotH: 0 }; // D132-22 168 h · [2026-10-24 05:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S3/S5 (doc 35, 55; D132-21…23 chủ "ok, code nhé")

export type TcMessage = { id: string; role: "user" | "assistant"; at: string; text: string; current?: boolean; attachments: TcAttachment[]; images?: number };

/** a file the person sent / the assistant delivered — reference only (TC-3) */
export type TcAttachment = {
  journal_ref: string | null; // TL-… / JE-… ; null = not resolved yet (file newer than the register)
  version_ref: string | null; // "TL-7215@v1"
  root_ref?: string | null;
  mime: string;
  filename: string;
  source_message_ref: string;
  lookup_hint: string;
  ambiguous?: boolean; // ≥ 2 register rows match ⇒ ask, never guess (TC-8)
};

// [2026-10-24 09:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B4b (phối hợp PHASE-0.130 W6-1, ca 2026-10-23 22:31 số 100006) — an open status is not "đang làm": a job nobody moves (waiting with no question, no permission, idle) carries live=false + why
export type TcJob = { id: string; journal_ref: string | null; status: string; updated_at: string; title: string; next_action: string | null; thread_ref?: string; live?: boolean; stale_why?: string; idle_min?: number; ask_id?: string; ask_kind?: string; ask_expires_at?: string };
// [2026-10-24 04:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B14 (R-ONE-ASK cùng C3: thẻ xác nhận "start" 15 phút; thẻ hết hạn mở lại được) — a job stopped because its "start" confirm card expired (cancelled · confirm_expired), still revivable inside the revive window
// [2026-10-24 09:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B15 (ca 14114→14115: "ok em" mở lượt mới khi file của lượt trước còn đang dựng; pending-files.ts của 0.130)
export type TcPendingFile = { format: string; since_s: number };
// [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B4 (D141-7, doc 20 §5.1) — câu hỏi mở của lượt trước + tin mới là gì với nó: answer (trả lời) · go (ok) · request (YÊU CẦU MỚI, câu hỏi cũ bỏ) · stop
export type TcOpenAsk = { kind: "answer" | "go" | "request" | "stop"; ask_kind: string; age_s: number };
export type TcExpiredAsk = { id: string; journal_ref: string | null; title: string; expired_at: string; revivable: boolean };

export type TcReference = { kind: "document" | "job" | "notebook" | "sheet" | "skill" | "other"; journal_ref: string; version_ref?: string | null; source_message_ref?: string | null; retrieval: string };

// [2026-10-25 09:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.135 C-18 — + "retrieve": the one doc_index lookup for need@1 (doc 30 §8)
export type TcSourceCheck = { source: "history" | "job_ledger" | "journal" | "session_compact" | "retrieve"; status: "ok" | "unavailable" | "skipped"; ms: number; detail?: string };

/** The diagnostic kept in agent_turns.meta.turn_context (TC-11) — codes and counts only, NEVER message text */
export type TurnContextDiag = {
  contract: typeof TURN_CONTEXT_CONTRACT;
  turn_id: string;
  built_at: string;
  message_count: number;
  truncated: boolean;
  job_count: number;
  jobs_complete: boolean;
  ref_count: number;
  refs: string[]; // TL-…@vN / JB-… codes (no titles)
  source_checks: TcSourceCheck[];
  token_estimate: number;
  build_ms: number;
  policy_version: string;
  /** filled after routing: "direct:read_document" · "direct:journal_get" · "status:journal_get" · "planner" · "chat" … */
  route: string | null;
  valid: boolean;
  errors?: string[];
  // [2026-10-24 05:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S3 (doc 55 §2) — codes and counts the tc-adherence scorer reads; never message text
  /** the document code the Turn Context pointed at (newest attachment / code in the window) */
  doc_ref?: string | null;
  /** an attachment matched ≥ 2 register rows (TC-8 ⇒ asking is right) */
  ambiguous?: boolean;
  /** open job codes / ids (≤ 10) */
  open_job_refs?: string[];
  /** open jobs that are not live (S132-B4b) */
  stale_count?: number;
  /** expired confirm cards (S132-B14) */
  expired_count?: number;
  /** the route the Turn Context itself decided (turnRoute), before the router */
  tc_route?: string | null;
  // [2026-10-24 09:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B15 (ca 14114→14115: "ok em" mở lượt mới khi file của lượt trước còn đang dựng; pending-files.ts của 0.130)
  /** files of an earlier turn of this chat still being built (format + age only, never the request text) */
  pending_files?: number;
  /** [2026-10-25 09:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.135 C-21 — codes of the <Retrieved> candidates (≤ 10, codes only): the tc-adherence scorer counts them as "seen" (TCA-5); never mixed into `refs` (TCA-2 / doc_ref) */
  retrieved_refs?: string[];
  /** the tool the Turn Context route preferred */
  tc_prefer?: string | null;
  /** why of the final route (noteTurnRoute) */
  route_why?: string | null;
  // [2026-10-24 11:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C1 (scope-resolver@1, doc 50) — pass A picks: which refs this turn should read first, with scores and why codes
  scope?: { contract: string; intent: string; candidates: number; selected: string[]; threshold: number; limit: number; above?: number; top: { ref: string; kind: TcReference["kind"]; score: number; parts?: [number, number, number, number, number]; why: string[] }[] };
  /** [2026-10-24 11:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 B3 — estimated tokens (chars / 4) of each XML block as built; recent = the rest */
  block_tokens?: { recent: number; jobs: number; pending: number; references: number; scope: number; session: number; total: number; /** PHASE-0.135 — absent when nothing was retrieved */ retrieved?: number };
  /** D132-21: redacted XML kept for support (≤ 8 KB) while snapshot_until is in the future; the cell never reads it back */
  snapshot?: string;
  snapshot_until?: string;
};

export type TurnContextResult = {
  xml: string;
  diag: TurnContextDiag;
  messages: TcMessage[];
  attachments: TcAttachment[];
  jobs: TcJob[];
  jobsComplete: boolean;
  references: TcReference[];
  /** R-ONE-ASK: confirm cards that expired inside the revive window (owner / staff only) */
  expiredAsks?: TcExpiredAsk[];
  pendingFiles?: TcPendingFile[];
};

/** Read-only preview / rebuild for the dashboard (CU): same build, dryRun, redacted XML */
// [2026-10-24 09:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-W6 — real XML field added (released only by the dashboard route)
export type TurnContextPreview = { xml_redacted: string; /** S132-W6: the XML as built (message text, goals, refs, filenames; never file content) — only the dashboard route may release it */ xml: string; diag: TurnContextDiag };
