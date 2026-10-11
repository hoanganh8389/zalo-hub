// @axis twin-agent-axis@1 tool notebook_search
import { tool } from "ai";
import { z } from "zod";
import { Bm25Index } from "../../../brain-core/knowledge/bm25.js";
import { fuseRanks, vectorRank } from "../../../brain-core/knowledge/vector.js";
import { readPack, type NotebookMetaItem, type OwnerKnowledgeItem, type PackRefusal } from "../../../brain-core/packs/store.js";
import { refreshPacksIfOld } from "../../../brain-core/packs/sync.js";
import { recordPackRead, type TurnAxis } from "../../turn-axis.js";
import { isAgentRole } from "../../turn-role.js";
import { knowledgeSection, retrieveKnowledge } from "../../../brain-core/knowledge/retrieve.js";
import { listLocalNotebooks } from "../../../brain-core/knowledge/store.js";
import { guruNotebookUriOf, guruUriRefOf, passageUriOf } from "../../../brain-core/mcp/resource-uri.js";
import type { ToolContext, TurnToolContext } from "../tool-catalog-types.js";
import { ownerModeAllowedForTenant } from "../tenant-tool-policy.js";
import { ketQuaLoi, type KetQuaLoiTool } from "../tool-failure-result.js";
import { wrapUntrustedContent } from "../wrap-untrusted-content.js";
import { mcpFirst } from "./mcp-first.js";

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
export type NotebookSearchOk = { ok: true; as_of: string; version: string; hits: NotebookHit[]; days: Map<number, string>; note: string };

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
  return { ok: true, as_of: r.pack.asOf, version: r.pack.version, hits, days, note: packFreshnessNote(r.pack) };
}

/** W2-10: staff wording for a staff turn; owner wording (owner schema bytes) unchanged */
const DESC_OWNER =
  "Tra sổ ghi chú theo ngày của CHỦ tài khoản (tài liệu, ảnh, ghi nhớ chủ đã gửi cho số này). Chỉ gọi khi chủ đồng ý tra sổ hoặc chủ nhắc tới sổ ghi chú/tài liệu đã lưu. Kết quả là dữ liệu tham khảo kèm thời điểm dữ liệu (as_of).";
const DESC_STAFF =
  "Tra sổ ghi chú theo ngày CỦA RIÊNG người đang nhắn (nhân sự của shop: tài liệu, ảnh, ghi nhớ họ đã gửi cho số này). Chỉ gọi khi họ đồng ý tra sổ hoặc tự nhắc tới sổ ghi chú/tài liệu đã lưu. Kết quả là dữ liệu tham khảo kèm thời điểm dữ liệu (as_of).";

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
  if (ax && isAgentRole(ax.role) && ax.modes.includes(NOTEBOOK_SEARCH_GATE.mode) && ownerModeAllowedForTenant(NOTEBOOK_SEARCH_GATE.mode, t.tenantId)) {
    out.push("mine");
  }
  if (t.guruNotebooks) out.push("shop");
  return out;
}

async function searchShop(ctx: Partial<Pick<ToolContext, "account" | "guruNotebookIds" | "agent">>, query: string): Promise<string | KetQuaLoiTool> {
  const ids = ctx.guruNotebookIds ?? [];
  const tenantId = ctx.account?.tenantId ?? 0;
  if (ids.length === 0 || tenantId <= 0) return ketQuaLoi("Shop chưa có tài liệu tri thức nào trên máy chủ trả lời.");
  const r = await retrieveKnowledge(tenantId, ids, query, { k: NOTEBOOK_SEARCH_TOP_K, maxChars: MAX_CHARS, accountId: ctx.account?.id ?? "" });
  if (r.hits.length === 0) return `Tài liệu của shop không có đoạn nào khớp "${query}" - nói thật là chưa có thông tin, đừng đoán.`;
  // PHASE-0.88 L2-5: mỗi đoạn kèm URI chuẩn bizcity://guru/{ref}/notebook/{id} (Guru đang trả lời số; thiếu thì Guru của bản C-4)
  const turnRef = ctx.agent && ctx.agent.tenantId > 0 && guruUriRefOf(ctx.agent.agentRef) !== null ? ctx.agent.agentRef : null;
  const refOf = new Map((await listLocalNotebooks(tenantId)).map((n) => [n.notebookId, n.guruRef]));
  return knowledgeSection(r.hits, (h) => guruNotebookUriOf(turnRef ?? refOf.get(h.notebook_id), h.notebook_id));
}

async function searchMine(axis: TurnAxis | undefined, query: string): Promise<string | KetQuaLoiTool> {
  const r = await searchOwnerNotebook(axis, query);
  if (r.ok === false) return r;
  const note = r.note ? `\n${r.note}` : "";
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
  return `Kết quả tra sổ ghi chú (as_of ${r.as_of || "không rõ"}):${note}\n${wrapUntrustedContent(parts.join("\n\n"), "Sổ ghi chú của chủ tài khoản")}`;
}

export function createNotebookSearchTool(ctx: Pick<ToolContext, "axis"> & Partial<Pick<ToolContext, "account" | "guruNotebookIds" | "agent">>) {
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
  const scopeField = z.enum(offered as [NotebookScope, ...NotebookScope[]]).describe('"mine" = sổ ghi chú của chính người hỏi, "shop" = tài liệu của shop');
  return tool({
    description,
    inputSchema: z.object({
      query: z.string().min(1).max(500).describe("Từ khoá hoặc câu hỏi cần tra"),
      scope: scopeField.optional(),
    }),
    execute: async ({ query, scope }) => {
      try {
        if (!scope && offered.length === 2) return ketQuaLoi('Chọn scope: "mine" (sổ ghi chú của chính người hỏi) hoặc "shop" (tài liệu của shop).');
        const which: NotebookScope = scope ?? offered[0]!;
        // Never trust the model for the scope: one not offered in this turn is refused (customer ⇒ shop only)
        if (!offered.includes(which)) return ketQuaLoi(`scope "${which}" không có trong lượt này.`);
        if (which === "shop") return await searchShop(ctx, query);
        // PHASE-0.88 Q88-5: scope mine = knowledge.search over MCP first (owner/staff), the owner_knowledge copy on any failure
        return await mcpFirst({ axis: ctx.axis, key: "notebook_search", args: { query, scope: "mine" }, title: "Kết quả tra sổ ghi chú", packKind: "owner_knowledge", fallback: () => searchMine(ctx.axis, query) });
      } catch (err) {
        return ketQuaLoi(`Tra sổ ghi chú lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}
