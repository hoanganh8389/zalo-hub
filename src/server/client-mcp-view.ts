/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// @axis twin-agent-axis@1 seam SEAM-5
// [2026-10-08 11:33 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C1…C7 — phần THUẦN của trang "Client & MCP" (doc 50 §1b/§3): dựng dòng tool theo
// principal, nhãn trạng thái gói, cờ "Cần xem", che mục gói, gộp nhật ký đồng bộ. Không đọc DB, không gọi site - route chỉ gom dữ liệu rồi gọi các hàm này.
import type { BizcityClientSyncEntry } from "../brain-core/packs/client-sync-log.js";
import type { SiteToolDescriptor } from "../brain-core/mcp/site-tools.js";
import type { BizcityScenarioLogRow } from "../brain-core/trace/scenario-match-log.js";
import { AN_NOI_DUNG } from "./tenant-redact.js";

export type BizcityClientMcpPrincipal = "owner" | "staff" | "guest";

export type BizcityClientMcpToolRow = {
  name: string;
  title: string;
  kind: "read" | "write";
  /** `system` = cell tự gọi (CELL_SYSTEM_MCP_TOOLS), không đưa cho model */
  visible: "model" | "system";
  params: { name: string; required: boolean }[];
  calls_24h: number;
  confirm: "never" | "always";
  /** chỉ tool đọc, không phải tool hệ thống, mới có nút "Gọi thử" */
  can_test: boolean;
  /** [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-CU1 — nhóm vai (knowledge/action) + vai site khai (`_meta.bizcity.roles`) + schema đầu vào site khai (selfcheck đọc need/group_id/facets) */
  group: string;
  roles: string[];
  input_schema: Record<string, unknown>;
};

/** Tham số của một tool từ inputSchema (tên + bắt buộc), giữ thứ tự khai báo */
export function bizcityToolParams(schema: Record<string, unknown>): { name: string; required: boolean }[] {
  const props = schema.properties && typeof schema.properties === "object" && !Array.isArray(schema.properties) ? Object.keys(schema.properties as object) : [];
  const req = new Set(Array.isArray(schema.required) ? schema.required.filter((x): x is string => typeof x === "string") : []);
  return props.map((name) => ({ name, required: req.has(name) }));
}

/**
 * Dòng bảng tools/list cho một principal. Khách vãng lai chỉ thấy các tool trong `customerAllowed` (CUSTOMER_TOOLS_ALLOWED);
 * tool hệ thống không bao giờ hiện cho khách. Tool đổi tên (deprecatedAliasOf) không hiện - cell không bao giờ đưa nó.
 */
export function bizcityToolRows(
  tools: readonly SiteToolDescriptor[],
  principal: BizcityClientMcpPrincipal,
  o: { system: ReadonlySet<string>; customerAllowed: ReadonlySet<string>; calls24h?: ReadonlyMap<string, number> },
): BizcityClientMcpToolRow[] {
  const rows: BizcityClientMcpToolRow[] = [];
  for (const t of tools) {
    if (t.bizcity.deprecatedAliasOf) continue;
    const system = o.system.has(t.name);
    if (principal === "guest" && (system || !o.customerAllowed.has(t.name))) continue;
    rows.push({
      name: t.name,
      title: t.title,
      kind: t.readOnly ? "read" : "write",
      visible: system ? "system" : "model",
      params: bizcityToolParams(t.inputSchema),
      calls_24h: o.calls24h?.get(t.name) ?? 0,
      confirm: t.bizcity.confirm,
      can_test: t.readOnly && !system,
      group: t.bizcity.group ?? "",
      roles: t.bizcity.roles ?? [],
      input_schema: t.inputSchema,
    });
  }
  return rows.sort((a, b) => Number(a.visible === "system") - Number(b.visible === "system") || a.name.localeCompare(b.name));
}

/** Đếm lần gọi theo tool từ `agent_turns.meta.mcp_calls` (chuỗi JSON thô; dòng hỏng bỏ qua) */
export function bizcityCountMcpCalls(metas: readonly (string | null)[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const raw of metas) {
    if (!raw) continue;
    try {
      const m = JSON.parse(raw) as { mcp_calls?: { tool?: unknown }[] };
      for (const c of m.mcp_calls ?? []) if (typeof c.tool === "string") out.set(c.tool, (out.get(c.tool) ?? 0) + 1);
    } catch {
      /* meta hỏng - bỏ qua dòng */
    }
  }
  return out;
}

export type BizcityPackStatus = "ok" | "not_modified" | "capped" | "owner_mismatch" | "hub_unreachable" | "site_has_no_source" | "site_newer";

/**
 * Trạng thái một gói theo báo cáo kéo gói GẦN NHẤT (client-sync-log) + cờ stale của hàng: stale ⇒ site đã báo bản mới; lỗi
 * của đúng loại ⇒ mã lỗi; kéo được ⇒ ok; không đổi ⇒ not_modified; chưa có báo cáo (cell vừa khởi động) ⇒ ok.
 */
export function bizcityPackStatusOf(kind: string, stale: boolean, lastSync: BizcityClientSyncEntry | undefined): BizcityPackStatus {
  if (stale) return "site_newer";
  const d = (lastSync?.detail ?? {}) as { code?: string; pulled?: string[]; unchanged?: string[]; errors?: { kind: string; code: string }[]; capped?: boolean };
  const err = (d.errors ?? []).find((e) => e.kind === kind);
  if (err) return err.code === "capped" || err.code === "owner_mismatch" || err.code === "hub_unreachable" ? err.code : "hub_unreachable";
  if (d.code === "owner_mismatch") return "owner_mismatch";
  if ((d.pulled ?? []).includes(kind)) return "ok";
  if ((d.unchanged ?? []).includes(kind)) return "not_modified";
  if (d.capped) return "capped";
  return "ok";
}

export type BizcityAttention = "site_newer" | "mcp_error" | "capped" | "owner_mismatch" | "not_configured" | "pack_error";

/** Lý do một số cần người xem (chip "Cần xem" = lệch bản ∨ lỗi MCP ∨ capped ∨ owner_mismatch; thêm kịch bản chưa dùng được) */
export function bizcityAttentionOf(o: { pending: boolean; mcpReachable: boolean | null; lastPackSync?: BizcityClientSyncEntry; notConfigured: number }): BizcityAttention[] {
  const out: BizcityAttention[] = [];
  if (o.pending) out.push("site_newer");
  if (o.mcpReachable === false) out.push("mcp_error");
  const d = (o.lastPackSync?.detail ?? {}) as { code?: string; capped?: boolean };
  if (d.capped) out.push("capped");
  if (d.code === "owner_mismatch") out.push("owner_mismatch");
  else if (o.lastPackSync && !o.lastPackSync.ok && d.code !== "disabled") out.push("pack_error");
  if (o.notConfigured > 0) out.push("not_configured");
  return out;
}

/** Khoá được giữ nguyên khi che mục gói: định danh, đếm, thời điểm, trạng thái - không phải dữ liệu của khách/doanh nghiệp */
const SAFE_PACK_KEYS = new Set(["kind", "status", "version", "updated_at", "as_of", "day_key", "source_count", "notebook_id", "source_id", "hash", "chunk_id", "item_rev", "skeleton_status"]);

/**
 * Che 1 mục gói theo S81-X1a: giữ hình (khoá), thay giá trị không an toàn bằng AN_NOI_DUNG. Gói `automation` là định nghĩa
 * kịch bản do site cấu hình (tên, từ khoá, input) - không phải dữ liệu người - nên giữ nguyên để soát kịch bản (mockup khung B).
 */
export function bizcityRedactPackItem(kind: string, item: unknown, hide: boolean): unknown {
  if (!hide || kind === "automation") return item;
  if (!item || typeof item !== "object") return item === null || item === undefined ? item : AN_NOI_DUNG;
  if (Array.isArray(item)) return item.map(() => AN_NOI_DUNG);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(item as Record<string, unknown>)) out[k] = SAFE_PACK_KEYS.has(k) || v === null || v === "" ? v : AN_NOI_DUNG;
  return out;
}

export type BizcityClientLogKind = "invalidate" | "pack_sync" | "tools_list" | "job_result" | "job_due" | "scenario_match"; // [2026-10-08 02:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-11
export type BizcityClientLogRow = { at: string; kind: BizcityClientLogKind; ok: boolean; detail: Record<string, unknown> };

export const CLIENT_MCP_LOG_KINDS: readonly BizcityClientLogKind[] = ["invalidate", "pack_sync", "tools_list", "job_result", "job_due", "scenario_match"];

/**
 * Gộp nhật ký đồng bộ (bộ nhớ vòng) + nhật ký nhận diện kịch bản (bảng) thành một dòng thời gian, mới nhất trước. Câu nhắn
 * (đã che SĐT/email, cắt 60) bị ẩn hẳn khi `hide` (tenant-redact). `text_hash` không bao giờ trả ra.
 */
export function bizcityMergeClientLog(sync: readonly BizcityClientSyncEntry[], matches: readonly BizcityScenarioLogRow[], o: { hide: boolean; kind?: BizcityClientLogKind | ""; limit: number }): BizcityClientLogRow[] {
  const rows: BizcityClientLogRow[] = [];
  for (const e of sync) rows.push({ at: e.at, kind: e.kind, ok: e.ok, detail: e.detail });
  for (const m of matches) {
    rows.push({
      at: m.at,
      kind: "scenario_match",
      ok: m.outcome !== "model_ignored" && m.outcome !== "refused_not_configured",
      detail: { role: m.role, text_preview: o.hide ? AN_NOI_DUNG : m.text_preview, top: m.top, chosen_slug: m.chosen_slug, would: m.would, outcome: m.outcome },
    });
  }
  const filtered = o.kind ? rows.filter((r) => r.kind === o.kind) : rows;
  return filtered.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, Math.max(1, o.limit));
}

/**
 * [2026-10-11 11:07 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-S3 — số mục `items` trong kết quả MCP (structuredContent.data.items, hoặc
 * structuredContent.items); không có mảng ⇒ null. THUẦN — chỉ đếm, không đọc nội dung.
 */
export function bizcityResultItemsCount(result: unknown): number | null {
  const sc = result && typeof result === "object" ? (result as { structuredContent?: unknown }).structuredContent : undefined;
  if (!sc || typeof sc !== "object") return null;
  const data = (sc as { data?: unknown }).data;
  const items = data && typeof data === "object" && Array.isArray((data as { items?: unknown }).items) ? (data as { items: unknown[] }).items : (sc as { items?: unknown }).items;
  return Array.isArray(items) ? items.length : null;
}
