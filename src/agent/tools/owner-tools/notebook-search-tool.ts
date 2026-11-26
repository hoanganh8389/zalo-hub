// @axis twin-agent-axis@1 tool notebook_search
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// [2026-10-25 03:57 PM Johnny Chu - Chu Hoàng Anh] R-JOURNAL v1.6 R-JN-28…31 (SUPREME — docs/rules/PHASE-0-RULE-JOURNAL.md §1e). READ BEFORE CHANGING THIS FILE.
//   • The Journal Index (bizcity_journal_entries, MCP journal.find = model tool journal_find) is THE door of the second brain: "có gì / tìm / ở đâu / bản nào /
//     đã lưu gì / tháng này / mới nhất" are answered from the ledger FIRST (codes + names + dates), by date / kind / topic filters.
//   • notebook_search is only the DEEP search (inside a notebook, or a document's content — doc_codes) when the person wants that, or when the ledger has no row.
//   • Never route those questions here (or anywhere) with a keyword regex: the fast router (intent group) + the tool descriptions / persona rules decide (R-JN-30).
//   • Mistake made once (ca web 15:21 2026-10-25): a "list by date" branch was added INSIDE this tool ⇒ the ledger hidden behind a notebook tool. Removed; do not add it back.
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
import { tool } from "ai";
import { z } from "zod";
import { Bm25Index } from "../../../brain-core/knowledge/bm25.js";
import { fuseRanks, vectorRank } from "../../../brain-core/knowledge/vector.js";
import { readPack, type DocIndexItem, type NotebookMetaItem, type OwnerKnowledgeItem, type PackRefusal } from "../../../brain-core/packs/store.js";
import { refreshPacksIfOld, syncAccountPacksNow } from "../../../brain-core/packs/sync.js";
// [2026-10-11 09:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P8/P9/P16 — câu hỏi theo ngày tươi, nhiều ý một lần gọi, khoanh vùng 3–5 sổ theo luật bác sĩ
import { COPY_WINDOW_DAYS, DAY_SYNC_AFTER_MS, DAY_SYNC_WAIT_MS, FRESH_DAYS, notebookDayFresh, notebookFocusOn, notebookMultiQuery, pendingCaptures, pendingSection } from "../../notebook-freshness.js";
import {
  asksToChangeNotebook,
  clearFocusFact,
  decideFocus,
  FOCUS_MAX_NOTEBOOKS,
  FOCUS_MAX_OPTIONS,
  focusFactKey,
  focusQuestion,
  focusThreshold,
  readFocusFact,
  scoreNotebooks,
  writeFocusFact,
  type FocusCandidate,
  type FocusDecision,
} from "../../notebook-focus.js";
import { mineCandidates } from "../../notebook-candidates.js";
import { countShop } from "../../notebook-probe.js";
import { asOfWithLocal } from "../as-of-local.js"; // [2026-10-11 10:05 PM Johnny Chu - Chu Hoàng Anh] giờ địa phương cạnh as_of (UTC)
import { laKetQuaLoi } from "../tool-failure-result.js";
import { recordPackRead, type TurnAxis } from "../../turn-axis.js";
import { isAgentRole } from "../../turn-role.js";
import { knowledgeSection, retrieveKnowledge } from "../../../brain-core/knowledge/retrieve.js";
import { listLocalNotebooks } from "../../../brain-core/knowledge/store.js";
import { guruNotebookUriOf, guruUriRefOf, passageUriOf } from "../../../brain-core/mcp/resource-uri.js";
import type { ToolContext, TurnToolContext } from "../tool-catalog-types.js";
import { ownerModeAllowedForTenant } from "../tenant-tool-policy.js";
import { ketQuaLoi, type KetQuaLoiTool } from "../tool-failure-result.js";
import { wrapUntrustedContent } from "../wrap-untrusted-content.js";
import { canonicalHidden, mcpFirst } from "./mcp-first.js";
import { guruPublicScopeOf, turnSiteScopeOf } from "../../../brain-core/mcp/site-tools.js";
import { brainApi, cleanFindText, expandFindQuery, JOURNAL_TOOL, type FindResult, type SayInput } from "../../../brain-api/index.js"; // [2026-10-24 01:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B3 — the index (L1) before the content (L2)
import { dayInTz } from "./biz-sales-tool.js";
import { foldVi } from "../../../brain-core/knowledge/bm25.js";
import { botTimeZone } from "../../../config/runtime-tuning-settings.js";

/**
 * PHASE-0.87 BC-5 (wave 1 = BM25 in RAM; wave 3 = + vector at the cell, `brain-core/knowledge/vector.ts`) - owner scope of `notebook_search`: the daily notebooks of THIS
 * number (pack `owner_knowledge` of the turn's principal). Not injected into the prompt: the owner persona rule asks
 * first (R-TAA-7) and the model calls this on "yes" or when the owner mentions the notebook. Reads only through
 * `readPack` (role + mode + user_hash). Result carries `as_of` and is recorded in `packs_read`. Never throws.
 */

/** Gate of this tool (agent-mode-access@1): catalog reads it, the axis validator checks it is declared here */
export const NOTEBOOK_SEARCH_GATE = { mode: "notebook", group: "read" } as const;

export const NOTEBOOK_SEARCH_TOP_K = 5;
const MAX_CHARS = 3_000;

type Entry = { version: string; index: Bm25Index; items: Map<string, OwnerKnowledgeItem> };
const indexes = new Map<string, Entry>();

export function resetNotebookSearchIndexes(): void {
  indexes.clear();
}

const REFUSAL_TEXT: Record<PackRefusal, string> = {
  not_owner_turn: "not_owner_turn: chỉ chủ tài khoản (nhắn riêng cho số này) mới tra được sổ ghi chú.",
  mode_not_allowed: "mode_not_allowed: chủ số chưa được cấp quyền dùng sổ ghi chú qua Agent (Bot Studio - Agent của chủ).",
  not_own_notebook: "not_own_notebook: sổ ghi chú đang lưu ở máy chủ không phải của chủ số hiện tại - không đọc được.",
  pack_missing:
    "Sổ ghi chú của số này chưa được đồng bộ về máy chủ trả lời (hoặc chưa có ghi chú nào). Nói thật với chủ là chưa tra được, thử lại sau ít phút.",
};

export type NotebookHit = { chunk_id: string; notebook_id: number; source_title: string; text: string; score: number };
export type NotebookSearchOk = { ok: true; as_of: string; version: string; hits: NotebookHit[]; days: Map<number, string>; note: string; /** S99-P8 */ synced_at?: string };

/** A pack older than this without a successful sync is reported as possibly out of date (sync failing / Hub down). */
export const NOTEBOOK_STALE_AFTER_MS = 15 * 60_000;

/**
 * PHASE-0.87 CL-D7 - say it plainly when the local copy may lag behind the site: the site already announced a change
 * that has not been pulled yet (`stale`, e.g. a file the owner just sent), or the last good sync is old. Pure.
 */
export function packFreshnessNote(pack: { stale: boolean; syncedAt: string }, now = Date.now()): string {
  if (pack.stale) return "Lưu ý: sổ ghi chú vừa có thay đổi mới đang được đồng bộ - tài liệu/ghi nhớ vừa gửi có thể chưa tra được, nói thật với chủ và mời hỏi lại sau ít phút.";
  const t = Date.parse(pack.syncedAt);
  if (Number.isFinite(t) && now - t > NOTEBOOK_STALE_AFTER_MS) {
    return `Lưu ý: bản sổ ghi chú ở đây đồng bộ lần cuối lúc ${pack.syncedAt} - có thể chưa mới nhất, nói rõ điều này với chủ.`;
  }
  return "";
}

/**
 * [2026-10-12 01:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 Q99-11 — the pack's as_of is the time of the NEWEST note (site exporter: MAX(passage
 * updated_at)), not the sync time. Saying only "as_of" made the model tell the owner "sổ đồng bộ chưa đầy đủ" when the copy was in fact fresh
 * (22:05 case). Name both times. Pure.
 */
export function notebookAsOfLine(asOf: string, syncedAt?: string): string {
  const sync = syncedAt ? `; bản sao đồng bộ lần cuối ${asOfWithLocal(syncedAt)}` : "";
  return `ghi chú mới nhất trong sổ lúc ${asOfWithLocal(asOf)} — đây là giờ của dữ liệu, KHÔNG phải giờ đồng bộ${sync}`;
}

export async function searchOwnerNotebook(axis: TurnAxis | undefined, query: string, k = NOTEBOOK_SEARCH_TOP_K): Promise<NotebookSearchOk | KetQuaLoiTool> {
  if (!axis) return ketQuaLoi(REFUSAL_TEXT.not_owner_turn);
  const reader = { role: axis.role, modes: axis.modes, userHash: axis.userHash };
  const r = await readPack<OwnerKnowledgeItem>(axis.tenantId, axis.accountId, "owner_knowledge", reader);
  if (isAgentRole(axis.role)) refreshPacksIfOld(axis.tenantId, axis.accountId); // freshness 60 s - background, never awaited
  if (!r.ok) return ketQuaLoi(REFUSAL_TEXT[r.code]);
  recordPackRead(axis, { kind: "owner_knowledge", version: r.pack.version, as_of: r.pack.asOf });

  const key = `${axis.tenantId}|${axis.accountId}|${r.pack.userHash}`;
  let e = indexes.get(key);
  if (!e || e.version !== r.pack.version) {
    e = {
      version: r.pack.version,
      index: new Bm25Index(r.items.map((c) => ({ id: c.chunk_id, text: c.text, title: c.source_title }))),
      items: new Map(r.items.map((c) => [c.chunk_id, c])),
    };
    indexes.set(key, e);
  }
  const hits: NotebookHit[] = [];
  // BC-5 wave 3: vector at the cell when an embeddings model is configured and the copy is ready - else BM25 alone
  const bm25 = e.index.search(query, Math.max(k, 20));
  const vec = await vectorRank(`owner:${key}`, r.pack.version, r.items.map((c) => ({ id: c.chunk_id, text: c.text })), query, {
    tenantId: axis.tenantId,
    accountId: axis.accountId,
  });
  const ranked = vec ? fuseRanks([bm25.map((h) => h.id), vec], k) : bm25.slice(0, k).map((h) => ({ id: h.id, score: h.score }));
  for (const h of ranked) {
    const c = e.items.get(h.id);
    if (c) hits.push({ chunk_id: c.chunk_id, notebook_id: c.notebook_id, source_title: c.source_title, text: c.text, score: h.score });
  }
  // Tên sổ theo ngày (notebook_meta) - phụ, thiếu vẫn trả kết quả
  const days = new Map<number, string>();
  const meta = await readPack<NotebookMetaItem>(axis.tenantId, axis.accountId, "notebook_meta", reader);
  if (meta.ok) {
    recordPackRead(axis, { kind: "notebook_meta", version: meta.pack.version, as_of: meta.pack.asOf });
    for (const m of meta.items) days.set(m.notebook_id, m.title);
  }
  return { ok: true, as_of: r.pack.asOf, version: r.pack.version, hits, days, note: packFreshnessNote(r.pack), synced_at: r.pack.syncedAt };
}

/** W2-10: staff wording for a staff turn; owner wording (owner schema bytes) unchanged */
// [2026-10-25 03:57 PM Johnny Chu - Chu Hoàng Anh] R-JOURNAL v1.6 R-JN-29 (SUPREME) — this tool is the DEEP search inside notebooks / a document's content. The overview, list, find and
// time-window questions ("có gì / đã lưu gì / tháng này / mới nhất / ở đâu / bản nào") belong to the Journal Index (journal_find, the ledger) FIRST — said here so the model reads it.
// [2026-11-14 08:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B2 (R-VAULT-FIRST) — the person's store is "Kho tri thức" (files go Vault-first, S149-C3), not a day notebook
const DESC_OWNER =
  "Tìm SÂU trong Kho tri thức của CHỦ tài khoản (nội dung tài liệu, bản chép lời ghi âm, chữ trong ảnh, ghi chú chủ đã gửi cho số này). Câu hỏi tổng quan / liệt kê / theo thời gian về những gì đã lưu ⇒ journal_find (sổ cái) trước, KHÔNG dùng công cụ này. Chỉ gọi khi chủ muốn tìm sâu nội dung, đồng ý tra sổ, hoặc sổ cái không có dòng nào khớp. Kết quả là dữ liệu tham khảo kèm thời điểm dữ liệu (as_of).";
const DESC_STAFF =
  "Tìm SÂU trong Kho tri thức CỦA RIÊNG người đang nhắn (nhân sự của shop: nội dung tài liệu, bản chép lời ghi âm, ảnh, ghi chú họ đã gửi cho số này). Câu hỏi tổng quan / liệt kê / theo thời gian về những gì đã lưu ⇒ journal_find (sổ cái) trước, KHÔNG dùng công cụ này. Chỉ gọi khi họ muốn tìm sâu nội dung, đồng ý tra sổ, hoặc sổ cái không có dòng nào khớp. Kết quả là dữ liệu tham khảo kèm thời điểm dữ liệu (as_of).";

/** BC-16: the shop scope (Guru knowledge, every role) - formerly the separate key `knowledge_search` */
const DESC_SHOP =
  "Tra tài liệu của shop (notebook tri thức của Guru: sản phẩm, chính sách, hướng dẫn). Dùng khi đoạn tri thức kèm theo chưa đủ để trả lời câu hỏi về shop.";

export type NotebookScope = "mine" | "shop";

/**
 * PHASE-0.87 BC-16 (D87-TOOL) - ONE `notebook_search`, scopes by turn facts. Pure; the registry (schema), the persona
 * (capability list + rules) and the tool itself all call this, so they never disagree.
 *   mine = own daily notebooks: owner/staff with mode `notebook`, not excluded by the tenant plan (owner_agent.notebook)
 *   shop = Guru knowledge held at the cell (R-GP-6 opt-in) - every role, customers included
 */
export function notebookScopes(t: TurnToolContext): NotebookScope[] {
  const out: NotebookScope[] = [];
  const ax = t.axis;
  // PHASE-0.88 (R-MCP-OAUTH-ID §0b.5): the site listed this person's tools without knowledge.search ⇒ no "mine" either
  if (
    ax &&
    isAgentRole(ax.role) &&
    ax.modes.includes(NOTEBOOK_SEARCH_GATE.mode) &&
    ownerModeAllowedForTenant(NOTEBOOK_SEARCH_GATE.mode, t.tenantId) &&
    !canonicalHidden(ax, "notebook_search")
  ) {
    out.push("mine");
  }
  if (t.guruNotebooks) out.push("shop");
  return out;
}

/**
 * PHASE-0.99 S99-P16 (F9) — a customer is never asked which notebook: with more than 3 Guru notebooks, keep the best 3 by
 * title + matching passages (the site caps a delegated search at 5 anyway). Never throws; on any failure all ids stay.
 */
async function narrowShopIds(ctx: Partial<Pick<ToolContext, "account" | "axis">>, ids: number[], query: string): Promise<number[]> {
  const ax = ctx.axis;
  const tenantId = ctx.account?.tenantId ?? 0;
  if (ids.length <= FOCUS_MAX_OPTIONS || !ax || tenantId <= 0 || !notebookFocusOn()) return ids;
  try {
    const [counts, local] = await Promise.all([countShop({ ...ax, tenantId, guruNotebookIds: ids }, query).catch(() => []), listLocalNotebooks(tenantId)]);
    const hits = new Map(counts.map((c) => [c.notebook_id, c.hits]));
    const titles = new Map(local.map((n) => [n.notebookId, n]));
    const cands: FocusCandidate[] = ids.map((id) => ({
      id,
      layer: "L0",
      title: titles.get(id)?.title ?? `Tài liệu #${id}`,
      // L0 has no daily copy: matching passages count as a description hit so a relevant notebook rises
      description: (hits.get(id) ?? 0) > 0 ? query : "",
      updatedAt: "1970-01-01",
    }));
    const d = decideFocus(scoreNotebooks(query, cands, { now: Date.now() }), { threshold: focusThreshold(ax.consult?.minScore), round: 0, role: "customer" });
    return d.kind === "results" && d.ids.length ? d.ids : ids;
  } catch {
    return ids;
  }
}

async function searchShop(ctx: Partial<Pick<ToolContext, "account" | "guruNotebookIds" | "agent" | "axis" | "isolated">>, query: string): Promise<string | KetQuaLoiTool> {
  const ids = await narrowShopIds(ctx, ctx.guruNotebookIds ?? [], query);
  const tenantId = ctx.account?.tenantId ?? 0;
  if (ids.length === 0 || tenantId <= 0) return ketQuaLoi("Shop chưa có tài liệu tri thức nào trên máy chủ trả lời.");
  // PHASE-0.91 G-C4 / M-1: the Guru's public notebooks on the SITE first (principal guru:public, any role), cell copy only as fallback
  const ax = ctx.axis;
  const scope = guruPublicScopeOf(
    { tenantId, accountId: ctx.account?.id ?? "", traceId: ax?.traceId ?? "", customerTools: ax?.customerTools, ...(ax?.channelRef ? { channelRef: ax.channelRef } : {}) },
    ctx.isolated === true,
    "knowledge.search",
  );
  const r = await retrieveKnowledge(tenantId, ids, query, {
    k: NOTEBOOK_SEARCH_TOP_K,
    maxChars: MAX_CHARS,
    accountId: ctx.account?.id ?? "",
    ...(scope ? { mcp: { scope, axis: ax } } : {}),
  });
  if (r.source === "mcp_denied") return ketQuaLoi("Website của shop chưa cho tra tài liệu này lúc này - nói thật là chưa tra được, đừng đoán; mời khách để lại câu hỏi để người phụ trách trả lời.");
  if (r.hits.length === 0) return `Tài liệu của shop không có đoạn nào khớp "${query}" - nói thật là chưa có thông tin, đừng đoán.`;
  // PHASE-0.88 L2-5: mỗi đoạn kèm URI chuẩn bizcity://guru/{ref}/notebook/{id} (Guru đang trả lời số; thiếu thì Guru của bản C-4)
  const turnRef = ctx.agent && ctx.agent.tenantId > 0 && guruUriRefOf(ctx.agent.agentRef) !== null ? ctx.agent.agentRef : null;
  const refOf = new Map((await listLocalNotebooks(tenantId)).map((n) => [n.notebookId, n.guruRef]));
  return knowledgeSection(r.hits, (h) => guruNotebookUriOf(turnRef ?? refOf.get(h.notebook_id), h.notebook_id));
}

/**
 * Sổ ghi chú của chủ là SỔ THEO NGÀY: ngày nằm ở tên sổ (`notebook_meta.day_key`, Ymd), không nằm trong nội dung đoạn.
 * Câu hỏi "hôm nay / hôm qua / ngày 01/10 có gì" vì vậy phải LỌC theo ngày, không tìm từ khoá - tìm "01/10" trong nội dung
 * thì không bao giờ khớp (lỗi thật 2026-10-01: "tra cứu ghi chú ngày hôm nay" ⇒ "không thấy", dù sổ hôm đó có ghi chú).
 *
 * Ngày lấy từ tham số `day` của tool; model quên truyền thì suy từ câu hỏi (hôm nay / hôm qua / hôm kia / dd/mm[/yyyy]).
 * Trả Ymd theo giờ của bot, hoặc null (không phải câu hỏi theo ngày). Thuần.
 */
export function dayKeyOf(day: string | undefined, query: string, now: Date, tz: string): string | null {
  const today = dayInTz(now, tz); // YYYY-MM-DD
  const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const ymd = (d: string) => d.replace(/-/g, "");
  const fromDm = (dd: string, mm: string, yyyy?: string) => {
    const y = yyyy ?? today.slice(0, 4);
    const iso = `${y}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`;
    return Number.isFinite(Date.parse(`${iso}T00:00:00Z`)) && new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) === iso ? ymd(iso) : null;
  };
  const d = (day ?? "").trim().toLowerCase();
  if (d) {
    if (d === "today") return ymd(today);
    if (d === "yesterday") return ymd(shift(today, -1));
    const iso = d.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (iso) return fromDm(iso[3]!, iso[2]!, iso[1]);
    const dm = d.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/);
    if (dm) return fromDm(dm[1]!, dm[2]!, dm[3]);
  }
  const q = foldVi(query);
  if (/\bhom nay\b|\btoday\b/.test(q)) return ymd(today);
  if (/\bhom qua\b|\byesterday\b/.test(q)) return ymd(shift(today, -1));
  if (/\bhom kia\b/.test(q)) return ymd(shift(today, -2));
  const m = q.match(/(?:^|[^\d])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?(?!\d)/);
  return m ? fromDm(m[1]!, m[2]!, m[3]) : null;
}

/** Ghi chú của MỘT ngày (theo sổ ngày của chính người hỏi): mọi đoạn của sổ đó, đoạn khớp câu hỏi lên trước */
export async function searchOwnerNotebookDay(axis: TurnAxis | undefined, dayKey: string, query: string): Promise<NotebookSearchOk | KetQuaLoiTool> {
  if (!axis) return ketQuaLoi(REFUSAL_TEXT.not_owner_turn);
  const reader = { role: axis.role, modes: axis.modes, userHash: axis.userHash };
  const r = await readPack<OwnerKnowledgeItem>(axis.tenantId, axis.accountId, "owner_knowledge", reader);
  if (isAgentRole(axis.role)) refreshPacksIfOld(axis.tenantId, axis.accountId);
  if (!r.ok) return ketQuaLoi(REFUSAL_TEXT[r.code]);
  recordPackRead(axis, { kind: "owner_knowledge", version: r.pack.version, as_of: r.pack.asOf });
  const meta = await readPack<NotebookMetaItem>(axis.tenantId, axis.accountId, "notebook_meta", reader);
  const days = new Map<number, string>();
  const ofDay = new Set<number>();
  if (meta.ok) {
    recordPackRead(axis, { kind: "notebook_meta", version: meta.pack.version, as_of: meta.pack.asOf });
    for (const m of meta.items) {
      days.set(m.notebook_id, m.title);
      if (m.day_key === dayKey) ofDay.add(m.notebook_id);
    }
  }
  // PHASE-0.99 S99-P43 — ngày của GHI CHÚ trước, ngày của SỔ sau. Site mới gắn `day_key`
  // lên từng ghi chú (S99-P41 gom mọi ghi chú vào một sổ nên sổ không còn một ngày duy
  // nhất); site cũ chưa có thì rơi về cách cũ là lọc theo sổ ngày. Không bao giờ trộn hai
  // cách trong một lượt: nếu bản sao đã có ghi chú mang ngày thì ngày của ghi chú là lời
  // cuối, kẻo một sổ ngày cũ lại kéo theo ghi chú của ngày khác.
  const anyItemHasDay = r.items.some((c) => !!c.day_key);
  const items = anyItemHasDay
    ? r.items.filter((c) => (c.day_key ? c.day_key === dayKey : ofDay.has(c.notebook_id)))
    : r.items.filter((c) => ofDay.has(c.notebook_id));
  // Đoạn khớp từ khoá (ngoài các chữ chỉ ngày) xếp trước; còn lại theo thời gian - không bỏ đoạn nào của ngày đó
  const bm = new Bm25Index(items.map((c) => ({ id: c.chunk_id, text: c.text, title: c.source_title })));
  const score = new Map(bm.search(query, items.length).map((h) => [h.id, h.score]));
  const hits = items
    .map((c) => ({ chunk_id: c.chunk_id, notebook_id: c.notebook_id, source_title: c.source_title, text: c.text, score: score.get(c.chunk_id) ?? 0, at: c.updated_at }))
    .sort((a, b) => b.score - a.score || a.at.localeCompare(b.at))
    .map(({ at: _at, ...h }) => h);
  return { ok: true, as_of: r.pack.asOf, version: r.pack.version, hits, days, note: packFreshnessNote(r.pack), synced_at: r.pack.syncedAt };
}

function dayLabel(dayKey: string): string {
  return `${dayKey.slice(6, 8)}/${dayKey.slice(4, 6)}/${dayKey.slice(0, 4)}`;
}

/** Whole days from `dayKey` to `todayKey` (both Ymd); negative = future */
export function ymdDiffDays(todayKey: string, dayKey: string): number {
  const d = (k: string) => Date.parse(`${k.slice(0, 4)}-${k.slice(4, 6)}-${k.slice(6, 8)}T00:00:00Z`);
  return Math.round((d(todayKey) - d(dayKey)) / 86_400_000);
}

async function searchMineDay(axis: TurnAxis | undefined, dayKey: string, query: string): Promise<string | KetQuaLoiTool> {
  // PHASE-0.99 S99-P8 — today/yesterday must see the latest notes: an awaited re-pull (≤ 3 s) when the copy is older than
  // 60 s (or missing), and today's notes still in the outbox shown as "vừa ghi, đang lưu"
  const tz = botTimeZone();
  const today = dayInTz(new Date(), tz).replace(/-/g, "");
  const age = ymdDiffDays(today, dayKey);
  const fresh = !!axis && isAgentRole(axis.role) && notebookDayFresh() && age >= 0 && age < FRESH_DAYS;
  if (fresh && axis) {
    const p = await readPack<OwnerKnowledgeItem>(axis.tenantId, axis.accountId, "owner_knowledge", { role: axis.role, modes: axis.modes, userHash: axis.userHash }).catch(() => null);
    const stale = p ? (p.ok ? !(Date.now() - Date.parse(p.pack.syncedAt) <= DAY_SYNC_AFTER_MS) : p.code === "pack_missing") : false;
    if (stale) await syncAccountPacksNow(axis.tenantId, axis.accountId, DAY_SYNC_WAIT_MS);
  }
  const r = await searchOwnerNotebookDay(axis, dayKey, query);
  if (r.ok === false) return r;
  let pending = "";
  if (fresh && axis && age === 0) {
    const sec = pendingSection(
      await pendingCaptures(
        { tenantId: axis.tenantId, accountId: axis.accountId, userHash: axis.userHash },
        { isToday: (iso) => dayInTz(new Date(iso), tz).replace(/-/g, "") === today, syncedAtIso: r.synced_at ?? "", copyTexts: r.hits.map((h) => h.text) },
      ),
    );
    if (sec) pending = `\n${wrapUntrustedContent(sec.trim(), "Ghi chú vừa gửi của người hỏi")}`;
  }
  const note = r.note ? `\n${r.note}` : "";
  if (r.hits.length === 0) {
    if (pending) return `Sổ ghi chú ngày ${dayLabel(dayKey)} chưa có đoạn nào lưu xong trên website, nhưng có ghi chú vừa gửi:${pending}`;
    if (age > COPY_WINDOW_DAYS) {
      return `Sổ ngày ${dayLabel(dayKey)} cũ hơn ${COPY_WINDOW_DAYS} ngày - máy chủ trả lời chỉ giữ bản sao ${COPY_WINDOW_DAYS} ngày gần nhất. Nói thật với người hỏi và mời họ mở sổ ngày đó trên website.`;
    }
    return `Sổ ghi chú ngày ${dayLabel(dayKey)} chưa có ghi chú nào (dữ liệu tới ${r.as_of || "không rõ"}). Nói thật với người hỏi; nếu họ vừa gửi thì có thể chưa đồng bộ kịp, mời hỏi lại sau ít phút.${note}`;
  }
  return `Sổ ghi chú ngày ${dayLabel(dayKey)} có ${r.hits.length} đoạn (${notebookAsOfLine(r.as_of, r.synced_at)}):${note}\n${formatMineHits(r)}${pending}`;
}

function formatMineHits(r: NotebookSearchOk): string {
  let used = 0;
  const parts: string[] = [];
  for (const h of r.hits) {
    const room = MAX_CHARS - used;
    if (room <= 80) break;
    const text = h.text.length > room ? `${h.text.slice(0, room - 1)}…` : h.text;
    used += text.length;
    const so = r.days.get(h.notebook_id);
    const uri = passageUriOf(h.notebook_id, h.chunk_id);
    parts.push(`[${h.source_title || "Ghi chú"}${so ? ` - ${so}` : ""}]${uri ? ` (${uri})` : ""}\n${text.trim()}`);
  }
  return wrapUntrustedContent(parts.join("\n\n"), "Sổ ghi chú của chủ tài khoản");
}

async function searchMine(axis: TurnAxis | undefined, query: string, onlyIds?: readonly number[]): Promise<string | KetQuaLoiTool> {
  const r = await searchOwnerNotebook(axis, query, axis?.focusNotebookId || onlyIds?.length ? 50 : NOTEBOOK_SEARCH_TOP_K);
  if (r.ok === false) return r;
  const note = r.note ? `\n${r.note}` : "";
  // PHASE-0.99 S99-P16 — the notebooks chosen for this turn (the copy only holds this number's daily notebooks)
  if (onlyIds?.length && !axis?.focusNotebookId) {
    const keep = new Set(onlyIds);
    // [2026-10-11 11:24 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P20 — the copy holds only THIS number's daily notebooks. Chosen notebooks that are not in it
    // (the person's own notebooks on the website) were never searched: say so, never "no passage matches" (real turn 2026-10-11 23:17).
    const inCopy = onlyIds.filter((id) => r.days.has(id));
    const missing = onlyIds.length - inCopy.length;
    r.hits = r.hits.filter((h) => keep.has(h.notebook_id)).slice(0, NOTEBOOK_SEARCH_TOP_K);
    if (inCopy.length === 0) {
      return ketQuaLoi(
        `Các sổ đã chọn nằm trên website (không phải sổ tay của số này) nên bản sao ở máy chủ trả lời không có - CHƯA tra được lúc này vì website chưa trả lời kịp. Nói thật với người dùng là chưa tra được trong các sổ đó, mời họ hỏi lại sau ít phút; đừng trả lời như thể đã tra và không thấy, đừng thay bằng kiến thức chung.${note}`,
      );
    }
    if (r.hits.length === 0) {
      return `Bản sao sổ tay của số này không có đoạn nào khớp "${query}" trong các sổ đã chọn nằm trong bản sao (dữ liệu tới ${r.as_of || "không rõ"}).${missing > 0 ? ` ${missing} sổ đã chọn nằm trên website, chưa tra được lúc này.` : ""}${note}`;
    }
    if (missing > 0) r.note = `${r.note ? `${r.note} ` : ""}${missing} sổ đã chọn nằm trên website, chưa tra được lúc này - nói rõ khi trả lời.`;
  }
  // S89-B5: focused turn - only passages of that notebook (the cell copy holds the person's daily notebooks only)
  if (axis?.focusNotebookId) {
    const focus = axis.focusNotebookId;
    r.hits = r.hits.filter((h) => h.notebook_id === focus).slice(0, NOTEBOOK_SEARCH_TOP_K);
    if (r.hits.length === 0) {
      return `Sổ đang chọn (#${focus}) không có đoạn nào khớp "${query}" trong bản sao ở máy chủ trả lời (dữ liệu tới ${r.as_of || "không rõ"}; website chưa trả lời được lúc này). Nói thật là chưa tra được trong sổ này, đừng lấy nguồn khác thay vào.${note}`;
    }
  }
  if (r.hits.length === 0) return `Sổ ghi chú (dữ liệu tới ${r.as_of || "không rõ"}) không có đoạn nào khớp "${query}".${note}`;
  let used = 0;
  const parts: string[] = [];
  for (const h of r.hits) {
    const room = MAX_CHARS - used;
    if (room <= 80) break;
    const text = h.text.length > room ? `${h.text.slice(0, room - 1)}…` : h.text;
    used += text.length;
    const so = r.days.get(h.notebook_id);
    // PHASE-0.88 L2-5: URI chuẩn của đoạn (bizcity://notebook/{id}/passage/{pid}) để trích dẫn thống nhất
    const uri = passageUriOf(h.notebook_id, h.chunk_id);
    parts.push(`[${h.source_title || "Ghi chú"}${so ? ` - ${so}` : ""}]${uri ? ` (${uri})` : ""}\n${text.trim()}`);
  }
  return `Kết quả tra sổ ghi chú (${notebookAsOfLine(r.as_of, r.synced_at)}):${note}\n${wrapUntrustedContent(parts.join("\n\n"), "Sổ ghi chú của chủ tài khoản")}`;
}

/** S89-Q4: the person explicitly asks for more searching ("tra kỹ", "tìm thêm"...) - folded, accent-free */
const ASKS_MORE = /\b(tra|tim) (ky|them|sau|het|tiep)\b|\btra lai\b|\btim lai\b/;

export function asksForMoreSearch(text: string | undefined): boolean {
  return ASKS_MORE.test(foldVi(text ?? ""));
}

/** [2026-10-18 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A1-3 (S121-A3, I-2, D121-B43) — codes the model may pass to search INSIDE documents (max 3). */
export const DOC_CODES_MAX = 3;

/** "tl 123" / "TL123" / "tl-123" ⇒ "TL-123"; anything else ⇒ "". Pure. */
export function normalizeRegistryCode(raw: string): string {
  const m = /^\s*(TL|JE|OUT)[\s-]?(\d{1,12})\s*$/i.exec(raw);
  return m ? `${m[1]!.toUpperCase()}-${m[2]}` : "";
}

export type DocScope = { codes: string[]; entryIds: number[]; notebookIds: number[]; unknown: string[] };

/**
 * Resolve codes against the person's register (gói doc_index, readPack: role + mode + own user_hash). Codes absent from
 * the register are returned as `unknown` and never sent to the site (no guessing, no oracle). Pure over the items.
 */
export function docScopeOf(codes: readonly string[], items: readonly DocIndexItem[]): DocScope {
  const byCode = new Map<string, { entry_id: number; nb?: number }>();
  for (const r of items) if (r.row === "doc") byCode.set(r.code, { entry_id: r.entry_id, ...(r.nb ? { nb: r.nb } : {}) });
  const out: DocScope = { codes: [], entryIds: [], notebookIds: [], unknown: [] };
  for (const raw of codes.slice(0, DOC_CODES_MAX)) {
    const c = normalizeRegistryCode(raw);
    const hit = c ? byCode.get(c) : undefined;
    if (!c || !hit || hit.entry_id <= 0) { out.unknown.push(raw); continue; }
    if (out.codes.includes(c)) continue;
    out.codes.push(c);
    out.entryIds.push(hit.entry_id);
    if (hit.nb && !out.notebookIds.includes(hit.nb)) out.notebookIds.push(hit.nb);
  }
  return out;
}

/** T2: knowledge.search over the site restricted to these documents (I-2); the copy fallback keeps passages whose source title carries the code. */
async function searchDocuments(axis: TurnAxis | undefined, query: string, codes: readonly string[]): Promise<string | KetQuaLoiTool> {
  if (!axis || !isAgentRole(axis.role)) return ketQuaLoi("Tra theo mã tài liệu chỉ dành cho chủ số / nhân sự.");
  const pack = await readPack<DocIndexItem>(axis.tenantId, axis.accountId, "doc_index", { role: axis.role, modes: axis.modes, userHash: axis.userHash }).catch(() => null);
  if (!pack?.ok) return ketQuaLoi("Chưa có sổ tài liệu ở máy chủ trả lời - tra lại không kèm doc_codes.");
  const scope = docScopeOf(codes, pack.items);
  if (scope.codes.length === 0) {
    return ketQuaLoi(`Không có mã ${scope.unknown.join(", ")} trong sổ của người hỏi - đừng đoán mã; tra lại không kèm doc_codes hoặc hỏi lại tên tài liệu.`);
  }
  const unknownNote = scope.unknown.length ? `\n(Không có trong sổ: ${scope.unknown.join(", ")} - nói rõ, đừng đoán.)` : "";
  const r = await mcpFirst({
    axis,
    key: "notebook_search",
    args: { query, scope: "mine", entry_ids: scope.entryIds, ...(scope.notebookIds.length ? { notebook_ids: scope.notebookIds } : {}) },
    title: `Kết quả tra trong ${scope.codes.join(", ")}`,
    shape: vaultFirst, // [2026-11-14 08:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B2
    packKind: "owner_knowledge",
    fallback: async () => {
      const own = await searchOwnerNotebook(axis, `${query} ${scope.codes.join(" ")}`, 50);
      if (own.ok === false) return own;
      const hits = own.hits.filter((h) => scope.codes.some((c) => h.source_title.includes(c))).slice(0, NOTEBOOK_SEARCH_TOP_K);
      if (hits.length === 0) return `Bản sao ở máy chủ trả lời chưa có đoạn nào của ${scope.codes.join(", ")} khớp "${query}" - website chưa trả lời được lúc này; nói thật là chưa tra được, mời đọc cả tài liệu (read_document) hoặc thử lại sau.`;
      return hits.map((h) => `[${scope.codes.find((c) => h.source_title.includes(c))} · ${h.source_title}] ${h.text}`).join("\n\n");
    },
    degradedNote: DEGRADED_SCOPE_NOTE,
    timeoutMs: NOTEBOOK_SEARCH_TIMEOUT_MS,
  });
  return laKetQuaLoi(r) ? r : `${r}${unknownNote}`;
}

export function createNotebookSearchTool(ctx: Pick<ToolContext, "axis"> & Partial<Pick<ToolContext, "account" | "guruNotebookIds" | "agent" | "message" | "isolated">>) {
  const scopes = notebookScopes({
    axis: ctx.axis,
    guruNotebooks: (ctx.guruNotebookIds?.length ?? 0) > 0,
    tenantId: ctx.account?.tenantId ?? ctx.axis?.tenantId ?? 0,
  });
  // Callers with only an axis (tests, old paths): mine stays the default scope, refusals come from readPack as before
  const offered: NotebookScope[] = scopes.length > 0 ? scopes : ["mine"];
  const mineDesc = ctx.axis?.role === "staff" ? DESC_STAFF : DESC_OWNER;
  const description =
    offered.length === 2 ? `Hai phạm vi. scope "mine": ${mineDesc} scope "shop": ${DESC_SHOP}` : offered[0] === "shop" ? DESC_SHOP : mineDesc;
  const scopeField = z.enum(offered as [NotebookScope, ...NotebookScope[]]).describe('"mine" = Kho tri thức của chính người hỏi, "shop" = tài liệu của shop');
  return tool({
    description,
    inputSchema: z.object({
      query: z.string().min(1).max(500).describe("Từ khoá hoặc câu hỏi cần tra"),
      // PHASE-0.99 S99-P9 — 2–3 ý trong một câu hỏi ⇒ một lần gọi
      queries: z
        .array(z.string().min(1).max(200))
        .max(3)
        .optional()
        .describe("Câu hỏi có 2–3 ý khác nhau (vd doanh thu tuần trước VÀ ghi chú gặp khách A) thì tách thành tối đa 3 truy vấn ở đây; một ý thì bỏ trống"),
      scope: scopeField.optional(),
      day: z
        .string()
        .max(10)
        .optional()
        .describe('Chỉ scope "mine": hỏi về MỘT NGÀY ("hôm nay lưu gì", "hôm qua có ghi chú gì", "ngày 01/10") thì điền "today", "yesterday" hoặc YYYY-MM-DD'),
      // PHASE-0.99 S99-P16 — khoanh vùng sổ (luật bác sĩ)
      notebook_ids: z.array(z.number().int().positive()).max(FOCUS_MAX_NOTEBOOKS).optional().describe("Chỉ khi đã biết chắc sổ nào (tối đa 5 id)"),
      pick: z
        .string()
        .max(200)
        .optional()
        .describe('Khi lượt trước đã hỏi "tra trong sổ nào": điền NGUYÊN VĂN câu người dùng chọn (vd "1 và 3", "báo cáo Q3", "tất cả gần đây")'),
      // [2026-10-18 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A1-3 (S121-A3, I-2, D121-B43)
      doc_codes: z
        .array(z.string().min(2).max(24))
        .max(DOC_CODES_MAX)
        .optional()
        .describe('Chỉ scope "mine": tìm BÊN TRONG 1-3 tài liệu cụ thể của sổ tài liệu (mã TL-123 / JE-45 lấy từ "Sổ tài liệu của Boss"). Không có mã trong sổ thì bỏ trống, đừng đoán.'),
    }),
    execute: async ({ query, queries, scope, day, notebook_ids, pick, doc_codes }) => {
      try {
        if (!scope && offered.length === 2) return ketQuaLoi('Chọn scope: "mine" (sổ ghi chú của chính người hỏi) hoặc "shop" (tài liệu của shop).');
        const which: NotebookScope = scope ?? offered[0]!;
        // Never trust the model for the scope: one not offered in this turn is refused (customer ⇒ shop only)
        if (!offered.includes(which)) return ketQuaLoi(`scope "${which}" không có trong lượt này.`);
        // S89-Q4: one search per scope per turn - a fast answer, not a crawl; the UI offers "tra sâu" buttons for more
        if (ctx.axis) {
          const calls = (ctx.axis.notebookSearchCalls ??= {});
          if ((calls[which] ?? 0) >= 1 && !asksForMoreSearch(ctx.message?.text)) {
            return ketQuaLoi("Đã tra một lần trong lượt này - trả lời từ kết quả đã có; cần thêm thì mời người dùng bấm nút tra trong sổ hoặc nói \"tra kỹ\".");
          }
          calls[which] = (calls[which] ?? 0) + 1;
        }
        const qs = searchQueries(query, queries);
        if (which === "shop") return await searchShop(ctx, qs.join("; "));
        // [2026-10-18 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A1-3 (S121-A3, I-2, D121-B43) — T2: one or a few documents of the register (the owner asked to look deeper; L1 passages are enough)
        if (doc_codes?.length) return await searchDocuments(ctx.axis, qs.join("; "), doc_codes);
        // S89-B5: the person picked ONE notebook (Ask Brain focus) - search that notebook only, never the day filter
        const focus = ctx.axis?.focusNotebookId;
        if (focus) {
          return await mcpFirst({ axis: ctx.axis, key: "notebook_search", args: { query: qs.join("; "), scope: "mine", notebook_ids: [focus] }, title: `Kết quả tra sổ #${focus}`, packKind: "owner_knowledge", fallback: () => searchMine(ctx.axis, qs.join(" ")), shape: vaultFirst });
        }
        // Câu hỏi theo NGÀY: lọc theo sổ ngày (notebook_meta) trên bản sao của cell - knowledge.search (MCP) và BM25 chỉ
        // tìm nội dung, mà ngày chỉ nằm ở tên sổ (F2: không hỏi chọn sổ).
        const dk = dayKeyOf(day, qs[0]!, new Date(), botTimeZone());
        // [2026-11-14 08:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B2 — Vault-first (S149-C3): new files are rows of the Journal index, no longer pages of a day notebook ⇒ the index of THAT day answers first;
        // the day notebook (files saved before the switch) only when the index has no row or cannot be reached
        if (dk) {
          const di = await dayIndex(ctx.axis, ctx.isolated === true, dk);
          if (di.checked && di.rows > 0) return `${sayOf(di, { notebooks: null, passages: null })}\n${dayIndexLine(dk, di.by)}\n${di.section}`;
          return await searchMineDay(ctx.axis, dk, qs.join(" "));
        }
        // [2026-10-24 01:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B3 (D131-3, doc 20 §4): the INDEX first — journal.find on title + summary (or the doc_index pack when the site is slow); L2 only adds content.
        // One call ≤ 300 ms; it never blocks the content search and never decides "không có" alone.
        const idx = await indexFirst(ctx.axis, ctx.isolated === true, qs);
        // PHASE-0.99 S99-P16 (doc 60) — khoanh vùng 3–5 sổ trước khi tìm; chưa đủ điểm thì hỏi một câu
        const focusing = await chooseNotebooks(ctx, qs, notebook_ids, pick);
        if (focusing.kind === "ask") {
          if (ctx.axis?.notebookSearchCalls) ctx.axis.notebookSearchCalls[which] = Math.max(0, (ctx.axis.notebookSearchCalls[which] ?? 1) - 1); // asking is not a search
          return focusing.text;
        }
        const ids = focusing.ids;
        // PHASE-0.88 Q88-5: scope mine = knowledge.search over MCP first (owner/staff), the owner_knowledge copy on any failure
        const runOne = (q: string) =>
          mcpFirst({
            axis: ctx.axis,
            key: "notebook_search",
            args: { query: q, scope: "mine", ...(ids.length ? { notebook_ids: ids } : {}) },
            title: qs.length > 1 ? `Kết quả tra Kho tri thức cho "${q}"` : "Kết quả tra Kho tri thức", // [2026-11-14 08:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B2
            shape: vaultFirst,
            packKind: "owner_knowledge",
            fallback: () => searchMine(ctx.axis, q, ids),
            degradedNote: DEGRADED_SCOPE_NOTE,
            timeoutMs: NOTEBOOK_SEARCH_TIMEOUT_MS,
          });
        const parts = await Promise.all(qs.map((q) => runOne(q).catch((err) => ketQuaLoi(`Tra "${q}" lỗi: ${err instanceof Error ? err.message : String(err)}`))));
        const ok = parts.filter((p): p is string => !laKetQuaLoi(p));
        // [2026-10-24 01:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B3 — the index has rows but the content search failed ⇒ still answer from the index (codes + names), say the content was not reached
        if (ok.length === 0) return idx.rows > 0 ? `${sayOf(idx, { notebooks: ids.length || null, passages: null, names: focusing.names })}\n${idx.section}\n(Nội dung chưa tra được lúc này - nói rõ khi trả lời.)` : parts[0]!;
        const failed = parts.length - ok.length;
        const body = ok.join("\n\n");
        // [2026-10-24 01:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B3 — ONE opening sentence (say.ts) replaces the "Phạm vi" line: what was checked (index N rows · content M notebooks) and the only conclusions allowed
        const passages = ok.every((p) => CONTENT_EMPTY_RE.test(p)) ? 0 : null;
        const open = sayOf(idx, { notebooks: ids.length || null, passages, names: focusing.names });
        const guess = focusing.guess ? "\n(Tra tạm vì người dùng chưa chọn được sổ - nói rõ.)" : "";
        return `${open}${guess}${idx.section ? `\n${idx.section}` : ""}${failed ? `\n(${failed} ý chưa tra được lúc này - nói rõ khi trả lời.)` : ""}\n${body}`;
      } catch (err) {
        return ketQuaLoi(`Tra sổ ghi chú lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

/** PHASE-0.99 S99-P20 — a notebook search over MCP may take longer than the 5 s read default (the Hub / relay cap is 8 s) */
export const NOTEBOOK_SEARCH_TIMEOUT_MS = 8_000;

// [2026-10-24 01:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B3 — the index step of notebook_search (D131-3): brain-api find on the cleaned words, layers document · notebook · output, ≤ 10 rows, ≤ 300 ms
export const INDEX_FIRST_TIMEOUT_MS = 300;
export const INDEX_FIRST_LIMIT = 10;
/** an L2 answer with no passage: the site's JSON (`"passages":[]`) or the copy's sentences */
const CONTENT_EMPTY_RE = /"passages":\s*\[\]|không có đoạn nào|chưa có đoạn nào/;
export type IndexFirst = { rows: number; source: "site" | "pack" | null; as_of: string | null; section: string; door: string | null; checked: boolean };
const NO_INDEX: IndexFirst = { rows: 0, source: null, as_of: null, section: "", door: null, checked: false };

/** rows ⇒ the lines the model reads (code · title · date) — codes first (ACI), never a body */
export function indexSection(items: readonly Record<string, unknown>[], max = INDEX_FIRST_LIMIT): string {
  if (items.length === 0) return "";
  const lines = items.slice(0, max).map((r) => `- ${String(r.ref_code ?? (r.entry_id ? `#${r.entry_id}` : "?"))} · ${String(r.title ?? "").slice(0, 120)}${r.doc_date ? ` · ${String(r.doc_date)}` : ""}${r.kind ? ` · ${String(r.kind)}` : ""}`);
  return `Chỉ mục (${items.length} dòng khớp — trả lời bằng mã + tên; muốn nội dung bên trong thì gọi lại với doc_codes):\n${lines.join("\n")}`;
}

/** the find result ⇒ what the search needs (pure) */
export function indexFirstOf(r: FindResult | null, max = INDEX_FIRST_LIMIT): IndexFirst {
  if (!r) return NO_INDEX;
  if (!r.ok) return { ...NO_INDEX, door: r.door, checked: false };
  // [2026-10-25 03:46 PM Johnny Chu - Chu Hoàng Anh] rows left out of a date range because they carry no date are SAID, never hidden behind "0 dòng" (web-76 review)
  const undated = r.undated ? `\n(${r.undated} tài liệu không có ngày nên không xếp được vào khoảng thời gian này — nói rõ nếu trả lời "không có".)` : "";
  return { rows: r.items.length, source: r.source, as_of: r.as_of, section: `${indexSection(r.items, max)}${undated}`, door: null, checked: true };
}

// [2026-11-14 08:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B2 — one day of the Journal index (from = to = that day; the site compares a row without a date on the paper by its booking day, date_fallback created)
export const DAY_INDEX_LIMIT = 20;
// [2026-11-14 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B2 đợt B — the SAVED-ON day first (site journal.find saved_from / saved_to: "hôm nay lưu gì" includes a paper dated another day); a site that refuses the keys (older
// plugin) or a pack answer (no saved time) ⇒ once more by the date on the paper (from / to) as before. `by` says which date was compared.
export type DayIndex = IndexFirst & { by: "saved" | "paper" };
async function dayIndex(axis: TurnAxis | undefined, isolated: boolean, dayKey: string): Promise<DayIndex> {
  if (!axis || !isAgentRole(axis.role) || !/^\d{8}$/.test(dayKey)) return { ...NO_INDEX, by: "paper" };
  const iso = `${dayKey.slice(0, 4)}-${dayKey.slice(4, 6)}-${dayKey.slice(6, 8)}`;
  const scope = turnSiteScopeOf(axis, isolated, JOURNAL_TOOL.find);
  const opts = { axis, timeoutMs: NOTEBOOK_SEARCH_TIMEOUT_MS };
  const layers = ["document", "notebook", "output"] as const;
  const saved = await brainApi.find(scope, { saved_from: iso, saved_to: iso, layers, limit: DAY_INDEX_LIMIT }, opts).catch(() => null);
  if (saved && saved.ok && saved.source === "site") return { ...indexFirstOf(saved, DAY_INDEX_LIMIT), by: "saved" };
  const paper = await brainApi.find(scope, { from: iso, to: iso, layers, limit: DAY_INDEX_LIMIT }, opts).catch(() => null);
  return { ...indexFirstOf(paper, DAY_INDEX_LIMIT), by: "paper" };
}
/** the line that says what a day listing is — honest about the date it compares. Pure. */
export function dayIndexLine(dayKey: string, by: "saved" | "paper" = "paper"): string {
  const d = `${dayKey.slice(6, 8)}/${dayKey.slice(4, 6)}/${dayKey.slice(0, 4)}`;
  if (by === "saved") return `Kho tri thức — những gì đã LƯU ngày ${d} (theo ngày lưu, kể cả tài liệu đề ngày khác):`; // [2026-11-14 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B2 đợt B
  return `Kho tri thức ngày ${dayKey.slice(6, 8)}/${dayKey.slice(4, 6)}/${dayKey.slice(0, 4)} (theo ngày ghi trên tài liệu; tài liệu không ghi ngày thì theo ngày lưu - một tài liệu đề ngày khác nhưng lưu hôm đó có thể không nằm trong danh sách này, nói rõ nếu người hỏi cần đủ).`;
}

/** [2026-11-14 08:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B2 — Kho tri thức passages (`vault_passages` {title, folder, text, ref?}) FIRST, one compact line each with the TL- code; the notebook passages after. Pure. */
export function vaultFirst(data: Record<string, unknown>): Record<string, unknown> {
  const raw = Array.isArray(data.vault_passages) ? data.vault_passages : [];
  if (raw.length === 0) return data;
  const lines: string[] = [];
  for (const p of raw) {
    if (!p || typeof p !== "object") continue;
    const o = p as Record<string, unknown>;
    const text = typeof o.text === "string" ? o.text.replace(/\s+/g, " ").trim() : "";
    if (!text) continue;
    const head = [typeof o.ref === "string" ? o.ref : "", typeof o.title === "string" ? o.title : "", typeof o.folder === "string" && o.folder ? `thư mục ${o.folder}` : ""].filter(Boolean).join(" · ");
    lines.push(`[${head || "Kho tri thức"}] ${text.slice(0, 900)}`);
  }
  if (lines.length === 0) return data;
  const { vault_passages: _v, ...rest } = data;
  return { kho_tri_thuc: lines, ...rest };
}

async function indexFirst(axis: TurnAxis | undefined, isolated: boolean, qs: readonly string[]): Promise<IndexFirst> {
  if (!axis || !isAgentRole(axis.role)) return NO_INDEX;
  // R-JN-29: a safety net INSIDE the deep search (D131-3), not the ledger door — listing / time-window questions go to journal_find before this tool is ever called
  const text = cleanFindText(qs.join(" "));
  if (!text) return NO_INDEX;
  const scope = turnSiteScopeOf(axis, isolated, JOURNAL_TOOL.find);
  // [2026-10-24 06:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-Mb — synonyms / a person in the question ⇒ journal.find v2 (terms · match · person, scored on
  // OCR + description + keywords); nothing to expand ⇒ the same `q` call as before
  const x = expandFindQuery(qs.join(" , "));
  const q = x.expanded ? { terms: x.terms, match: x.match, ...(x.person ? { person: x.person } : {}) } : { text };
  const r = await brainApi.find(scope, { ...q, layers: ["document", "notebook", "output"], limit: INDEX_FIRST_LIMIT }, { axis, timeoutMs: INDEX_FIRST_TIMEOUT_MS }).catch(() => null);
  return indexFirstOf(r);
}

/** the opening instruction: say.ts over index + content; an unchecked index (door closed / not eligible) is said as such, never as "0 rows" */
function sayOf(idx: IndexFirst, content: { notebooks: number | null; passages: number | null; names?: readonly string[] }): string {
  const input: SayInput = { index: idx.checked ? { rows: idx.rows, source: idx.source ?? "site", as_of: idx.as_of } : null, content: { ...content, ...(content.names?.length ? { names: content.names.slice(0, 5) } : {}) } };
  const line = brainApi.say(input);
  return idx.checked || !idx.door ? line : `${line} (Chỉ mục chưa tra được: cửa sổ trên website ${idx.door}.)`;
}

/** PHASE-0.99 S99-P7 — what the cell copy cannot hold: the person's own notebooks on the web (L2) */
export const DEGRADED_SCOPE_NOTE = "Chỉ tra được sổ tay của số này; sổ của Boss trên website chưa tra được lúc này - nói rõ điều này.";

/** PHASE-0.99 S99-P9 — 1–3 distinct queries (`queries` wins when given; switch NOTEBOOK_MULTI_QUERY=0 ⇒ the first only) */
export function searchQueries(query: string, queries: readonly string[] | undefined): string[] {
  const list = queries?.length ? queries : [query];
  const uniq = [...new Set(list.map((q) => q.trim()).filter(Boolean))];
  const out = uniq.length ? uniq : [query.trim()];
  return notebookMultiQuery() ? out.slice(0, 3) : out.slice(0, 1);
}

// [2026-10-24 01:01 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B3 — + names (for say.ts "nội dung (N sổ: …)") and guess (F7: searched without the owner's pick)
type Focusing = { kind: "ask"; text: string } | { kind: "search"; ids: number[]; scopeLine: string; names?: string[]; guess?: boolean };

/**
 * PHASE-0.99 S99-P16 (doc 60 §3–5) — which notebooks this search may touch. Explicit ids win; otherwise score the
 * candidates (S99-P14/P15) and either search the 3–5 best or return ONE question (need_choice). The fact
 * `notebook_focus` only remembers the options/round/choice for the next turn; it never drives the flow. No candidates
 * (no copy, old site) ⇒ search as before (ids [] = the site's layered set, capped at 5 there).
 */
async function chooseNotebooks(
  ctx: Pick<ToolContext, "axis"> & Partial<Pick<ToolContext, "message">>,
  qs: readonly string[],
  explicit: readonly number[] | undefined,
  pick: string | undefined,
): Promise<Focusing> {
  const ax = ctx.axis;
  if (explicit?.length) return { kind: "search", ids: [...new Set(explicit)].slice(0, FOCUS_MAX_NOTEBOOKS), scopeLine: "" };
  if (!ax || !isAgentRole(ax.role)) return { kind: "search", ids: [], scopeLine: "" };
  const key = focusFactKey(ax.tenantId, ax.accountId, ctx.message?.threadId ?? "web", ax.userHash);
  const text = ctx.message?.text ?? "";
  if (asksToChangeNotebook(text)) clearFocusFact(key);
  const fact = readFocusFact(key);
  const joined = qs.join(" ");
  const { cands, hints } = await mineCandidates(ax, joined);
  if (cands.length === 0) return { kind: "search", ids: [], scopeLine: "" };
  const scored = scoreNotebooks(joined, cands, { now: Date.now(), focus: fact?.chosen ?? [], dayKey: null });
  // a short message right after our question is a reply to it; a long new question starts the rounds again
  const replying = !!fact && fact.round > 0 && text.trim().length <= 60;
  const d: FocusDecision = notebookFocusOn()
    ? decideFocus(scored, {
        threshold: focusThreshold(ax.consult?.minScore),
        round: replying ? fact!.round : 0,
        pick: pick ?? (replying ? text : undefined),
        role: ax.role === "staff" ? "staff" : "owner",
        offered: replying && fact!.offered.length ? fact!.offered : undefined,
      })
    : { kind: "results", rule: "F8", ids: scored.slice(0, FOCUS_MAX_NOTEBOOKS).map((s) => s.id) };
  if (d.kind === "need_choice") {
    writeFocusFact(key, { offered: d.options, round: d.round, chosen: fact?.chosen ?? [], at: Date.now() });
    return {
      kind: "ask",
      text: `need_choice (vòng ${d.round}/2): chưa đủ chắc nên tra sổ nào. Gửi NGUYÊN câu hỏi dưới đây cho người dùng (chỉ đổi xưng hô cho hợp), KHÔNG đoán sổ, KHÔNG gọi lại notebook_search trong lượt này:\n${focusQuestion(d, hints)}`,
    };
  }
  writeFocusFact(key, { offered: fact?.offered ?? [], round: 0, chosen: d.ids, at: Date.now() });
  const title = new Map(cands.map((c) => [c.id, c.title]));
  const names = d.ids.map((id) => title.get(id) ?? `Sổ #${id}`).join(", ");
  const more = d.kind === "results" && d.more ? ` Còn ${d.more} sổ khác cũng có thể liên quan - cuối câu trả lời hỏi người dùng có muốn tra thêm sổ nào không.` : "";
  const guess = d.rule === "F7" ? " (tra tạm vì người dùng chưa chọn được - nói rõ)" : "";
  return { kind: "search", ids: d.ids, names: d.ids.map((id) => title.get(id) ?? `Sổ #${id}`), guess: d.rule === "F7", scopeLine: `Phạm vi${guess}: tra trong ${d.ids.length} sổ: ${names}. Mở đầu câu trả lời bằng nửa câu «Em tra trong ${d.ids.length} sổ: ${names}».${more}` };
}
