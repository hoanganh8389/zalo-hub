/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 Johnny Chu - Chu Hoàng Anh] PHASE-0.134 D134-14 (S134-T8) — the readable Markdown of a file the assistant BUILT, made from the very
// content it was built from (blocks / sheets / slides / table / text): the Kho tri thức copy needs no model and no OCR of the exported file.
// Pure; no imports beyond types. The site stores it as the row's readable part (vault.materialize, body_md = the source's own words).
import type { DocumentBlock, PresentationSlide, Sheet } from "./document-content-schema.js";

/** Hard cap of one readable copy sent to the site (the site accepts 400 000; a chat-made file is far smaller). */
export const READABLE_MAX_CHARS = 60_000;

const oneLine = (s: unknown): string => String(s ?? "").replace(/\r?\n+/g, " ").trim();
const cell = (c: unknown): string => oneLine(typeof c === "object" && c !== null ? (c as { value?: unknown }).value ?? JSON.stringify(c) : c).replace(/\|/g, "\\|");

/** One Markdown table (headers + rows), ragged rows padded. Pure. */
export function tableMarkdown(headers: readonly unknown[], rows: readonly (readonly unknown[])[]): string {
  const h = headers.map(cell);
  if (!h.length) return "";
  const lines = [`| ${h.join(" | ")} |`, `| ${h.map(() => "---").join(" | ")} |`];
  for (const r of rows) lines.push(`| ${h.map((_, i) => cell(r[i] ?? "")).join(" | ")} |`);
  return lines.join("\n");
}

/** .docx / .pdf content (title + blocks) ⇒ Markdown. Pure. */
export function blocksMarkdown(title: string | undefined, blocks: readonly DocumentBlock[]): string {
  const out: string[] = [];
  if (title?.trim()) out.push(`# ${oneLine(title)}`);
  for (const b of blocks) {
    if (b.type === "heading") out.push(`${"#".repeat(Math.min(3, Math.max(1, Number(b.level) || 2)) + (title?.trim() ? 1 : 0))} ${oneLine(b.text)}`);
    else if (b.type === "paragraph") out.push(String(b.text).trim());
    else if (b.type === "bullets") out.push(b.items.map((i) => `- ${oneLine(i)}`).join("\n"));
    else if (b.type === "table") out.push(tableMarkdown(b.headers, b.rows));
    else if (b.type === "two_columns") out.push(tableMarkdown(["", ""], Array.from({ length: Math.max(b.left.length, b.right.length) }, (_, i) => [b.left[i] ?? "", b.right[i] ?? ""])));
  }
  return clip(out.filter(Boolean).join("\n\n"));
}

/** .xlsx content ⇒ one section per sheet (title · subtitle · table · note). Pure. */
export function sheetsMarkdown(sheets: readonly Sheet[]): string {
  const out: string[] = [];
  for (const s of sheets) {
    out.push(`## ${oneLine(s.title || s.name)}`);
    if (s.subtitle) out.push(`_${oneLine(s.subtitle)}_`);
    out.push(tableMarkdown(s.headers, s.rows as unknown as unknown[][]));
    if (s.note) out.push(`> ${oneLine(s.note)}`);
  }
  return clip(out.filter(Boolean).join("\n\n"));
}

/** .pptx content ⇒ one section per slide. Pure. */
export function slidesMarkdown(slides: readonly PresentationSlide[]): string {
  const out: string[] = [];
  slides.forEach((s, i) => {
    if (s.type === "title") {
      out.push(`# ${oneLine(s.title)}`);
      if (s.subtitle) out.push(oneLine(s.subtitle));
    } else if (s.type === "bullets") {
      out.push(`## ${i + 1}. ${oneLine(s.heading)}`, s.items.map((x) => `- ${oneLine(x)}`).join("\n"));
    } else if (s.type === "table") {
      out.push(`## ${i + 1}. ${oneLine(s.heading)}`, tableMarkdown(s.headers, s.rows));
    } else if (s.type === "two_content") {
      out.push(`## ${i + 1}. ${oneLine(s.heading)}`);
      out.push([s.leftTitle ? `**${oneLine(s.leftTitle)}**` : "", ...s.left.map((x) => `- ${oneLine(x)}`)].filter(Boolean).join("\n"));
      out.push([s.rightTitle ? `**${oneLine(s.rightTitle)}**` : "", ...s.right.map((x) => `- ${oneLine(x)}`)].filter(Boolean).join("\n"));
    }
  });
  return clip(out.filter(Boolean).join("\n\n"));
}

/** Plain text / Markdown as written (CRLF ⇒ LF, trimmed, capped). Pure. */
export function textMarkdown(text: string): string {
  return clip(String(text ?? "").replace(/\r\n?/g, "\n").trim());
}

function clip(s: string): string {
  return s.length > READABLE_MAX_CHARS ? s.slice(0, READABLE_MAX_CHARS) : s;
}
