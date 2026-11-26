/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 12:33 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B1 — brain-api@1 (doc 20 §1): the ONE door of the cell to the client's Journal.
// find · get · record · link are four logical functions mapped onto the site's `journal.*` tools — no new MCP tool, no copy of the journal, no LLM call here.
import type { HubMcpResult } from "../brain-core/mcp/hub-mcp-client.js";
import type { CallSiteToolOptions, SiteToolDescriptor, SiteToolScope } from "../brain-core/mcp/site-tools.js";
import type { PackReader } from "../brain-core/packs/store.js";

/** The site tools the four functions reach (the only place in the cell that may spell them) */
export const JOURNAL_TOOL = {
  find: "journal.find",
  get: "journal.get",
  record: "journal.record",
  derive: "journal.derive",
  void: "journal.void",
  file: "journal.file",
  mirror: "journal.mirror",
  purge: "journal.purge",
  summarize: "journal.summarize",
  deliver: "journal.deliver",
  // [2026-10-24 06:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-V3/E2/E3 — the five 0.133 doors (system tools of the cell: the model never writes meta / evidence / vault)
  metaSet: "journal.meta.set",
  evidenceRecord: "journal.evidence.record",
  vaultGet: "vault.get",
  vaultMaterialize: "vault.materialize",
  vaultRevision: "vault.revision",
} as const;
export type JournalToolName = (typeof JOURNAL_TOOL)[keyof typeof JOURNAL_TOOL];
export const JOURNAL_TOOL_PREFIX = "journal.";

/** `tools/call` door — callSiteTool by default; tests and old deps inject their fake here (same signature) */
export type BrainCall = (scope: SiteToolScope, name: string, args: Record<string, unknown>, o: CallSiteToolOptions) => Promise<HubMcpResult>;

/** The four door states (doc 20 §1 "Cửa") */
export type DoorState = "ready" | "missing" | "old" | "unread";
export type Door = { state: DoorState; reason: DoorReason | null; as_of: string | null; /** true when the state came from the site's own flag, false when inferred from the tool names */ from_site: boolean };
export type DoorReason = "site_tools_unread" | "journal_not_loaded" | "journal_door_old" | "journal_index_absent" | "kg_hub_not_loaded" | "registry_absent";

/** R-ERROR-UX codes of the module (doc 20 §1) */
export type BrainErrorCode = "journal_not_loaded" | "journal_door_old" | "site_tools_unread" | "journal_not_found" | "access_denied" | "query_invalid" | "journal_refused" | "journal_unreachable";

export type BrainError = {
  ok: false;
  code: BrainErrorCode;
  message: string;
  hint: string;
  help_code: string;
  door: DoorState;
  /** what the site / transport said (never shown to a person as-is) */
  site_code?: string;
  /** site answered with a tool error (true) vs the site could not be reached (false) — callers keep their old wording on it */
  answered: boolean;
  retryable?: boolean;
  /** the raw result when there was a call (site-call ledgers, failText/toolErrorText keep working) */
  raw?: HubMcpResult;
  ms: number;
};

/** context-scope@1 (doc 20 §2) — the principal already rides in the MCP scope; these four narrow the read */
export type ContextScope = {
  job_ref?: string;
  layers?: readonly BrainLayer[];
  version?: string;
  scope?: "own" | "job" | `group:${string}`;
  // [2026-10-25 12:52 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C7 (D134-20, web-76 request: Guru vault_folders ⇒ context_scope.folder) — the Kho tri thức folder a find is narrowed to ("30" or "30/lop-tieng-trung"); only narrows, the site returns nothing for a conflicting one
  folder?: string;
  // [2026-10-25 Johnny Chu - Chu Hoàng Anh] PHASE-0.136 S136-S3b — "xem như khách": the site narrows every read to the Guru's PUBLIC folders (context-scope@1 view)
  view?: "as_customer";
};
export const BRAIN_LAYERS = ["document", "notebook", "twin_sheet", "skill", "job", "output"] as const;
export type BrainLayer = (typeof BRAIN_LAYERS)[number];

/** What a caller may pass beside the scope */
export type BrainOpts = {
  call?: BrainCall;
  seq?: number;
  timeoutMs?: number;
  /** the turn facts the module needs: the step of a background job (record must carry `job`), the listed tools (door), the pack reader (find fallback) */
  axis?: BrainAxisFacts;
  context?: ContextScope;
};
export type BrainAxisFacts = {
  /** the number (a TurnAxis fits) — find reads the pack with them when there is no MCP scope */
  tenantId?: number;
  accountId?: string;
  traceId?: string;
  quest?: { jobId: string; stepId: string; role?: string } | undefined;
  siteTools?: readonly Pick<SiteToolDescriptor, "name">[] | undefined;
  role?: PackReader["role"];
  modes?: readonly string[];
  userHash?: string;
  /** PHASE-0.136 S136-S3b: the thread is in "xem như khách" (TurnAxis.view) ⇒ every read sends context_scope.view */
  view?: "as_customer" | undefined;
};

export type FindQuery = {
  ref?: string;
  text?: string;
  layer?: BrainLayer;
  layers?: readonly BrainLayer[];
  kind?: string;
  kinds?: readonly string[];
  kind_prefix?: string;
  job?: string;
  tags?: readonly string[];
  subject_hash?: string;
  output_id?: string;
  from?: string;
  to?: string;
  /** [2026-11-14 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B2 đợt B — the day a row was SAVED (YYYY-MM-DD), not the date on the paper (from / to) */
  saved_from?: string;
  saved_to?: string;
  limit?: number;
  offset?: number;
  // [2026-10-24 06:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-Mb (journal.find v2, doc 81 §4) — absent ⇒ the v1 call, byte for byte
  terms?: readonly string[];
  match?: "all" | "any";
  person?: { name?: string; contact_ref?: string };
  has?: readonly ("ocr" | "about" | "people" | "keywords")[];
  source_uuid?: string;
};

/** one row as the site answers journal.find (journal-entry@1.2 meta only — never the body) */
export type JournalRow = Record<string, unknown> & { entry_id?: number; ref_code?: string; kind?: string; title?: string; doc_date?: string; summary?: string; layer?: string };

export type FindOk = { ok: true; items: JournalRow[]; total: number; source: "site" | "pack"; as_of: string | null; door: "ready"; ms: number; /** [2026-10-25 03:45 PM Johnny Chu - Chu Hoàng Anh] pack + a date range: rows left out because they have no date */ undated?: number; raw?: HubMcpResult; /** S134-C7: the folder-narrowed find came back empty, so the rows are from the same find WITHOUT the folder (a folder never produces "không có") */ folder_fallback?: boolean };
export type FindResult = FindOk | BrainError;

export type GetOk = { ok: true; row: Record<string, unknown>; layer: BrainLayer | null; ms: number; raw: HubMcpResult };
export type GetResult = GetOk | BrainError;

export type RecordedEntry = { idempotency_key: string; entry_id: number; ref_code: string; status: "created" | "exists" };
export type RecordOk = { ok: true; entries: RecordedEntry[]; data: Record<string, unknown>; ms: number; raw: HubMcpResult };
export type RecordResult = RecordOk | BrainError;

/** derive · void · file · mirror · purge · summarize · deliver answer the site's data as-is */
export type DataOk = { ok: true; data: Record<string, unknown>; ms: number; raw: HubMcpResult };
export type DataResult = DataOk | BrainError;

/** one line of `link-trace@1.brain_api[]` (doc 20 §5) */
// [2026-10-24 01:33 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-C3 (doc 30 ②-d) — + `code` (error code only, [a-z_] ≤ 40) so the /tools sheet can show the last failure; link-trace picks its own fields, so this never reaches the strict schema
export type BrainApiTraceEntry = { fn: "find" | "get" | "record" | "derive" | "void" | "file" | "mirror" | "purge" | "summarize" | "deliver"; tool: string; ms: number; rows?: number; source?: "site" | "pack"; door: DoorState; gate?: "pass" | "refuse"; code?: string };
