/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 12:46 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B1 — brain-api@1: the one door of the cell to the client's Journal (doc 20 §1, D131-2).
// Everything the cell does with `journal.*` goes through `brainApi` — `no-bypass.test.ts` fails on any other spelling of a journal tool name in src/.
import { find, cleanFindText, findInPack } from "./find.js";
import { get, layerOfRef, layerOfRow } from "./get.js";
import { deliver, derive, file, mirror, purge, record, recordPrecheck, summarize, voidEntry } from "./record.js";
import { entryIdsOf, hasJobLink, link, withLink } from "./link.js";
import { doorOf, doorSay, doorErrorCode, doorErrorFields, peekDoor, refreshDoor, DOOR_SAY } from "./door.js";
import { bothEmpty, sayLine, sayOpening } from "./say.js";
import { drainBrainApiTrace, noteBrainApi, peekBrainApiTrace, resetBrainApiTraceForTest } from "./trace.js";
// [2026-10-24 06:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-V3/Mb/E2/E3 — meta · evidence · vault doors, query expansion, reverse lookup
import { evidenceRecord, metaSet, vaultGet, vaultMaterialize, vaultRevision } from "./meta.js";
import { expandFindQuery } from "./query-expand.js";
import { reverseLookup, sayUsage } from "./reverse-lookup.js";

export { JOURNAL_TOOL, JOURNAL_TOOL_PREFIX, BRAIN_LAYERS } from "./types.js";
export type * from "./types.js";
export type { Door } from "./types.js";
export type { GetRef } from "./get.js";
export type { LinkKeys, LinkParams, JobLink, JobLinkRole } from "./link.js";
export type { SayInput, SayIndex, SayContent } from "./say.js";
export type { RecordArgs } from "./record.js";
export { cleanFindText, findInPack, layerOfRef, layerOfRow, entryIdsOf, hasJobLink, withLink, doorOf, doorSay, doorErrorCode, doorErrorFields, peekDoor, refreshDoor, DOOR_SAY, sayLine, sayOpening, bothEmpty, recordPrecheck };
export { drainBrainApiTrace, noteBrainApi, peekBrainApiTrace, resetBrainApiTraceForTest };
export { expandFindQuery, reverseLookup, sayUsage };
// [2026-10-24 06:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-V3 — awaitable read-at-save of one row (one model call per text document, session 3f)
export { extractEntryMetaNow } from "./entry-meta-receipt.js";
export type { EntryMetaResult } from "./entry-meta-extract.js";
export type { MetaSetArgs, EvidenceArgs, VaultMaterializeArgs } from "./meta.js";
export type { FindExpansion } from "./query-expand.js";
export type { UsageLine, UsageResult } from "./reverse-lookup.js";

/** the deploy proof symbol (`PROOF_SYMBOL=brainApiFind`) */
export const brainApiFind = find;

export const brainApi = {
  find,
  get,
  record,
  derive,
  void: voidEntry,
  file,
  mirror,
  purge,
  summarize,
  deliver,
  metaSet,
  evidenceRecord,
  vaultGet,
  vaultMaterialize,
  vaultRevision,
  usedWhere: reverseLookup,
  link,
  door: { of: doorOf, peek: peekDoor, refresh: refreshDoor, say: doorSay, code: doorErrorCode },
  say: sayLine,
} as const;
