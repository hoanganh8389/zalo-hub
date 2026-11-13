// @axis twin-agent-axis@1 tool group_compile
/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-19 11:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W4 (B14/B15/B16) — chạy "tổng hợp nhóm thành tài liệu" và "ghi việc vào sổ" (bậc đã kiểm ở runGroupSecretary).
//   R-FILE-VERSION (tối thượng) FV-12: họ phiên bản theo NHÓM (thread `<acc>:grp:<gid>`) ⇒ chủ và người được giao cùng sửa MỘT tài liệu, nhóm khác không với tới;
//   FV-13: mỗi bản ghi nguyên liệu (workpack: dấu vân tay, khoảng tin đã đọc, ai yêu cầu + bậc); "cập nhật" chỉ đọc tin SAU mốc của bản trước rồi gộp;
//   FV-3/6: ghi chép của bản do MÃ đếm (dòng thêm, dòng giữ), không lời model.
// Q124-5: chủ yêu cầu ⇒ file về chat riêng của chủ; người được giao ⇒ file trong nhóm (tài liệu thuộc phạm vi nhóm, chủ cùng thấy).
import { ThreadType } from "zca-js";
import type { HubMcpResult } from "../../brain-core/mcp/hub-mcp-client.js";
import { botTimeZone } from "../../config/runtime-tuning-settings.js";
import { renderDocx } from "../../documents/render-docx.js";
import { renderXlsx } from "../../documents/render-xlsx.js";
import { versionedName } from "../../file-versions/version-name.js";
import { shaOf, versionStoreFor } from "../../file-versions/version-record.js";
import { versionNote } from "../../file-versions/version-text.js";
import type { VersionEntry } from "../../file-versions/version-store.js";
import { deliverFile } from "../tools/deliver-generated-file.js";
import { failText, interpretMcpResult, toolErrorText } from "../tools/mcp-result.js";
import type { ToolContext } from "../tools/tool-catalog-types.js";
import { ketQuaLoi, type KetQuaLoiTool } from "../tools/tool-failure-result.js";
import {
  COMPILE_MAX_PAGES,
  COMPILE_PAGE,
  MAX_COLUMNS,
  dedupeFacts,
  fmtMoney,
  loadWorkpack,
  mapPrompt,
  mergeWorkpacks,
  parseFacts,
  renderBlocks,
  renderSheets,
  saveWorkpack,
  totals,
  workpackHash,
  type Fact,
  type TranscriptItem,
  type Workpack,
} from "./group-compile.js";

type Outcome = ReturnType<typeof interpretMcpResult>;
export type Site = (name: string, args: Record<string, unknown>, readOnly: boolean) => Promise<{ r: HubMcpResult; o: Outcome }>;
export type Target = { groupRef: string; gid: string; name: string };
type Ctx = Pick<ToolContext, "account" | "message" | "port" | "ghiNhanDaGui" | "axis">;

export type CompileInput = {
  task?: string;
  format?: "xlsx" | "docx";
  columns?: string[];
  title?: string;
  from?: string;
  to?: string;
  period?: "recent" | "today" | "yesterday" | "week" | "month";
  update?: boolean;
};

export type CompileDeps = {
  generate?: (prompt: string, ctx: { accountId: string; threadId: string }) => Promise<string>;
  deliver?: (ctx: Parameters<typeof deliverFile>[0], fileName: string, data: Buffer, caption: string | undefined) => Promise<string>;
  now?: () => Date;
};

const fail = (o: Outcome, ro: boolean): KetQuaLoiTool | null => (o.kind === "fail" ? failText(o, ro) : o.kind === "tool_error" ? toolErrorText(o) : null);

const DEFAULT_COLUMNS = { xlsx: ["Ngày", "Nội dung", "Người", "Số tiền"], docx: ["Ngày", "Nội dung", "Người phụ trách", "Hạn"] } as const;

export function cleanColumns(raw: unknown, format: "xlsx" | "docx"): string[] {
  const list = (Array.isArray(raw) ? raw : []).map((c) => String(c ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 40)).filter(Boolean);
  const uniq = [...new Set(list)].slice(0, MAX_COLUMNS);
  return uniq.length ? uniq : [...DEFAULT_COLUMNS[format]];
}

/** tên tài liệu an toàn làm tên file (không ký tự cấm của Windows / Zalo) */
export function safeTitle(raw: string): string {
  return raw.replace(/[\\/:*?"<>|\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Tổng hợp nhóm";
}

export async function runCompile(
  ctx: Ctx,
  input: CompileInput,
  target: Target,
  tier: 1 | 2,
  site: Site,
  groupArgs: Record<string, unknown>,
  range: { from?: string; to?: string },
  deps: CompileDeps = {},
): Promise<string | KetQuaLoiTool> {
  const task = String(input.task ?? "").trim().slice(0, 500);
  if (task.length < 4) return ketQuaLoi("Chưa rõ cần tổng hợp gì (vd \"bảng công nợ khách ABC tháng 10\", \"biên bản các quyết định tuần này\"). Hỏi lại người dùng một câu.");
  const format = input.format === "docx" ? "docx" : "xlsx";
  const now = deps.now?.() ?? new Date();
  const tz = botTimeZone();
  const account = ctx.account;
  const store = versionStoreFor(account.id);
  const thread = `${account.id}:grp:${target.gid}`;
  const root = safeTitle(input.title || task);
  const fam = store.findRoot(thread, root, format, now.getTime(), 60 * 24 * 3600_000);
  const last = fam ? fam.versions[fam.versions.length - 1]! : null;
  const prevWp = input.update && fam ? loadWorkpack(account.id, fam.family) : null;
  const columns = prevWp ? prevWp.columns : cleanColumns(input.columns, format);

  // 1. map theo trang
  const gen = deps.generate ?? (await import("../../conversation/thread-summarizer.js")).defaultSummaryGenerator;
  let cursor = prevWp?.coverage.msg_to ?? "";
  let facts: Fact[] = [];
  let dropped = 0;
  let pages = 0;
  let hasMore = false;
  let first = "";
  let lastRef = "";
  let groupName = target.name;
  const items: TranscriptItem[] = [];
  for (; pages < COMPILE_MAX_PAGES; pages++) {
    const args: Record<string, unknown> = { ...groupArgs, limit: COMPILE_PAGE, ...(cursor ? { after_msg_ref: cursor } : range) };
    const { o } = await site("group.messages", args, true);
    const bad = fail(o, true);
    if (bad) return bad;
    if (o.kind !== "ok") break;
    if (typeof o.data.name === "string" && o.data.name) groupName = o.data.name;
    const page = (Array.isArray(o.data.items) ? o.data.items : []) as TranscriptItem[];
    if (!page.length) break;
    first ||= page[0]!.msg_ref;
    lastRef = page[page.length - 1]!.msg_ref;
    items.push(...page);
    const raw = await gen(mapPrompt(task, columns, groupName, page), { accountId: account.id, threadId: target.gid });
    const parsed = parseFacts(raw, columns, new Set(page.map((i) => i.msg_ref)));
    facts.push(...parsed.facts);
    dropped += parsed.dropped;
    hasMore = o.data.has_more === true;
    cursor = typeof o.data.cursor === "string" ? o.data.cursor : "";
    if (!hasMore || !cursor || o.data.order === "latest") break;
  }
  if (prevWp && !items.length) return `Nhóm ${groupName} chưa có tin mới sau bản v${last?.v} (tin ${prevWp.coverage.msg_to}) — không cần cập nhật. Nói ngắn gọn với người dùng.`;
  if (!items.length) return `Nhóm ${groupName} không có tin nào trong kỳ đã chọn — chưa làm tài liệu. Nói thật và gợi ý chọn kỳ khác.`;

  // 2. reduce bằng mã
  facts = dedupeFacts(facts, columns);
  const byRef = new Map(items.map((i) => [i.msg_ref, i]));
  const sources: Workpack["sources"] = {};
  for (const f of facts) for (const r of f.src) { const i = byRef.get(r); if (i) sources[r] = { at: i.at, who: i.sender.label, text: (i.text || (i.file_name ? `[tệp ${i.file_name}]` : `[${i.type}]`)).slice(0, 200) }; }
  const notes = [
    `Yêu cầu bởi ${ctx.message.senderName || "người dùng"} (${tier === 1 ? "chủ" : "người được giao"}).`,
    ...(dropped ? [`Bỏ ${dropped} dòng model trích nhưng không trỏ đúng tin của nhóm.`] : []),
    ...(hasMore ? [`Chưa đọc hết: dừng ở tin ${lastRef} sau ${pages + 1} trang.`] : []),
  ];
  const fresh: Workpack = { columns, facts, coverage: { msg_from: first, msg_to: lastRef, pages: pages + 1, has_more: hasMore }, sources, notes };
  const wp = mergeWorkpacks(prevWp, fresh);
  const title = root;

  // 3. dựng file
  const data = format === "xlsx" ? await renderXlsx(renderSheets(title, groupName, wp)) : await renderDocx(renderBlocks(title, task, groupName, wp), { title });

  // 4. phiên bản (ghi TRƯỚC khi giao — deliverFile thấy cùng byte thì bỏ qua)
  const v = last ? last.v + 1 : 1;
  const fileName = versionedName(`${root}.${format}`, v, now, tz);
  const hash = workpackHash(wp);
  const added = prevWp ? [`+${Math.max(0, wp.facts.length - prevWp.facts.length)} dòng từ tin mới ${fresh.coverage.msg_from} → ${fresh.coverage.msg_to}`] : [];
  const entryIn = {
    file_name: fileName,
    sha: shaOf(data),
    at: now.toISOString(),
    origin: "cell_flow" as const,
    request: task,
    changed: [],
    added,
    removed: [],
    kept: prevWp ? `giữ ${prevWp.facts.length} dòng của v${last!.v}` : last ? `làm lại từ đầu (v${last.v} không có nguyên liệu lưu)` : "bản đầu",
    notes: notes.slice(0, 10),
    workpack: { hash, coverage: wp.coverage, requested_by: { label: ctx.message.senderName || "", tier }, facts: wp.facts.length },
  };
  let entry: VersionEntry | null = null;
  let family = fam?.family ?? "";
  if (fam && last) entry = store.append(fam.family, { ...entryIn, parent_v: last.v });
  else {
    const rec = store.start({ root, ext: format, thread, first: { ...entryIn, parent_v: null }, group: { gid: target.gid, ref: target.groupRef, name: groupName } });
    entry = rec?.versions[0] ?? null;
    family = rec?.family ?? "";
  }
  if (family) saveWorkpack(account.id, family, wp);

  // 5. giao (Q124-5)
  const toOwnerDm = tier === 1 && ctx.message.isGroup && !!account.ownerUserId;
  const dctx = toOwnerDm ? { ...ctx, message: { ...ctx.message, threadId: account.ownerUserId, threadType: ThreadType.User, isGroup: false } } : ctx;
  const { sums } = totals(wp.facts, wp.columns);
  const sumText = Object.entries(sums).filter(([, s]) => s !== 0n).map(([c, s]) => `${c} ${fmtMoney(s)}`).join(" · ");
  const caption = `${title} — v${v} · ${wp.facts.length} dòng${sumText ? ` · tổng ${sumText}` : ""} (nhóm ${groupName})`;
  const send = deps.deliver ?? deliverFile;
  await send(dctx as Parameters<typeof deliverFile>[0], fileName, data, caption);

  // 6. lượt trong nhóm: bộ ghi tệp của lượt chủ / nhân sự không chạy ⇒ tự ghi dòng sổ của bản (FV-7)
  if (ctx.message.isGroup && entry && family) {
    await site("group.product.record", { ...groupArgs, family, v: entry.v, parent_v: entry.parent_v ?? 0, file_name: fileName, mime: format === "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document", note: versionNote(entry, tz), workpack_hash: hash, coverage: wp.coverage, requested_by: ctx.message.senderName || "" }, false).catch(() => null);
  }
  return [
    `Đã làm và GỬI ${toOwnerDm ? "vào chat RIÊNG của chủ" : "vào cuộc trò chuyện này"}: ${fileName} (bản v${v}${last ? `, sửa từ v${last.v}` : ""}).`,
    `${wp.facts.length} dòng dữ liệu${sumText ? `; tổng do MÃ cộng: ${sumText}` : ""}; đọc tin ${wp.coverage.msg_from} → ${wp.coverage.msg_to}${wp.coverage.has_more ? " (CHƯA hết kỳ — nói rõ với người dùng)" : ""}.`,
    toOwnerDm ? "Trả lời trong nhóm MỘT câu ngắn: đã gửi file vào chat riêng của chủ (không đọc số liệu ra nhóm)." : "Trả lời ngắn gọn; KHÔNG gửi lại file, không tự đọc lại toàn bộ số liệu.",
    "Sửa tiếp: người dùng nói \"cập nhật với tin mới\" ⇒ gọi lại với update=true (giữ tiêu đề) — bản sau đứng trên bản trước, không làm mất chỗ đã có.",
  ].join("\n");
}

/** Ghi một việc vào sổ sau khi người có quyền xác nhận rõ (Q124-7) */
export async function runTrack(site: Site, groupArgs: Record<string, unknown>, input: { msg_ref?: string; what?: string; who?: string; due?: string }): Promise<string | KetQuaLoiTool> {
  if (!input.msg_ref || !input.what) return ketQuaLoi("Thiếu việc hoặc mã tin gốc (msg_ref) của việc — lấy từ sổ ghi chép / tóm tắt nhóm.");
  const { o } = await site("group.track", { ...groupArgs, msg_ref: input.msg_ref, what: input.what, who: input.who ?? "", due: input.due ?? "" }, false);
  const bad = fail(o, false);
  if (bad) return bad;
  if (o.kind !== "ok") return ketQuaLoi("Website chưa xác nhận - chưa ghi gì.");
  // [2026-10-23 09:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — chủ 21:3x: "Ghi việc nhóm vào sổ … cần thông báo đã lưu rõ ràng" ⇒ a FIXED receipt sentence with the real code
  const code = String(o.data.ref_code ?? "");
  const who = input.who ? ` · giao ${input.who}` : "";
  const due = input.due ? ` · hạn ${input.due}` : "";
  return `Đã ghi vào sổ việc: "${input.what}" · mã ${code}. Trả lời đúng một câu: "✅ Đã ghi vào sổ Việc cần làm của chủ: “${input.what}”${who}${due}${code ? ` (mã ${code})` : ""}." KHÔNG bịa mã khác.`;
}
