// @axis twin-agent-axis@1 seam citations
/**
 * PHASE-0.89 (twin-stream@1 event `cite`, doc 43 §3.2) - the sources an agent turn really READ, taken from tool results the
 * moment a step finishes. Notebook passages carry their canonical URI (`bizcity://notebook/<id>/passage/<pid>`, PHASE-0.88 L2-5)
 * and web results carry their URL; nothing is invented and nothing is read from the model's own text, so a chip can never point at a
 * source the tool did not return. Titles come from untrusted pages: one line, capped. Pure.
 */

import { buildResourceUri } from "../brain-core/mcp/resource-uri.js";

export type CiteItem = { kind: "notebook" | "web"; ref: string; title: string };

const MAX_PER_STEP = 8;
const TITLE_MAX = 120;

const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX);

/** `[Title - day] (bizcity://…)` lines written by notebook_search / knowledge_search */
const NOTEBOOK_LINE = /\[([^\]\n]{1,200})\]\s*\((bizcity:\/\/[^\s)]{1,300})\)/g;
/**
 * [2026-10-18 12:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A1-5 (S121-A5, I-6) — passages of the site's knowledge.search as the cell hands them to the model (JSON, key order of the site's
 * map_passage): rank · passage_id · doc_code · notebook_id · title. A document passage reads "TL-123 · đoạn 4 · <title>".
 */
const SITE_PASSAGE = /"rank":(\d{1,4}),"source_id":\d{1,12},"passage_id":(\d{1,12}),"citation_id":"[^"]{0,120}","doc_code":"((?:TL|JE|OUT)-\d{1,12})?","notebook_id":(\d{1,12}),"title":"((?:[^"\\]|\\.){0,300})"(?:,"heading_path":\[[^\]]{0,200}\],"page":(\d{1,5}))?/g; // [2026-10-18 12:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-L4 — optional page (0 = unknown)

function jsonString(s: string): string {
  try {
    return String(JSON.parse(`"${s}"`));
  } catch {
    return s;
  }
}

/** `1. Title\n   https://…` blocks written by web_search */
const WEB_BLOCK = /^\s*\d{1,2}\.\s+(.{1,300})\n\s+(https?:\/\/[^\s]{1,500})/gm;

export function extractCitations(toolName: string, output: unknown): CiteItem[] {
  const text = typeof output === "string" ? output : output && typeof output === "object" ? safeJson(output) : "";
  if (!text) return [];
  const out: CiteItem[] = [];
  const seen = new Set<string>();
  const push = (it: CiteItem) => {
    if (out.length < MAX_PER_STEP && it.ref && !seen.has(it.ref)) {
      seen.add(it.ref);
      out.push(it);
    }
  };
  if (toolName === "web_search") {
    for (const m of text.matchAll(WEB_BLOCK)) push({ kind: "web", ref: m[2]!, title: oneLine(m[1]!) });
  } else if (toolName === "notebook_search" || toolName === "knowledge_search" || toolName.startsWith("knowledge.")) {
    for (const m of text.matchAll(NOTEBOOK_LINE)) push({ kind: "notebook", ref: m[2]!, title: oneLine(m[1]!) });
    // [2026-10-18 12:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A1-5 (S121-A5, I-6)
    for (const m of text.matchAll(SITE_PASSAGE)) {
      const nb = Number(m[4]);
      const pid = Number(m[2]);
      if (nb <= 0 || pid <= 0) continue;
      const title = jsonString(m[5] ?? "");
      push({ kind: "notebook", ref: buildResourceUri({ type: "passage", notebookId: nb, passageId: pid }), title: oneLine(m[3] ? `${m[3]} · đoạn ${m[1]}${Number(m[6]) > 0 ? ` · trang ${m[6]}` : ""} · ${title}` : title) });
    }
  }
  return out;
}

function safeJson(v: object): string {
  try {
    return JSON.stringify(v);
  } catch {
    return "";
  }
}

/** Remembers what was already announced in a turn so a source is shown once */
export function createCiteCollector() {
  const announced = new Set<string>();
  return {
    /** the NEW items of one finished step (tool results as the AI SDK reports them) */
    add(toolResults: readonly { toolName?: string; output?: unknown }[] | undefined): CiteItem[] {
      const fresh: CiteItem[] = [];
      for (const r of toolResults ?? []) {
        for (const it of extractCitations(String(r.toolName ?? ""), r.output)) {
          if (!announced.has(it.ref)) {
            announced.add(it.ref);
            fresh.push(it);
          }
        }
      }
      return fresh;
    },
    count: () => announced.size,
  };
}
