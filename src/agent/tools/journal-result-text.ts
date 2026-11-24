/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 12:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 ACI (doc 96 F-4) — new file.

/**
 * What the MODEL reads when a site tool returns journal rows (journal-entry@1.2: journal.find / journal.get / twinsheet rows that carry it).
 * Before: `JSON.stringify` of the whole contract shape (contract · access · belongs · version · job · flags · kg … per row), escaped, cut at 12 000 chars —
 * a 20-row page spent most of the budget on keys and quotes. Now: one short markdown line per row, codes first (the model and the person speak in codes),
 * then only the facts that answer questions (layer, kind, date, state, job, notebook / group / contact, a few card values), with the paging hint in words.
 * Data for code paths (quest evidence, citations) never goes through here: they read `data`, not this text. Pure.
 */

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);
const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : "");
const one = (s: string, n: number): string => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

const LAYER: Record<string, string> = { document: "Tài liệu", notebook: "Notebook", twin_sheet: "Sổ", skill: "Kỹ năng", job: "Việc", output: "Sản phẩm" };
const STATE: Record<string, string> = { captured: "đã lưu", review: "cần xem lại", verified: "đã xác nhận", failed: "lỗi", void: "đã huỷ" };
const JOB_STATUS: Record<string, string> = { pending: "chờ", running: "đang làm", reviewing: "chờ duyệt", blocked: "đang vướng", done: "xong", failed: "thất bại" };
/** card keys that are plumbing, not facts a person asks about */
const CARD_SKIP = new Set(["summary", "title", "session", "output_refs", "evidence_refs", "waiting_on", "requested_by", "steps_total", "steps_done", "status", "delivered_at", "notebook_id", "sheet_key"]);

/** dd/mm/yyyy from "2026-10-21" or an ISO time; anything else as is */
function day(v: unknown): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(str(v));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : one(str(v), 20);
}

export function isJournalEntry(v: unknown): boolean {
  const o = obj(v);
  return !!o && typeof o.entry_id === "number" && typeof o.kind === "string" && (typeof o.ref_code === "string" || /^journal-entry@/.test(str(o.contract)));
}

// [2026-10-27 09:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B3 — a journal.find@2.145 item may be the lean scored shape (entry_id + ref + score/why, no kind / ref_code): a page row, never a single entry
const FIND_REF = /^[A-Z]{2}-\d{1,12}(?:@v\d{1,6})?$/;
export function isJournalFindItem(v: unknown): boolean {
  const o = obj(v);
  return isJournalEntry(v) || (!!o && typeof o.entry_id === "number" && FIND_REF.test(str(o.ref)));
}
const META: Record<string, string> = { pending: "chưa đọc xong (chưa tìm theo nội dung được)", failed: "đọc lỗi" };
/** "match:tag:cay bang" ⇒ "tag:cay bang"; at most 3 (doc 20 §3: closed codes, folded value ≤ 40) */
const whyOf = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter(Boolean).slice(0, 3).map((w) => one(w.replace(/^match:/, ""), 48)) : []);

function cardFacts(card: Obj | null, max: number): string[] {
  if (!card) return [];
  const out: string[] = [];
  for (const [k, v] of Object.entries(card)) {
    if (CARD_SKIP.has(k) || out.length >= max) continue;
    const s = typeof v === "boolean" ? (v ? "có" : "không") : str(v);
    if (s !== "") out.push(`${k}: ${one(s, 60)}`);
  }
  return out;
}

/** One row ⇒ 1–3 lines. `full` (journal.get) adds every scalar card value, the file, the version chain and who received it. */
export function journalEntryLines(e: Obj, full = false): string[] {
  const ref = str(e.ref_code) || str(e.ref) || `JE-${str(e.entry_id)}`;
  const layer = LAYER[str(e.layer)] ?? "";
  const card = obj(e.card);
  const job = obj(e.job);
  const belongs = obj(e.belongs);
  const flags = obj(e.flags);
  const head = [
    ref,
    [layer, str(e.kind) || str(e.mime)].filter(Boolean).join(" "),
    e.doc_date ? day(e.doc_date) : "",
    `"${one(str(e.title) || "(không tên)", 120)}"`,
    str(e.layer) === "job" ? JOB_STATUS[str(card?.status)] ?? str(card?.status) : STATE[str(e.state)] ?? str(e.state),
    e.tier ? `tầng ${str(e.tier)}` : "",
  ].filter(Boolean);
  const links = [
    str(job?.job_ref) && str(job?.role) !== "header" ? `thuộc việc ${str(job?.job_ref)}${str(job?.role) ? ` (${str(job?.role)})` : ""}` : "",
    belongs && Number(belongs.notebook_id) > 0 && str(e.layer) !== "notebook" ? `notebook ${str(belongs.notebook_id)}` : "",
    str(obj(belongs?.group)?.name) ? `nhóm "${one(str(obj(belongs?.group)?.name), 40)}"` : "",
    belongs && Number(belongs.contact_id) > 0 ? `liên hệ #${str(belongs.contact_id)}` : "",
    flags && str(flags.sensitive) ? "nhạy cảm (không đưa khách)" : "",
    flags && flags.pinned === true ? "đã ghim" : "",
    // PHASE-0.145 S145-B3 — why it matched + rank (0..100 = ranking, not accuracy) + the meta state when not read yet
    META[str(e.meta_status)] ?? "",
    typeof e.score === "number" && Number.isFinite(e.score) ? `điểm ${Math.round(e.score)}` : "",
    whyOf(e.why).length ? `khớp ${whyOf(e.why).join(", ")}` : "",
    Array.isArray(e.keywords) && e.keywords.length ? `từ khoá: ${(e.keywords as unknown[]).map(str).filter(Boolean).slice(0, 4).map((k) => one(k, 30)).join(", ")}` : "",
    `entry_id ${str(e.entry_id)}`,
  ].filter(Boolean);
  const lines = [`- ${head.join(" · ")}${links.length ? ` · ${links.join(" · ")}` : ""}`];
  const summary = one(str(e.summary), full ? 600 : 160);
  if (summary) lines.push(`  tóm tắt: ${summary}`);
  if (str(e.layer) === "job" && card) {
    const steps = Number(card.steps_total) > 0 ? `${str(card.steps_done) || "0"}/${str(card.steps_total)} bước` : "";
    const outs = Array.isArray(card.output_refs) ? (card.output_refs as unknown[]).map(str).filter(Boolean).slice(0, 8) : [];
    const wait = obj(card.waiting_on);
    const bits = [steps, outs.length ? `sản phẩm ${outs.join(", ")}` : "", wait ? `đang chờ chủ trả lời: "${one(str(wait.question), 120)}"` : ""].filter(Boolean);
    if (bits.length) lines.push(`  việc: ${bits.join(" · ")}`);
  }
  const facts = cardFacts(card, full ? 24 : 5);
  if (facts.length) lines.push(`  thẻ: ${facts.join("; ")}`);
  if (full) {
    const orig = obj(e.original);
    const ver = obj(e.version);
    const access = obj(e.access);
    const extra = [
      orig && (str(orig.mime) || str(orig.file_type)) ? `file ${str(orig.mime) || str(orig.file_type)}${Number(orig.size) > 0 ? `, ${Math.round(Number(orig.size) / 1024)} KB` : ""}` : "",
      ver && Number(ver.n) > 1 ? `bản ${str(ver.n)}${str(ver.root_ref) ? ` của ${str(ver.root_ref)}` : ""}` : "",
      access && str(access.customer) && str(access.customer) !== "off" ? `khách: ${str(access.customer) === "view" ? "xem được" : "tải được"}` : "",
      access && Array.isArray(access.delivered_to) && access.delivered_to.length ? `đã gửi cho ${access.delivered_to.length} người` : "",
    ].filter(Boolean);
    if (extra.length) lines.push(`  khác: ${extra.join(" · ")}`);
  }
  return lines;
}

/**
 * Text for a site result made of journal rows; null when `data` is not that shape (caller keeps its JSON path).
 * `{items[], total}` (find) ⇒ a page; a single entry (get) ⇒ the full view.
 */
export function journalResultText(data: Obj): string | null {
  if (isJournalEntry(data)) return ["Một dòng trong sổ:", ...journalEntryLines(data, true)].join("\n");
  // (a page) — a 20-row page: 20 072 chars of JSON (cut at 12 000, so the model never saw the last rows) ⇒ ~6 200 chars of lines
  const items = Array.isArray(data.items) ? (data.items as unknown[]) : null;
  if (!items) return null;
  // an empty page carries no shape: any site list tool can return it, so the caller keeps its own JSON (the journal tool docs say what to try next)
  if (items.length === 0 || !items.every(isJournalFindItem)) return null;
  return [`${journalPageHead(data, items.length)} Gọi journal_get(ref) để đọc đủ một dòng.`, ...items.flatMap((e) => journalEntryLines(e as Obj))].join("\n");
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * [2026-10-27 09:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B3 (C-8) — the page head: `N/total_visible` (the site's access-filtered count), `total_exact=false` ⇒ "ít nhất N",
 * `has_more` + `next_offset` exactly as the site sent them. The cell never assumes offset 0: a site that returns no offset gets a relative hint. Pure.
 */
export function journalPageHead(data: Obj, shown: number): string {
  const tv = num(data.total_visible) ?? num(data.total) ?? shown;
  const exact = data.total_exact !== false;
  const total = exact ? `${tv}` : `ít nhất ${tv}`;
  const next = num(data.next_offset);
  const offset = num(data.offset);
  let more = "";
  if (data.has_more === true) {
    if (next === null) more = ` Còn dòng nữa: gọi lại với offset = offset vừa dùng + ${shown}.`;
    else if (!exact) more = ` Còn nữa, chưa đếm hết: gọi lại với offset=${next} hoặc thu hẹp bộ lọc (nói với người dùng "ít nhất ${tv}").`;
    else more = ` Còn ${Math.max(0, tv - next)} dòng nữa: gọi lại với offset=${next}.`;
  } else if (data.has_more === false) {
    more = " Hết danh sách.";
  } else if (offset !== null) {
    if (tv > offset + shown) more = ` Còn ${tv - offset - shown} dòng nữa: gọi lại với offset=${offset + shown}.`;
  } else if (tv > shown) {
    more = ` Còn dòng nữa (website không báo vị trí trang): gọi lại với offset = offset vừa dùng + ${shown}.`;
  }
  return `${shown}/${total} dòng.${more}`;
}
