// @axis twin-agent-axis@1 surface twinchat
// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "../../config/env.js";

/**
 * [2026-10-13 01:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 v2 S105-M1 (cell-chat@1 §7) — the files a Cell Chat turn made (image, music, voice,
 * video, Word/Excel/PowerPoint/…): kept 7 days under `<DATA_DIR>/cell-chat-media/<tenant>/<media_id>.{bin,json}` and handed to the browser by LINK
 * (site → Hub → cell, owner checked at every hop) instead of base64 inside the SSE. No table, no migration: the JSON sidecar is the record.
 * Operational data of the cell (R-MEMORY-5-95 group f): bounded in time (7 days), per file (50 MB) and per tenant (500 MB, oldest first).
 */
export const MEDIA_FILE_MAX_BYTES = 50 * 1024 * 1024;
export const MEDIA_TTL_MS = 7 * 24 * 3600 * 1000;
export const MEDIA_TENANT_MAX_BYTES = 500 * 1024 * 1024;
export const MEDIA_ID_RE = /^cm_[a-f0-9]{24}$/;

export type CellChatMediaMeta = {
  mediaId: string;
  name: string;
  mime: string;
  bytes: number;
  accountId: string;
  /** user_hash of the person the file was made for (never sent out) */
  ownerHash: string;
  createdAt: number;
  expiresAt: number;
};

export type MediaLookup = { status: "ok"; meta: CellChatMediaMeta; file: string } | { status: "expired" | "missing" };

const rootOf = (root?: string) => root ?? path.join(dataDir, "cell-chat-media");
const dirOf = (tenantId: number, root?: string) => path.join(rootOf(root), String(Math.max(0, Math.trunc(tenantId))));

/** A file name that is safe to show and to put in a Content-Disposition (pure): no path, no control chars, ≤ 160 */
export function safeMediaName(name: string): string {
  const base = path.basename(String(name ?? "").replace(/\\/g, "/")).replace(/[\u0000-\u001f\u007f|[\]]/g, "").trim();
  return (base || "tep").slice(0, 160);
}

export function newMediaId(): string {
  return `cm_${randomBytes(12).toString("hex")}`;
}

export type SaveMediaInput = { tenantId: number; accountId: string; ownerHash: string; name: string; mime: string; sourcePath: string };

/** Copy the tool's temp file into the store (the temp file is deleted the moment the tool returns). Throws only on a real IO failure. */
export async function saveCellChatMedia(i: SaveMediaInput, opts: { root?: string; now?: number } = {}): Promise<{ mediaId: string; expiresAt: number; bytes: number }> {
  const now = opts.now ?? Date.now();
  const dir = dirOf(i.tenantId, opts.root);
  await fs.promises.mkdir(dir, { recursive: true });
  const bytes = (await fs.promises.stat(i.sourcePath)).size;
  if (bytes > MEDIA_FILE_MAX_BYTES) throw new Error("media_too_large");
  const mediaId = newMediaId();
  await fs.promises.copyFile(i.sourcePath, path.join(dir, `${mediaId}.bin`));
  const meta: CellChatMediaMeta = { mediaId, name: safeMediaName(i.name), mime: i.mime.slice(0, 100), bytes, accountId: i.accountId, ownerHash: i.ownerHash, createdAt: now, expiresAt: now + MEDIA_TTL_MS };
  await fs.promises.writeFile(path.join(dir, `${mediaId}.json`), JSON.stringify(meta), { mode: 0o600 });
  void sweepCellChatMedia(i.tenantId, { root: opts.root, now }).catch(() => undefined);
  return { mediaId, expiresAt: meta.expiresAt, bytes };
}

function readMeta(file: string): CellChatMediaMeta | null {
  try {
    const m = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<CellChatMediaMeta>;
    if (!m || typeof m.mediaId !== "string" || !MEDIA_ID_RE.test(m.mediaId) || typeof m.accountId !== "string" || typeof m.expiresAt !== "number") return null;
    return { mediaId: m.mediaId, name: String(m.name ?? "tep"), mime: String(m.mime ?? "application/octet-stream"), bytes: Number(m.bytes) || 0, accountId: m.accountId, ownerHash: String(m.ownerHash ?? ""), createdAt: Number(m.createdAt) || 0, expiresAt: m.expiresAt };
  } catch {
    return null;
  }
}

/** Look a file up (sync, cheap). An expired file is removed on the spot. */
export function getCellChatMedia(tenantId: number, mediaId: string, opts: { root?: string; now?: number } = {}): MediaLookup {
  if (!MEDIA_ID_RE.test(mediaId)) return { status: "missing" };
  const dir = dirOf(tenantId, opts.root);
  const meta = readMeta(path.join(dir, `${mediaId}.json`));
  const file = path.join(dir, `${mediaId}.bin`);
  if (!meta || !fs.existsSync(file)) return { status: "missing" };
  if ((opts.now ?? Date.now()) >= meta.expiresAt) {
    for (const f of [file, path.join(dir, `${mediaId}.json`)]) fs.rmSync(f, { force: true });
    return { status: "expired" };
  }
  return { status: "ok", meta, file };
}

/** Delete expired files, then the oldest ones while the tenant is over its cap. Best effort. */
export async function sweepCellChatMedia(tenantId: number, opts: { root?: string; now?: number } = {}): Promise<{ removed: number; bytes: number }> {
  const dir = dirOf(tenantId, opts.root);
  const now = opts.now ?? Date.now();
  let names: string[];
  try {
    names = (await fs.promises.readdir(dir)).filter((n) => n.endsWith(".json"));
  } catch {
    return { removed: 0, bytes: 0 };
  }
  const live: CellChatMediaMeta[] = [];
  let removed = 0;
  for (const n of names) {
    const meta = readMeta(path.join(dir, n));
    const id = n.slice(0, -5);
    if (!meta || now >= meta.expiresAt) {
      await Promise.all([fs.promises.rm(path.join(dir, `${id}.bin`), { force: true }), fs.promises.rm(path.join(dir, n), { force: true })]);
      removed++;
    } else live.push(meta);
  }
  let total = live.reduce((s, m) => s + m.bytes, 0);
  for (const m of live.sort((a, b) => a.createdAt - b.createdAt)) {
    if (total <= MEDIA_TENANT_MAX_BYTES) break;
    await Promise.all([fs.promises.rm(path.join(dir, `${m.mediaId}.bin`), { force: true }), fs.promises.rm(path.join(dir, `${m.mediaId}.json`), { force: true })]);
    total -= m.bytes;
    removed++;
  }
  return { removed, bytes: total };
}

/**
 * `Range: bytes=a-b` (pure). null = no/unsupported header (serve the whole file); "invalid" = unsatisfiable (416).
 * One range only; `bytes=-N` is the last N bytes; an end past the file is clamped.
 */
export function parseByteRange(header: string | null | undefined, size: number): { start: number; end: number } | "invalid" | null {
  const h = (header ?? "").trim();
  if (!h) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(h);
  if (!m || (m[1] === "" && m[2] === "")) return null;
  if (size <= 0) return "invalid";
  let start: number;
  let end: number;
  if (m[1] === "") {
    const n = Number(m[2]);
    if (!Number.isFinite(n) || n <= 0) return "invalid";
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return "invalid";
  return { start, end };
}

/** Inline in the browser only for types that cannot run script; everything else is a download (pure) */
export function dispositionOf(mime: string, name: string): string {
  const inline = /^(image\/(png|jpeg|gif|webp)|audio\/|video\/|application\/pdf)/i.test(mime);
  return `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(safeMediaName(name))}`;
}

/** The history marker of a file (one line per file) and its parser (pure) - cell-chat@1 §7 */
export function fileMarker(f: { mediaId: string; name: string; mime: string; bytes: number }): string {
  return `[[cell-file:${f.mediaId}|${safeMediaName(f.name)}|${f.mime.replace(/[|\]\n]/g, "").slice(0, 100)}|${Math.max(0, Math.trunc(f.bytes))}]]`;
}
const MARKER_RE = /^\[\[cell-file:(cm_[a-f0-9]{24})\|([^|\]]{1,160})\|([^|\]]{1,100})\|(\d{1,12})\]\]$/;
export function splitFileMarkers(content: string): { text: string; files: { mediaId: string; name: string; mime: string; bytes: number }[] } {
  const files: { mediaId: string; name: string; mime: string; bytes: number }[] = [];
  const keep: string[] = [];
  for (const line of content.split("\n")) {
    const m = MARKER_RE.exec(line.trim());
    if (m) files.push({ mediaId: m[1]!, name: m[2]!, mime: m[3]!, bytes: Number(m[4]) });
    else keep.push(line);
  }
  return { text: keep.join("\n").trim(), files };
}
