// @axis twin-agent-axis@1 tool notebook_digest
import { tool } from "ai";
import { z } from "zod";
import { readPack, type DocIndexItem, type NotebookMetaItem, type PackRefusal } from "../../../brain-core/packs/store.js";
import { recordPackRead, type TurnAxis } from "../../turn-axis.js";
import { isAgentRole } from "../../turn-role.js";
import { asOfWithLocal } from "../as-of-local.js";
import { ketQuaLoi, type KetQuaLoiTool } from "../tool-failure-result.js";
import type { ToolContext } from "../tool-catalog-types.js";

/**
 * PHASE-0.99 S99-P47 (doc 90 §3, MT3) — tool `notebook_digest`: "sổ ghi chú của anh/chị có gì" trả lời được NGAY, mỗi
 * sổ một dòng quickview + gợi ý hỏi sâu, thay vì chủ phải nhớ đúng tên sổ rồi gọi `notebook_search`.
 *
 * Đọc THUẦN từ pack `notebook_meta` (đã đồng bộ sẵn, cùng cơ chế owner_knowledge của notebook_search) - không gọi
 * site, không embedding, không tốn token mô hình để truy xuất. `topic`/`summary` là thẻ sổ đã có sẵn từ skeleton site
 * dựng sau mỗi lần nạp (S99-P30/P31), không phải việc tool này tính ra.
 */
export const NOTEBOOK_DIGEST_GATE = { mode: "notebook", group: "read" } as const;

/** Trần số sổ liệt kê - đủ cho "tổng hợp gần đây", không làm tràn một tin Zalo (R-AF-13). */
export const DIGEST_MAX_NOTEBOOKS = 7;
/** Tóm tắt mỗi sổ cắt ở đây - thẻ sổ phía site đã cắt 240 ký tự (S99-P31 cardOf), rút gọn thêm cho một dòng dễ đọc. */
const SUMMARY_MAX_CHARS = 160;

const REFUSAL_TEXT: Record<PackRefusal, string> = {
  not_owner_turn: "not_owner_turn: chỉ chủ tài khoản (nhắn riêng cho số này) mới tổng hợp được sổ ghi chú.",
  mode_not_allowed: "mode_not_allowed: chủ số chưa được cấp quyền dùng sổ ghi chú qua Agent (Bot Studio - Agent của chủ).",
  not_own_notebook: "not_own_notebook: sổ ghi chú đang lưu ở máy chủ không phải của chủ số hiện tại - không đọc được.",
  pack_missing: "Chưa có sổ ghi chú nào được đồng bộ về máy chủ trả lời (hoặc chưa có ghi chú nào). Nói thật với chủ, có thể vừa gửi tài liệu thì đợi vài phút rồi hỏi lại.",
};

export type NotebookDigestEntry = { notebookId: number; title: string; sourceCount: number; topic?: string; summary?: string; updatedAt: string };
export type NotebookDigestOk = { ok: true; asOf: string; version: string; entries: NotebookDigestEntry[]; truncated: boolean };

/** Mới nhất trước (updated_at), cắt ở DIGEST_MAX_NOTEBOOKS - không đoán "quan trọng", chỉ theo thời gian như mọi danh sách sổ khác trong repo. */
function newestFirst(items: readonly NotebookMetaItem[]): { entries: NotebookDigestEntry[]; truncated: boolean } {
  const sorted = [...items].sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""));
  const entries = sorted.slice(0, DIGEST_MAX_NOTEBOOKS).map((it) => ({
    notebookId: it.notebook_id,
    title: it.title || `Sổ #${it.notebook_id}`,
    sourceCount: Number.isFinite(it.source_count) ? it.source_count : 0,
    topic: it.topic?.trim() || undefined,
    summary: it.summary?.trim() || undefined,
    updatedAt: it.updated_at,
  }));
  return { entries, truncated: sorted.length > DIGEST_MAX_NOTEBOOKS };
}

/**
 * Đọc pack `notebook_meta` của đúng người hỏi (vai + user_hash qua `readPack`, không khác gì `notebook_search`) và xếp
 * mới nhất trước. Không throw.
 */
export async function buildNotebookDigest(axis: TurnAxis | undefined): Promise<NotebookDigestOk | KetQuaLoiTool> {
  if (!axis) return ketQuaLoi(REFUSAL_TEXT.not_owner_turn);
  const reader = { role: axis.role, modes: axis.modes, userHash: axis.userHash };
  const r = await readPack<NotebookMetaItem>(axis.tenantId, axis.accountId, "notebook_meta", reader);
  if (!r.ok) return ketQuaLoi(REFUSAL_TEXT[r.code]);
  if (isAgentRole(axis.role)) recordPackRead(axis, { kind: "notebook_meta", version: r.pack.version, as_of: r.pack.asOf });
  const { entries, truncated } = newestFirst(r.items);
  return { ok: true, asOf: r.pack.asOf, version: r.pack.version, entries, truncated };
}

function trimSummary(s: string): string {
  return s.length > SUMMARY_MAX_CHARS ? `${s.slice(0, SUMMARY_MAX_CHARS - 1)}…` : s;
}

/** Một dòng/sổ: tên sổ, chủ đề (nếu có), tóm tắt ngắn (nếu có), số nguồn, câu lệnh gợi ý hỏi sâu đúng sổ đó (S99-P45 cùng mẫu "tra sổ <tên>"). */
function digestLine(e: NotebookDigestEntry, i: number): string {
  const nguon = e.sourceCount === 1 ? "1 nguồn" : `${e.sourceCount} nguồn`;
  const chuDe = e.topic ? ` Chủ đề: ${e.topic}.` : "";
  const tomTat = e.summary ? ` ${trimSummary(e.summary)}` : "";
  return `${i + 1}. "${e.title}" — ${nguon}.${chuDe}${tomTat} (hỏi sâu: "tra sổ ${e.title}")`;
}

/** Thuần, không chạm pack - để test lắp dữ liệu giả không cần DB. */
export function formatNotebookDigest(r: NotebookDigestOk): string {
  if (r.entries.length === 0) {
    return "Chưa có sổ ghi chú nào được lưu. Gửi tài liệu hoặc nói \"ghi nhớ giúp anh/chị …\" để bắt đầu một sổ.";
  }
  const dong = r.entries.map(digestLine).join("\n");
  const ghiChu = r.truncated ? `\n(còn sổ cũ hơn, chỉ liệt kê ${DIGEST_MAX_NOTEBOOKS} sổ gần đây nhất)` : "";
  return `Sổ ghi chú gần đây (${asOfWithLocal(r.asOf)}):\n${dong}${ghiChu}`;
}

/**
 * [2026-10-18 02:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A3-3 (Q121-26) — "tổng quan tuần" của SỔ TÀI LIỆU, đọc thuần gói `doc_index` (không gọi site, không model): tài liệu mới 7 ngày theo loại,
 * hợp đồng hết hạn trong 30 ngày, tài liệu chờ xem lại / lưu lỗi. Pure.
 */
export type WeeklyDocDigest = {
  newCount: number;
  byKind: { label: string; count: number }[];
  expiring: { code: string; title: string; end: string }[];
  review: string[];
  failed: string[];
  /** [2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M6 — biên bản họp 7 ngày qua (task.minutes) */
  meetings: { code: string; title: string; date: string }[];
  /** [2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M6 — việc chưa xong (task.item, status trống/open), hạn gần trước; overdue = hạn < hôm nay */
  openTasks: { code: string; title: string; due: string; assignee: string; overdue: boolean }[];
};

export function weeklyDocDigest(items: readonly DocIndexItem[], today: string): WeeklyDocDigest {
  const day = (d: string) => d.slice(0, 10);
  const weekAgo = new Date(Date.parse(`${today}T00:00:00Z`) - 7 * 864e5).toISOString().slice(0, 10);
  const soon = new Date(Date.parse(`${today}T00:00:00Z`) + 30 * 864e5).toISOString().slice(0, 10);
  const label = new Map<string, string>();
  for (const r of items) if (r.row === "shelf") label.set(r.kind, r.title || r.kind);
  const out: WeeklyDocDigest = { newCount: 0, byKind: [], expiring: [], review: [], failed: [], meetings: [], openTasks: [] };
  const kinds = new Map<string, number>();
  for (const r of items) {
    if (r.row !== "doc") continue;
    const changed = day(r.updated_at ?? "") || day(r.doc_date);
    if (changed && changed >= weekAgo && changed <= today) {
      out.newCount++;
      kinds.set(r.kind, (kinds.get(r.kind) ?? 0) + 1);
    }
    const end = r.key?.end_date ? day(r.key.end_date) : "";
    if (end && end >= today && end <= soon) out.expiring.push({ code: r.code, title: r.title, end });
    if (r.state === "review") out.review.push(r.code);
    if (r.state === "failed") out.failed.push(r.code);
    // [2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M6
    const when = day(r.doc_date) || day(r.updated_at ?? "");
    if (r.kind === "task.minutes" && when >= weekAgo && when <= today) out.meetings.push({ code: r.code, title: r.title, date: when });
    const status = (r.key?.status ?? "").toLowerCase();
    if (r.kind === "task.item" && (status === "" || status === "open")) {
      const due = r.key?.due_date ? day(r.key.due_date) : "";
      out.openTasks.push({ code: r.code, title: r.title, due, assignee: r.key?.assignee ?? "", overdue: !!due && due < today });
    }
  }
  out.meetings.sort((a, b) => b.date.localeCompare(a.date));
  out.openTasks.sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
  out.byKind = [...kinds].map(([k, count]) => ({ label: label.get(k) ?? k, count })).sort((a, b) => b.count - a.count);
  out.expiring.sort((a, b) => a.end.localeCompare(b.end));
  return out;
}

export function formatWeeklyDocDigest(d: WeeklyDocDigest): string {
  const lines = [`Sổ tài liệu - 7 ngày qua: ${d.newCount} tài liệu mới hoặc cập nhật${d.byKind.length ? ` (${d.byKind.map((k) => `${k.label} ${k.count}`).join(", ")})` : ""}.`];
  if (d.expiring.length) lines.push(`Sắp hết hạn (30 ngày): ${d.expiring.slice(0, 5).map((e) => `${e.code} ${e.title} - ${e.end.split("-").reverse().join("/")}`).join("; ")}.`);
  if (d.review.length) lines.push(`Chờ xem lại: ${d.review.slice(0, 8).join(", ")}.`);
  if (d.failed.length) lines.push(`Lưu lỗi (gửi lại file giúp): ${d.failed.slice(0, 8).join(", ")}.`);
  // [2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M6
  const dmy = (x: string) => x.split("-").reverse().join("/");
  if (d.meetings.length) lines.push(`Cuộc họp tuần này: ${d.meetings.slice(0, 5).map((m) => `${m.code} ${m.title} (${dmy(m.date)})`).join("; ")}.`);
  if (d.openTasks.length) {
    const over = d.openTasks.filter((x) => x.overdue).length;
    lines.push(
      `Việc chưa xong (${d.openTasks.length}${over ? `, ${over} quá hạn` : ""}): ` +
        d.openTasks.slice(0, 8).map((x) => `${x.code} ${x.title}${x.assignee ? ` - ${x.assignee}` : ""}${x.due ? ` - hạn ${dmy(x.due)}${x.overdue ? " (quá hạn)" : ""}` : ""}`).join("; ") +
        ".",
    );
  }
  if (lines.length === 1 && d.newCount === 0) lines.push("Tuần này chưa có tài liệu mới.");
  return lines.join("\n");
}

const DESC =
  'Liệt kê TÓM LƯỢC các sổ ghi chú gần đây nhất của chính người hỏi (chủ/nhân sự): tên sổ, chủ đề, tóm tắt ngắn, số nguồn, kèm gợi ý câu hỏi sâu từng sổ. Dùng khi người hỏi muốn biết tổng quan ("sổ ghi chú của anh/chị có gì", "liệt kê các sổ"). KHÔNG dùng để tra nội dung chi tiết một câu hỏi cụ thể - việc đó gọi notebook_search.';

export function createNotebookDigestTool(ctx: Pick<ToolContext, "axis">) {
  return tool({
    description: DESC,
    inputSchema: z.object({
      // [2026-10-18 02:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A3-3 (Q121-26)
      period: z.enum(["notebooks", "week"]).optional().describe('"week" = tổng quan 7 ngày của SỔ TÀI LIỆU (mới theo loại, hợp đồng sắp hết hạn, chờ xem lại, cuộc họp, việc chưa xong); bỏ trống = liệt kê các sổ ghi chú'),
    }),
    execute: async ({ period }) => {
      if (period === "week") {
        const ax = ctx.axis;
        if (!ax) return ketQuaLoi(REFUSAL_TEXT.not_owner_turn);
        const p = await readPack<DocIndexItem>(ax.tenantId, ax.accountId, "doc_index", { role: ax.role, modes: ax.modes, userHash: ax.userHash });
        if (!p.ok) return ketQuaLoi(p.code === "pack_missing" ? "Chưa có sổ tài liệu ở máy chủ trả lời (chưa lưu tài liệu nào, hoặc vừa lưu - đợi vài phút)." : REFUSAL_TEXT[p.code]);
        if (isAgentRole(ax.role)) recordPackRead(ax, { kind: "doc_index", version: p.pack.version, as_of: p.pack.asOf });
        return formatWeeklyDocDigest(weeklyDocDigest(p.items, new Date().toISOString().slice(0, 10)));
      }
      const r = await buildNotebookDigest(ctx.axis);
      if (!r.ok) return r;
      return formatNotebookDigest(r);
    },
  });
}
