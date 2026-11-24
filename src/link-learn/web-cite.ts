/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-11-22 08:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-L4 (doc 20 §3.4 d) — new file: the source line of an answer that used a web page of the Kho.
// The model never writes a URL: when a turn READ a web page note (vault.get on lib:/link/… or LK-n), code keeps {title, url, read date, LK code} from what the site
// answered, and at the end of the turn code appends "Nguồn: <tiêu đề> — <url> (đọc ngày dd/mm/yyyy, mã LK-n)" (≤ 3 lines, one per page, a URL already in the answer is
// not repeated). Found-but-not-read pages are not cited (journal.find alone proves nothing was read).

export type WebSource = { url: string; title: string; at: string; ref: string };
export const WEB_CITE_MAX = 3;

const httpUrl = (v: unknown): string => {
  const s = typeof v === "string" ? v.trim() : "";
  return /^https?:\/\/[^\s<>"]{3,2000}$/i.test(s) ? s : "";
};

/** what a site tool answered ⇒ the web page it read, or null. Pure. */
export function webSourceOf(tool: string, raw: Record<string, unknown>): WebSource | null {
  if (tool !== "vault.get" && tool !== "vault_get") return null;
  // [2026-11-22 09:19 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-L4 (live 21:15: LK-343 read, no "Nguồn:") — accept the note wrapped in `note`, and a `web` block
  // without `source` (only site code writes `web`: the write door strips a caller's), so a page note is cited whatever envelope the read came in
  const data = raw.note && typeof raw.note === "object" && !raw.frontmatter ? (raw.note as Record<string, unknown>) : raw;
  const fm = data.frontmatter && typeof data.frontmatter === "object" ? (data.frontmatter as Record<string, unknown>) : {};
  const web = fm.web && typeof fm.web === "object" ? (fm.web as Record<string, unknown>) : null;
  if (!web || !["", "web"].includes(String(fm.source ?? "")) || String(web.kind ?? "") === "site") return null; // the website index is not a page
  const url = httpUrl(web.url);
  if (!url) return null;
  const ref = String(data.ref || raw.ref || data.source_ref || fm.source_ref || "").split("@")[0]!.toUpperCase();
  return {
    url,
    title: String(web.title || data.title || fm.title || url).replace(/\s+/g, " ").trim().slice(0, 120),
    at: /^\d{4}-\d{2}-\d{2}T/.test(String(web.fetched_at ?? "")) ? String(web.fetched_at) : "",
    ref: /^[A-Z]{2}-\d{1,12}$/.test(ref) ? ref : "",
  };
}

/** keep one source per URL, in the order read, ≤ WEB_CITE_MAX. Mutates and returns the list. */
export function addWebSource(list: WebSource[], s: WebSource | null): WebSource[] {
  if (s && !list.some((x) => x.url === s.url) && list.length < WEB_CITE_MAX) list.push(s);
  return list;
}

/** "2026-11-22T06:55:00Z" ⇒ "22/11/2026" in the bot's time zone. Pure. */
function dayOf(iso: string, timeZone: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = new Intl.DateTimeFormat("en-GB", { timeZone, day: "2-digit", month: "2-digit", year: "numeric" }).formatToParts(d);
  const v = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${v("day")}/${v("month")}/${v("year")}`;
}

/** the source lines appended by code ("" when the turn read no web page, or the answer already names every URL). Pure. */
export function webSourceLines(list: readonly WebSource[], answer: string, timeZone = "Asia/Ho_Chi_Minh"): string {
  const lines = list
    .filter((s) => !answer.includes(s.url))
    .map((s) => {
      const day = s.at ? dayOf(s.at, timeZone) : "";
      const tail = [day ? `đọc ngày ${day}` : "", s.ref ? `mã ${s.ref}` : ""].filter(Boolean).join(", ");
      return `Nguồn: ${s.title} — ${s.url}${tail ? ` (${tail})` : ""}`;
    });
  return lines.join("\n");
}

/** [2026-11-22 09:19 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-L4 — the answer with its source lines appended (every finish path of a turn uses this one). Pure. */
export function withWebSources(answer: string, list: readonly WebSource[] | undefined, timeZone?: string): { text: string; added: number } {
  const lines = list?.length ? webSourceLines(list, answer, timeZone) : "";
  return lines ? { text: `${answer}\n\n${lines}`, added: lines.split("\n").length } : { text: answer, added: 0 };
}

/** why a vault.get read of a /link/ note gave no source — key names only (no content), for the log. Pure. */
export function webMissReason(raw: Record<string, unknown>): Record<string, unknown> | null {
  const path = String(raw.path ?? raw.id ?? "");
  if (!/\/link\//.test(path)) return null;
  const fm = raw.frontmatter && typeof raw.frontmatter === "object" ? (raw.frontmatter as Record<string, unknown>) : null;
  return { keys: Object.keys(raw).slice(0, 20), fmKeys: fm ? Object.keys(fm).slice(0, 20) : null, source: fm ? String(fm.source ?? "") : null };
}
