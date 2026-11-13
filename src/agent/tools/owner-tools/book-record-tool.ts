/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-18 04:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2a (R-JOURNAL v1.4 R-JN-22…25, doc 67) — `book_record` / `book_void`: ghi sổ = MỘT dòng journal ngay, hủy theo mã
import { tool } from "ai";
import { createHash } from "node:crypto";
import { z } from "zod";
import { turnSiteScopeOf } from "../../../brain-core/mcp/site-tools.js";
import type { HubMcpResult } from "../../../brain-core/mcp/hub-mcp-client.js";
import { brainApi, doorOf, doorSay, JOURNAL_TOOL, type BrainCall, type Door } from "../../../brain-api/index.js"; // [2026-10-24 12:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B2 — one door to the journal
import { BOOK_RECORD_FAMILIES, bizcityRecordBook, type JournalWriteResult } from "../../../jobs/book-record-job.js";
import type { JournalDraft } from "../../../sheets/journal-map.js";
import { isAgentRole } from "../../turn-role.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";
import { createLogger } from "../../../shared/logger.js";

const log = createLogger("book-record");

/**
 * Ghi sổ không cần Google, không cần duyệt (sổ riêng của người ghi — chủ 2026-10-18, Q117-K2-1): lời nói → mã kiểm (số tiền / ngày / trần) → Job `<sổ>.record`
 * → site MCP `journal.record` (công cụ hệ thống, model không thấy) → biên nhận MỘT câu kèm mã (TC/CN/TD/VC/KH-<số>). "hủy <mã>" → `journal.void` (dòng giữ lại).
 * Google Sheet / Excel KHÔNG được tạo ở đây (R-JN-23): chỉ khi người hỏi nhờ xuất.
 */
// [2026-10-24 12:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B8 (D131-5) — book_* live in the "journal" group of /tools (Sổ ghi chép › Ghi)
export const BOOK_RECORD_GATE = { mode: "notebook", group: "journal" } as const;
export const JOURNAL_RECORD_SITE_TOOL = JOURNAL_TOOL.record;
export const JOURNAL_VOID_SITE_TOOL = JOURNAL_TOOL.void;

const ENTRY_HELP: Record<string, string> = {
  cashbook: "{type:'income'|'expense', amount: số VND hoặc chữ '5 triệu' / '850k', occurred_at?:'YYYY-MM-DD', category?, description?, counterparty?}",
  debts: "{kind:'open'|'settle', direction:'receivable' (khách nợ MÌNH) | 'payable' (MÌNH nợ), party, amount, occurred_at?, due_date?, note?}",
  progress: "{subject, percent?: 0–100, status?:'planned'|'doing'|'blocked'|'done', assignee?, due_date?, occurred_at?, note?}",
  checklist: "{title, assignee?, due_date?, priority?:'low'|'normal'|'high', note?}",
  plan: "{name, metric:'income'|'expense'|'net', target, month?:'YYYY-MM' hoặc period_start + period_end, cancel?:true, note?}",
};

const RECORD_DESC =
  "GHI SỔ ngay vào sổ của chính người hỏi (không cần Google, không tạo file, không cần duyệt): book 'cashbook' (thu / chi), 'debts' (công nợ), 'progress' (tiến độ), 'checklist' (việc cần làm, thêm việc mới), 'plan' (kế hoạch). " +
  Object.entries(ENTRY_HELP).map(([k, v]) => `${k} entries: [${v}]`).join(" · ") +
  ". Số tiền / ngày không chắc ⇒ HỎI LẠI trước, đừng đoán. Kết quả trả mã từng dòng (vd TC-123): nhắc nguyên văn mã cho người hỏi và nói họ nhắn \"hủy <mã>\" nếu nhầm. Chỉ nói \"đã ghi\" khi tool này trả kết quả Đã ghi.";

const VOID_DESC = "HỦY một dòng sổ theo mã người hỏi tự gõ (vd \"hủy TC-123\"): dòng vẫn giữ trong sổ nhưng không tính vào số liệu nữa. Chỉ gọi khi người hỏi nêu mã.";

export type BookToolDeps = { scopeOf?: typeof turnSiteScopeOf; callSite?: (scope: NonNullable<ReturnType<typeof turnSiteScopeOf>>, name: string, args: Record<string, unknown>) => Promise<HubMcpResult> };
type Ctx = Pick<ToolContext, "axis" | "batch" | "isolated">;

/**
 * [2026-10-23 10:48 PM Johnny Chu - Chu Hoàng Anh] HOTFIX-BOOK-NOT-READY (case tranghana.vn 2026-10-22: "website chưa có sổ ghi chép mới" with 94 site tools listed).
 * [2026-10-24 12:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B2 — the WHY now lives in brain-api/door.ts (doc 20 §1 "Cửa", reads the site's own flag when it has one); this is the hotfix's name kept for callers/tests.
 */
export type BookNotReady = "site_tools_unread" | "journal_not_loaded" | "journal_door_old";
export function bookNotReadyReason(siteTools: readonly { name: string }[] | undefined): BookNotReady {
  const d = doorOf(siteTools, null, JOURNAL_TOOL.record);
  return d.state === "unread" ? "site_tools_unread" : d.state === "old" ? "journal_door_old" : "journal_not_loaded";
}
function notReady(axis: NonNullable<Ctx["axis"]>, tool: typeof JOURNAL_TOOL.record | typeof JOURNAL_TOOL.void, door?: Door): ReturnType<typeof ketQuaLoi> {
  const d = door ?? doorOf(axis.siteTools, null, tool);
  log.warn({ tenantId: axis.tenantId, accountId: axis.accountId, tool, reason: d.reason ?? d.state, fromSite: d.from_site, siteTools: (axis.siteTools ?? []).length, journalTools: (axis.siteTools ?? []).filter((x) => x.name.startsWith("journal.")).map((x) => x.name).slice(0, 12) }, "Ghi sổ chưa được: website thiếu cửa journal");
  return ketQuaLoi(doorSay(d));
}
/** the injected test fake (3 args) or the real door — as a BrainCall */
const callOf = (deps: BookToolDeps): BrainCall | undefined => (deps.callSite ? (s, n, a) => deps.callSite!(s, n, a) : undefined);

/** "TC-123" / "tc 123" ⇒ "TC-123"; "" when it is not a code */
export function normalizeRefCode(raw: string): string {
  const m = /^\s*(TC|CN|TD|VC|KH)[\s\-_#]*(\d{1,12})\s*$/i.exec(raw);
  return m ? `${m[1]!.toUpperCase()}-${Number(m[2])}` : "";
}

export function createBookRecordTool(ctx: Ctx, deps: BookToolDeps = {}) {
  return tool({
    description: RECORD_DESC,
    inputSchema: z.object({
      book: z.enum(BOOK_RECORD_FAMILIES),
      entries: z.array(z.record(z.string(), z.unknown())).min(1).max(20),
    }),
    execute: async ({ book, entries }) => {
      const axis = ctx.axis;
      if (!axis || !isAgentRole(axis.role) || !/^[0-9a-f]{64}$/.test(axis.userHash ?? "")) return ketQuaLoi("Chỉ chủ tài khoản hoặc nhân sự mới ghi sổ được.");
      const scope = (deps.scopeOf ?? turnSiteScopeOf)(axis, ctx.isolated === true, JOURNAL_RECORD_SITE_TOOL);
      // [2026-10-24 12:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B2 — the door is asked once, here (brain-api); closed ⇒ the fixed sentence of its state
      const door = doorOf(axis.siteTools, null, JOURNAL_RECORD_SITE_TOOL);
      if (!scope || door.state !== "ready") return notReady(axis, JOURNAL_RECORD_SITE_TOOL, door);
      // the person's words this turn = the source: the same words always give the same record ids ⇒ the same rows, never a second one
      // [2026-10-22 01:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W1 S128-B8 (GE-5, D128-8 tiered): inside a background-job step the key is the STEP (job:step, never the attempt) —
      // a fix round / redo that books again gets "exists" from the site, never a second row (the step's prompt changes between rounds, the chat hash would too)
      const sourceRef = axis.quest ? `job:${axis.quest.jobId}:${axis.quest.stepId}:${book}` : `chat:${createHash("sha256").update(`${axis.userHash}|${book}|${(ctx.batch ?? []).map((m) => String(m.text ?? "")).join("\n")}|${JSON.stringify(entries)}`).digest("hex").slice(0, 16)}`;
      const call = callOf(deps);
      // [2026-10-24 12:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B2 — journal.record through brain-api (same entries, same keys ⇒ same rows); the drafts already carry job{job_id, step_ref, role} (S126-J4)
      const write = async (drafts: JournalDraft[]): Promise<JournalWriteResult> => {
        const r = await brainApi.record(scope, { entries: drafts.map(({ contract: _c, state: _s, mirror: _m, ...e }) => e) }, { call, axis });
        if (!r.ok) return { ok: false, code: r.answered ? "journal_refused" : "journal_unreachable", message: r.answered ? r.message : "Không tới được sổ của website" };
        return { ok: true, entries: r.entries };
      };
      const r = await bizcityRecordBook({ tenantId: axis.tenantId, userRef: axis.userHash as string, accountId: String(axis.accountId ?? ""), turnId: String(axis.traceId ?? ""), family: book, entries, sourceRef, write });
      if (!r.ok) {
        if (r.code === "invalid_entries" && "issues" in r) return ketQuaLoi(`CHƯA ghi — cần hỏi lại người dùng: ${r.issues.join("; ")}`);
        return ketQuaLoi(`CHƯA ghi được vào sổ (${r.code}): ${r.message}. Nói đúng lý do với người hỏi; KHÔNG tạo file Excel / Google Sheet thay thế.`);
      }
      const codes = r.ref_codes.join(", ");
      // [2026-10-25 10:19 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B18 / L3 — a line drafted from a FILE ("… · nguồn TL-123", book-intent@1) ⇒ that file is "đã ghi sổ: TC-…"
      // (cell read log + the site row's meta.doc.book), so it is never offered again and its profile links the rows. Best effort, never fails the booking.
      void bizcityMarkBooked(scope, axis.tenantId, book, entries as Record<string, unknown>[], r.ref_codes);
      if (r.already) return `Đã ghi trước đó rồi (${r.label}${codes ? `, mã ${codes}` : ""}) — không ghi lại lần hai. Báo người hỏi đúng như vậy.`;
      return `Đã ghi ${r.label}: ${r.titles.join(" · ")}${codes ? ` · mã ${codes}` : ""}. Báo người hỏi MỘT câu biên nhận kèm nguyên văn mã, và nói nhắn "hủy <mã>" nếu nhầm. Không tạo Google Sheet / Excel trừ khi người hỏi nhờ.`;
    },
  });
}

export function createBookVoidTool(ctx: Ctx, deps: BookToolDeps = {}) {
  return tool({
    description: VOID_DESC,
    inputSchema: z.object({ code: z.string().trim().min(3).max(24), reason: z.string().max(200).optional() }),
    execute: async ({ code, reason }) => {
      const axis = ctx.axis;
      if (!axis || !isAgentRole(axis.role) || !/^[0-9a-f]{64}$/.test(axis.userHash ?? "")) return ketQuaLoi("Chỉ chủ tài khoản hoặc nhân sự mới hủy dòng sổ được.");
      const ref = normalizeRefCode(code);
      if (!ref) return ketQuaLoi(`"${code}" không phải mã dòng sổ (vd TC-123). Hỏi lại người dùng mã đúng.`);
      // a human must have typed the code this turn: the model cannot void a row on its own
      const typed = (ctx.batch ?? []).some((m) => normalizeRefCodeIn(String(m.text ?? "")).includes(ref));
      if (!typed) return ketQuaLoi(`Người hỏi chưa tự gõ mã ${ref} trong tin nhắn — hỏi lại, không hủy thay.`);
      const scope = (deps.scopeOf ?? turnSiteScopeOf)(axis, ctx.isolated === true, JOURNAL_VOID_SITE_TOOL);
      const door = doorOf(axis.siteTools, null, JOURNAL_VOID_SITE_TOOL);
      if (!scope || door.state !== "ready") return notReady(axis, JOURNAL_VOID_SITE_TOOL, door);
      // [2026-10-24 12:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B2 — journal.void through brain-api
      const o = await brainApi.void(scope, { ref_code: ref, ...(reason ? { reason } : {}) }, { call: callOf(deps), axis });
      if (!o.ok) return ketQuaLoi(o.answered ? `Chưa hủy được ${ref}: ${o.message}` : `Chưa hủy được ${ref}: không tới được sổ của website.`);
      return o.data.already === true ? `Dòng ${ref} đã hủy từ trước.` : `Đã hủy dòng ${ref} (dòng vẫn giữ trong sổ, không tính vào số liệu nữa).`;
    },
  });
}

/** every ref code a message mentions, normalised */
export function normalizeRefCodeIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/(TC|CN|TD|VC|KH)[\s\-_#]*(\d{1,12})/gi)) out.push(`${m[1]!.toUpperCase()}-${Number(m[2])}`);
  return out;
}

/** [2026-10-25 10:19 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B18 / L3 — the source files of drafted lines ⇒ book_state recorded (cell) + meta.doc.book (site). Never throws. */
export async function bizcityMarkBooked(scope: NonNullable<ReturnType<typeof turnSiteScopeOf>>, tenantId: number, book: string, entries: readonly Record<string, unknown>[], codes: readonly string[]): Promise<void> {
  try {
    const { sourceRefsOf } = await import("../../intake/book-offer-join.js");
    const refs = sourceRefsOf(entries);
    if (!refs.length || !codes.length) return;
    const { bizcitySetBookState } = await import("../../../documents/doc-read-log.js");
    const { metaSet } = await import("../../../brain-api/meta.js");
    const family = book === "debts" ? "debts" : "cashbook";
    for (const ref of refs) {
      await bizcitySetBookState(tenantId, ref, "recorded", { family, refs: [...codes] });
      const r = await metaSet(scope, { ref, meta: { doc: { book: { state: "recorded", family, refs: codes.slice(0, 10) } } }, source: "cell_tool" });
      if (!r.ok) log.info({ ref, code: r.code }, "Site chưa nhận trạng thái đã ghi sổ của tệp (entry-meta@1.0?)");
    }
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Không đánh dấu được tệp đã ghi sổ - bỏ qua");
  }
}
