/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-11-22 07:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C2 (site-crawl@1, doc 21 §4.1–§4.4) — new file: one "học cả website" job, one step per tick.
// A state machine in CODE (AF-12: no planner, no agent loop, no model call — Q153-C3: the page card is built by code; the model reading comes later):
//   queued ⇒ mapping (site-map: robots · sitemap · Tavily /map) ⇒ reading (one batch of ≤ 10 pages: Tavily /extract ⇒ one .md + one row each) ⇒ done
//   the person's buttons arrive as meta.crawl_want {do, at}; the cell acts on its next tick and acknowledges with crawl.want_seen = want.at.
// State = the row's meta.crawl (FP-2: one Journal row). The plan (urls + which are done) lives in memory AND in the index note /link/<host>/_site.md,
// rewritten after mapping, every 5 batches and at the end — a restart reads it back (vault.get) and goes on where it stopped. Never throws.
import { createHash } from "node:crypto";
import type { HubMcpResult } from "../brain-core/mcp/hub-mcp-client.js";
import { callSiteTool, type SiteToolScope } from "../brain-core/mcp/site-tools.js";
import { interpretMcpResult } from "../agent/tools/mcp-result.js";
import { byOf } from "../brain-api/entry-meta.js";
import { createLogger } from "../shared/logger.js";
import { linkNoteMarkdown, readStamp } from "./link-note.js";
import { readPages, type Page, type PageCtx } from "./link-page.js";
import { creditEstimate, mapSite, planSite, sectionOf, type MapDeps, type SiteScope } from "./site-map.js";
import { hostOf, normalizeUrl } from "./link-url.js";

const log = createLogger("site-crawl");
export const SITE_BATCH = 10;
export const SITE_DAY_MAX = 500; // pages / person / day (Q153-C1)
export const INDEX_EVERY = 5; // batches between two rewrites of the index note

export type Crawl = {
  state: "queued" | "mapping" | "mapped" | "reading" | "paused" | "done" | "failed" | "cancelled";
  scope?: { host: string; path?: string; subdomains?: boolean; exclude?: string[] };
  limit?: number; found?: number; kept?: number; read?: number; stored?: number; failed?: number; queued?: number;
  dropped?: { junk: number; dup: number; over_limit: number; robots: number; external: number };
  sections?: { path: string; kept: number; stored: number }[];
  credits?: { est: number; used: number };
  started_at?: string; updated_at?: string; finished_at?: string; want_seen?: string; resume_at?: string; eta_s?: number;
  last?: string[]; error?: { code: string }; run?: number; preview?: boolean;
  /** [2026-11-22 07:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C4 — pages the model has read · pages a "Học lại" found changed / the same */
  understood?: number; changed?: number; unchanged?: number;
};
export type Want = { do: "pause" | "resume" | "cancel" | "start" | "recrawl" | "more"; at: string; by?: number };
/** status = meta.status of the row: "pending" while there is work left (reading, or the AI pass after the reading — S153-C4) */
export type SiteJob = { entryId: number; ref: string; url: string; host: string; folder: string; crawl: Crawl; want: Want | null; status?: string };
export type Action = "map" | "read" | "pause" | "resume" | "cancel" | "start" | "understand" | "wait";

type Row = { entry_id?: unknown; ref_code?: unknown; card?: Record<string, unknown> | null; meta?: Record<string, unknown> | null };
/** a Journal row ⇒ a website job; null when the row is a page, not a website job. Pure. */
export function siteJobOf(r: Row): SiteJob | null {
  if (String(r.card?.web_kind ?? "") !== "site") return null;
  const url = normalizeUrl(String(r.card?.url ?? ""));
  const entryId = Number(r.entry_id ?? 0);
  if (!url || !(entryId > 0)) return null;
  const crawl = (r.meta?.crawl && typeof r.meta.crawl === "object" ? r.meta.crawl : { state: "queued" }) as Crawl;
  const w = r.meta?.crawl_want as Want | undefined;
  return {
    entryId, ref: String(r.ref_code ?? `LK-${entryId}`), url, host: hostOf(url),
    folder: /^\d{2}(\/[a-z0-9-]{1,40})?$/.test(String(r.meta?.folder ?? "")) ? String(r.meta?.folder) : "",
    crawl, want: w && typeof w.do === "string" && typeof w.at === "string" ? w : null, status: String(r.meta?.status ?? ""),
  };
}

/** what this tick does for a job; `aiLeft` = the reading is done but the row still waits for the AI pass (status pending). Pure. */
export function nextAction(c: Crawl, w: Want | null, now: Date, aiLeft = false): Action {
  const pending = !!w && w.at > (c.want_seen ?? "");
  if (pending && w!.do === "cancel" && !["done", "failed", "cancelled"].includes(c.state)) return "cancel";
  if (pending && w!.do === "pause" && ["queued", "mapping", "mapped", "reading"].includes(c.state)) return "pause";
  if (pending && w!.do === "resume" && c.state === "paused") return "resume";
  if (pending && w!.do === "start" && c.state === "mapped") return "start";
  if (c.state === "queued" || c.state === "mapping") return "map";
  if (c.state === "reading") return "read";
  if (c.state === "paused" && c.resume_at && c.resume_at <= now.toISOString()) return "resume";
  if (c.state === "done" && aiLeft) return "understand"; // PHASE-0.153 S153-C4 (Q153-C3 nửa sau)
  return "wait";
}

/** PHASE-0.153 S153-C4 — what the plan knows of a page across runs: its row, its note ("<host folder>/<sha12>" of the path), the first 8 hex of its text, and whether the model has read it */
export type PageInfo = { ref?: string; id?: string; h?: string; ai?: boolean };
export type Plan = { run: number; urls: string[]; done: Map<string, string>; info?: Map<string, PageInfo> };
const infoTail = (i?: PageInfo): string => (i ? `${i.id ? ` · id:${i.id}` : ""}${i.h ? ` · h:${i.h}` : ""}${i.ai ? " · ai" : ""}` : "");
/** the index note: the source line + every planned page, "- [x] url · LK-n · id:… · h:… · ai" / "- [ ] url" / "- [!] url · lỗi". Pure. */
export function siteIndexMarkdown(rootUrl: string, plan: Plan, c: Crawl, at: string): string {
  const d = c.dropped;
  const lines = [
    `> Nguồn: <${rootUrl}> · lập sơ đồ ${at}`,
    "",
    `Tìm thấy ${c.found ?? 0} link · học ${plan.urls.length} trang${d ? ` · bỏ ${d.junk + d.dup + d.over_limit + d.robots + d.external} (rác ${d.junk}, trùng ${d.dup}, ngoài trần ${d.over_limit}, robots ${d.robots}, ngoài site ${d.external})` : ""}.`,
    "",
    `## Sơ đồ trang (${plan.urls.length})`,
    "",
    ...plan.urls.map((u) => {
      const r = plan.done.get(u);
      const i = plan.info?.get(u);
      return r === undefined ? `- [ ] ${u}${infoTail(i)}` : r === "!" ? `- [!] ${u} · lỗi` : `- [x] ${u} · ${r}${infoTail(i)}`;
    }),
    "",
  ];
  return lines.join("\n");
}

/** the index note read back ⇒ the plan (an older index without id / h / ai reads too). Pure. */
export function parseSiteIndex(md: string, run: number): Plan {
  const plan: Plan = { run, urls: [], done: new Map(), info: new Map() };
  for (const line of md.split("\n")) {
    const m = /^- \[([ x!])\] (https?:\/\/\S+)((?: · \S+)*)\s*$/.exec(line.trim());
    if (!m) continue;
    const url = normalizeUrl(m[2]!);
    if (!url) continue;
    plan.urls.push(url);
    const parts = (m[3] ?? "").split(" · ").map((s) => s.trim()).filter(Boolean);
    const ref = parts.find((p) => /^LK-\d{1,12}$/.test(p));
    const info: PageInfo = {
      ...(ref ? { ref } : {}),
      ...(parts.find((p) => /^id:[a-z0-9.-]{1,63}\/[0-9a-f]{12}$/.test(p)) ? { id: parts.find((p) => /^id:/.test(p))!.slice(3) } : {}),
      ...(parts.find((p) => /^h:[0-9a-f]{8}$/.test(p)) ? { h: parts.find((p) => /^h:/.test(p))!.slice(2) } : {}),
      ...(parts.includes("ai") ? { ai: true } : {}),
    };
    if (Object.keys(info).length) plan.info!.set(url, info);
    if (m[1] === "x" && ref) plan.done.set(url, ref);
    else if (m[1] === "!") plan.done.set(url, "!");
  }
  return plan;
}

/** the receipt of a finished website job for the Zalo chat that asked for it (≤ 2 messages: the acceptance, then this). Pure. */
export function siteDoneText(host: string, ref: string, c: Crawl, folderLabel: string): string {
  const d = c.dropped;
  const dropped = d ? d.junk + d.dup + d.over_limit + d.robots + d.external : 0;
  const sec = (c.sections ?? []).filter((s) => s.stored > 0).slice(0, 4).map((s) => `${s.path === "/" ? "trang lẻ" : s.path} ${s.stored}`).join(" · ");
  return [
    `✅ Học xong ${host} · ${ref}`,
    `${c.stored ?? 0} trang vào Kho ${folderLabel}${c.failed ? ` · ${c.failed} lỗi` : ""}${dropped ? ` · bỏ ${dropped}${d ? ` (rác ${d.junk}, trùng ${d.dup}, ngoài trần ${d.over_limit})` : ""}` : ""}`,
    ...(c.changed || c.unchanged ? [`Học lại: ${c.changed ?? 0} trang đổi · ${c.unchanged ?? 0} trang giữ nguyên`] : []),
    ...(sec ? [`Mục: ${sec}`] : []),
    "Em đang tóm tắt dần từng trang bằng AI (tối đa 100 trang / ngày); trang đã vào Kho tìm được ngay.",
    `Hỏi lại: "tìm trong kho ${host}"`,
  ].join("\n");
}

/** what to say when the job stops before any page (Zalo). Pure. */
export function siteFailText(host: string, code: string): string {
  const why: Record<string, string> = {
    site_robots_blocked: "website không cho phép đọc tự động (robots.txt chặn toàn bộ)",
    site_unreachable: "trang chủ không trả lời",
    site_empty: "không tìm thấy trang nào dùng được",
    site_search_not_ready: "website không có sơ đồ trang và em chưa có khoá tìm kiếm",
  };
  return `Em chưa học được ${host}: ${why[code] ?? "việc dừng lại (" + code + ")"}. Chưa lưu gì vào Kho. Boss gửi từng link quan trọng cho em để đọc thay nhé.`;
}

/** PHASE-0.153 S153-C4 — the Zalo chat waiting for a job's result (in memory: a restart forgets only the message, the job goes on) */
const notifiers = new Map<number, (text: string) => Promise<boolean>>();
export function notifySiteDone(entryId: number, fn: (text: string) => Promise<boolean>): void {
  notifiers.set(entryId, fn);
}
async function tell(entryId: number, text: string): Promise<void> {
  const fn = notifiers.get(entryId);
  notifiers.delete(entryId);
  if (fn) await fn(text).catch(() => false);
}

/** the card of a page built by CODE (Q153-C3): title, about = first words, keywords = path words + headings. Pure. */
export function pageMetaOf(p: Pick<Page, "url" | "title" | "text">, at: Date): Record<string, unknown> {
  const about = p.text.replace(/^#.*$/gm, "").replace(/\s+/g, " ").trim().slice(0, 400);
  const words: string[] = [];
  try {
    for (const seg of new URL(p.url).pathname.split("/").filter(Boolean)) {
      const w = decodeURIComponent(seg).replace(/\.[a-z0-9]{2,5}$/i, "").replace(/-\d[\dx-]*$/i, "").replace(/[-_]+/g, " ").trim();
      if (w.length >= 3 && !/^\d+$/.test(w)) words.push(w.slice(0, 40));
    }
  } catch { /* keep the headings */ }
  for (const h of p.text.match(/^#{1,3}\s+(.{3,60})$/gm) ?? []) words.push(h.replace(/^#+\s+/, "").trim().slice(0, 40));
  const keywords = [...new Set(words.map((w) => w.toLowerCase()))].slice(0, 10);
  return { title: p.title.slice(0, 200), about, ...(keywords.length ? { keywords } : {}), status: "done", by: byOf("", "site.read", at, 0.3) };
}

export type CrawlDeps = {
  call?: (scope: SiteToolScope, name: string, args: Record<string, unknown>, o: { readOnly: boolean }) => Promise<HubMcpResult>;
  read?: (urls: readonly string[], ctx: PageCtx) => Promise<Page[]>;
  map?: MapDeps;
  tavilyAllowed?: (tenantId: number, accountId: string) => Promise<boolean>;
  /** PHASE-0.153 S153-C4 — the one model call per page of the AI pass (default: the document reading of entry-meta) */
  generate?: (prompt: string, who: { accountId: string; threadId: string }) => Promise<string>;
  now?: () => Date;
  timeZone?: () => string;
};

export const SITE_AI_DAY = 100; // pages the model reads / person / day (Q153-C3: the card comes from code first, the model reads in its own time)
export const SITE_AI_BATCH = 5; // pages per tick of the AI pass
const plans = new Map<string, Plan>();
const perDay = new Map<string, number>();
const aiDay = new Map<string, number>();
/** "lib:/link/super-mro.com/0a1b2c3d4e5f.md" (what vault.write answered) ⇒ "super-mro.com/0a1b2c3d4e5f" — the site's own folder name, never rebuilt by the cell. Pure. */
export const noteIdOf = (id: string): string => (/^lib:\/link\/([a-z0-9.-]{1,63}\/[0-9a-f]{12})\.md$/.exec(id) ?? [])[1] ?? "";
const batches = new Map<string, number>();
const iso = (d: Date): string => d.toISOString().replace(/\.\d+Z$/, "Z");
export const sitePath = (host: string): string => `/link/${host.replace(/[^a-z0-9.-]/g, "-").slice(0, 63).replace(/^[.-]+|[.-]+$/g, "") || "web"}/_site.md`;

/** one tick of one job. Returns the state after the tick. Never throws. */
export async function stepSiteCrawl(job: SiteJob, scope: SiteToolScope, who: { accountId: string; ownerKey: string }, d: CrawlDeps = {}): Promise<Crawl["state"]> {
  const now = (d.now ?? (() => new Date()))();
  const tz = (d.timeZone ?? (() => "Asia/Ho_Chi_Minh"))();
  const call = d.call ?? ((s, n, a, o) => callSiteTool(s, n, a, o));
  let seq = 0;
  const scopeN = (): SiteToolScope => ({ ...scope, turnId: `${scope.turnId}-${++seq}` });
  const tool = async (name: string, args: Record<string, unknown>, readOnly = false) => interpretMcpResult(await call(scopeN(), name, args, { readOnly }).catch(() => ({ ok: false, kind: "network", status: 0, code: "transport_error", message: "" }) as HubMcpResult));
  const c: Crawl = { ...job.crawl };
  const key = `${scope.keyId}|${job.entryId}`;
  const save = async (status?: "pending" | "done" | "failed" | "skipped"): Promise<void> => {
    c.updated_at = iso(now);
    const o = await tool("journal.meta.set", { entry_id: job.entryId, meta: { crawl: c, ...(status ? { status } : {}) }, source: "cell_auto" });
    if (o.kind !== "ok") log.warn({ ref: job.ref, code: o.code }, "Site không ghi được tiến trình học website");
  };
  const ack = (): void => {
    if (job.want) c.want_seen = job.want.at;
  };
  const writeIndex = async (plan: Plan, status: "reading" | "done"): Promise<void> => {
    const o = await tool("vault.write", {
      title: `Website ${job.host}${c.scope?.path ?? ""}`, path: sitePath(job.host), markdown: siteIndexMarkdown(job.url, plan, c, readStamp(now, tz)),
      link: { url: job.url, from: "web", status, depth: 0, kind: "site", links_found: Math.min(500, c.found ?? 0), links_kept: Math.min(500, plan.urls.length), fetched_at: iso(now) },
    });
    if (o.kind !== "ok") log.warn({ ref: job.ref, code: o.code }, "Site không ghi được sơ đồ website");
  };
  const loadPlan = async (): Promise<Plan | null> => {
    const have = plans.get(key);
    if (have && have.run === (c.run ?? 1)) return have;
    let md = "";
    for (let offset = 0, i = 0; i < 40; i++) {
      const o = await tool("vault.get", { id: `lib:${sitePath(job.host)}`, offset, limit: 6000 }, true);
      if (o.kind !== "ok") return null;
      md += String(o.data.markdown ?? "");
      const next = o.data.next_offset;
      if (typeof next !== "number" || next <= offset) break;
      offset = next;
    }
    const plan = parseSiteIndex(md, c.run ?? 1);
    if (!plan.urls.length) return null;
    plans.set(key, plan);
    return plan;
  };

  const act = nextAction(c, job.want, now, job.status === "pending");
  try {
    if (act === "wait") return c.state;
    if (act === "cancel") {
      ack();
      Object.assign(c, { state: "cancelled", finished_at: iso(now) });
      const plan = plans.get(key);
      if (plan) await writeIndex(plan, "done");
      plans.delete(key);
      await save("skipped");
      log.info({ ref: job.ref, stored: c.stored ?? 0 }, "Học website: huỷ theo người dùng");
      await tell(job.entryId, `Dạ, em đã dừng học ${job.host} theo lệnh huỷ. ${c.stored ?? 0} trang đã đọc vẫn nằm trong Kho.`);
      return c.state;
    }
    // [2026-11-22 07:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C4 (Q153-C3 nửa sau) — the AI pass: ≤ 5 pages a tick, ≤ 100 a day per person, one model call each,
    // the page text read back from its note (vault.get); the card of code is replaced by the model's (understoodOf never invents: an empty answer keeps the page's own words)
    if (act === "understand") {
      const plan = await loadPlan();
      if (!plan) {
        await save("done"); // no index ⇒ nothing to read back; the pages keep the card of code
        return c.state;
      }
      plan.info ??= new Map();
      const dk = `${who.ownerKey}|${now.toISOString().slice(0, 10)}`;
      const left = Math.min(SITE_AI_BATCH, SITE_AI_DAY - (aiDay.get(dk) ?? 0));
      const todo = plan.urls.filter((u) => /^LK-/.test(plan.done.get(u) ?? "") && !plan.info!.get(u)?.ai && plan.info!.get(u)?.id).slice(0, Math.max(0, left));
      const gen = d.generate ?? (await import("../brain-api/entry-meta-generate.js")).generateDocumentReading;
      const { linkPagePrompt } = await import("./link-note.js");
      const { understoodOf } = await import("./link-learn.js");
      for (const u of todo) {
        const info = plan.info!.get(u)!;
        const g = await tool("vault.get", { id: `lib:/link/${info.id}.md`, limit: 6000 }, true);
        const text = g.kind === "ok" ? String(g.data.markdown ?? "") : "";
        aiDay.set(dk, (aiDay.get(dk) ?? 0) + 1);
        if (!text.trim()) { plan.info!.set(u, { ...info, ai: true }); continue; } // the note is gone / empty: never ask the model about nothing
        const title = (/^#\s+(.+)$/m.exec(text)?.[1] ?? "").trim() || u;
        const un = understoodOf(await gen(linkPagePrompt(u, title, text), { accountId: who.accountId, threadId: "vault-site" }).catch(() => ""), { url: u, title, text }, now);
        const m = await tool("journal.meta.set", { ref: plan.done.get(u), meta: un.meta, source: "cell_auto" });
        if (m.kind === "ok") plan.info!.set(u, { ...info, ai: true });
      }
      const doneRefs = plan.urls.filter((u) => /^LK-/.test(plan.done.get(u) ?? ""));
      c.understood = doneRefs.filter((u) => plan.info!.get(u)?.ai).length;
      const more = doneRefs.some((u) => !plan.info!.get(u)?.ai && plan.info!.get(u)?.id);
      if (todo.length) log.info({ ref: job.ref, understood: c.understood, of: doneRefs.length, today: aiDay.get(dk) ?? 0 }, "Học website: AI đã đọc thêm trang");
      if (!more || todo.length) await writeIndex(plan, "done");
      await save(more ? "pending" : "done");
      return c.state;
    }
    if (act === "pause") {
      ack();
      c.state = "paused";
      delete c.resume_at;
      await save();
      return c.state;
    }
    if (act === "resume" || act === "start") {
      ack();
      c.state = "reading";
      delete c.resume_at;
      await save();
      return c.state;
    }
    const ctx: PageCtx = { tenantId: scope.keyId, accountId: who.accountId, threadId: "vault-site", tavily: await (d.tavilyAllowed ?? (async (t, a) => (await import("./link-learn.js")).tavilyAllowedFor(t, a)))(scope.keyId, who.accountId).catch(() => false) };

    if (act === "map") {
      // "Học tiếp" keeps what was learned; "Học lại" keeps what it KNEW of each page (row, note, text hash, AI read) to tell a changed page from the same one (S153-C4)
      const again = job.want?.do === "more" || job.want?.do === "recrawl" || (c.run ?? 1) > 1;
      const prev = again ? await loadPlan() : null;
      const keepDone = job.want?.do === "more";
      ack();
      Object.assign(c, { state: "mapping", started_at: c.started_at ?? iso(now) });
      await save("pending");
      const sc: SiteScope = { host: c.scope?.host || job.host, ...(c.scope?.path ? { path: c.scope.path } : {}), subdomains: !!c.scope?.subdomains, exclude: c.scope?.exclude ?? [] };
      const limit = Math.max(1, Math.min(1000, c.limit ?? 200));
      const m = await mapSite(job.url, sc, limit, ctx, d.map ?? {});
      if (m.robotsBlocksAll) return await fail("site_robots_blocked");
      const plan = planSite(m.urls.length ? m.urls : m.reachable ? [job.url] : [], sc, m.disallow, limit);
      if (!m.reachable) return await fail(ctx.tavily ? "site_unreachable" : "site_search_not_ready");
      if (!plan.kept.length) return await fail("site_empty");
      const kept = new Set(plan.kept);
      const p: Plan = {
        run: c.run ?? 1, urls: plan.kept,
        done: new Map(keepDone ? [...(prev?.done ?? new Map<string, string>())].filter(([u]) => kept.has(u)) : []),
        info: new Map([...(prev?.info ?? new Map<string, PageInfo>())].filter(([u]) => kept.has(u))),
      };
      plans.set(key, p);
      if (!keepDone) { c.changed = 0; c.unchanged = 0; }
      c.understood = [...p.done.keys()].filter((u) => p.info?.get(u)?.ai).length;
      Object.assign(c, {
        state: c.preview ? "mapped" : "reading", found: plan.found, kept: plan.kept.length, dropped: plan.dropped,
        sections: plan.sections.map((s) => ({ path: s.path, kept: s.kept, stored: [...p.done.keys()].filter((u) => sectionOf(u) === s.path).length })),
        credits: { est: creditEstimate(plan.kept.length, m.viaTavily) + (c.credits?.used ?? 0), used: (c.credits?.used ?? 0) + m.credits },
        read: p.done.size, stored: [...p.done.values()].filter((r) => r !== "!").length, failed: [...p.done.values()].filter((r) => r === "!").length,
        queued: plan.kept.length - p.done.size, eta_s: Math.ceil((plan.kept.length - p.done.size) / SITE_BATCH) * 60,
      });
      await writeIndex(p, "reading");
      await save("pending");
      return c.state;
    }

    // act === "read": one batch
    const plan = await loadPlan();
    if (!plan) { // the index is gone ⇒ map again (cost once more, nothing lost: existing page notes are rewritten in place)
      c.state = "queued";
      await save("pending");
      return c.state;
    }
    const dk = `${who.ownerKey}|${now.toISOString().slice(0, 10)}`;
    const used = perDay.get(dk) ?? 0;
    if (used >= SITE_DAY_MAX) {
      const t = new Date(now);
      t.setUTCHours(17, 5, 0, 0); // 00:05 Asia/Ho_Chi_Minh
      if (t <= now) t.setUTCDate(t.getUTCDate() + 1);
      Object.assign(c, { state: "paused", resume_at: iso(t), error: { code: "site_quota" } });
      await save();
      return c.state;
    }
    const todo = plan.urls.filter((u) => !plan.done.has(u)).slice(0, Math.min(SITE_BATCH, SITE_DAY_MAX - used));
    if (todo.length) {
      const pages = await (d.read ?? readPages)(todo, ctx);
      perDay.set(dk, used + todo.length);
      const got = new Map(pages.map((p) => [p.url, p]));
      const last: string[] = [];
      plan.info ??= new Map();
      for (const u of todo) {
        const p = got.get(u);
        if (!p) {
          plan.done.set(u, "!");
          continue;
        }
        // [2026-11-22 07:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C4 — "Học lại": the same text (first 8 hex of its sha256) ⇒ the page is kept as it is (no write, its AI card stays)
        const h = createHash("sha256").update(p.text).digest("hex");
        const before = plan.info.get(u);
        if (before?.ref && before.h === h.slice(0, 8)) {
          plan.done.set(u, before.ref);
          c.unchanged = (c.unchanged ?? 0) + 1;
          continue;
        }
        const o = await tool("vault.write", {
          title: p.title.slice(0, 160) || u,
          markdown: linkNoteMarkdown({ url: p.url, title: p.title || u, readAt: readStamp(now, tz), text: p.text, parentRef: job.ref }),
          ...(job.folder ? { folder: job.folder } : {}),
          link: { url: p.url, from: "web", status: "done", depth: 1, internal: true, parent_ref: job.ref, fetched_at: iso(now), via: p.via, content_sha256: h, title: p.title.slice(0, 160) },
        });
        if (o.kind !== "ok") {
          plan.done.set(u, "!");
          continue;
        }
        const ref = String(o.data.source_ref ?? "").split("@")[0]!.toUpperCase();
        const entryId = Number(o.data.entry_id ?? 0);
        if (entryId > 0) await tool("journal.meta.set", { entry_id: entryId, meta: pageMetaOf(p, now), source: "cell_auto" });
        plan.done.set(u, /^LK-\d+$/.test(ref) ? ref : "!");
        if (/^LK-\d+$/.test(ref)) {
          last.unshift(ref);
          if (before?.ref) c.changed = (c.changed ?? 0) + 1; // the page existed and its text changed ⇒ the note is rewritten in place (its frontmatter rev + 1)
          const nid = noteIdOf(String(o.data.id ?? ""));
          plan.info.set(u, { ref, ...(nid ? { id: nid } : {}), h: h.slice(0, 8) }); // ai: false ⇒ the AI pass reads it again
        }
      }
      const ok = [...plan.done.values()].filter((r) => r !== "!").length;
      const bad = [...plan.done.values()].filter((r) => r === "!").length;
      Object.assign(c, {
        read: plan.done.size, stored: ok, failed: bad, queued: plan.urls.length - plan.done.size,
        last: [...last, ...(c.last ?? [])].slice(0, 5), eta_s: Math.ceil((plan.urls.length - plan.done.size) / SITE_BATCH) * 60,
        credits: { est: c.credits?.est ?? 0, used: (c.credits?.used ?? 0) + (ctx.tavily ? Math.ceil(pages.filter((p) => p.via === "tavily_extract").length / 5) : 0) },
        sections: (c.sections ?? []).map((s) => ({ ...s, stored: plan.urls.filter((u) => sectionOf(u) === s.path && /^LK-/.test(plan.done.get(u) ?? "")).length })),
      });
      delete c.error;
      const n = (batches.get(key) ?? 0) + 1;
      batches.set(key, n);
      // [2026-11-22 07:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C2 — one line per batch: progress is readable in the cell log, not only on the card
      log.info({ ref: job.ref, batch: n, read: pages.length, of: todo.length, stored: c.stored, failed: c.failed, queued: c.queued, via: [...new Set(pages.map((p) => p.via))] }, "Học website: xong một lô");
      if (n % INDEX_EVERY === 0) await writeIndex(plan, "reading");
    }
    if (plan.done.size >= plan.urls.length) {
      Object.assign(c, { state: "done", finished_at: iso(now), queued: 0, eta_s: 0 });
      await writeIndex(plan, "done");
      // PHASE-0.153 S153-C4 — pages the model has not read yet keep the row pending: the AI pass goes on in later ticks (the state is already "done" for the person)
      const aiLeft = plan.urls.some((u) => /^LK-/.test(plan.done.get(u) ?? "") && !plan.info?.get(u)?.ai && plan.info?.get(u)?.id);
      c.understood = plan.urls.filter((u) => /^LK-/.test(plan.done.get(u) ?? "") && plan.info?.get(u)?.ai).length;
      await save(aiLeft ? "pending" : "done");
      batches.delete(key);
      log.info({ ref: job.ref, host: job.host, stored: c.stored, failed: c.failed, kept: c.kept, changed: c.changed ?? 0, unchanged: c.unchanged ?? 0, aiLeft }, "Học website xong");
      await tell(job.entryId, siteDoneText(job.host, job.ref, c, job.folder || "Home"));
      return c.state;
    }
    await save("pending");
    return c.state;
  } catch (err) {
    log.warn({ ref: job.ref, err: err instanceof Error ? err.message.slice(0, 200) : String(err) }, "Học website lỗi - thử lại ở lượt sau");
    return c.state;
  }

  async function fail(code: string): Promise<Crawl["state"]> {
    Object.assign(c, { state: "failed", finished_at: iso(now), error: { code } });
    await save("failed");
    log.info({ ref: job.ref, host: job.host, code }, "Học website: không lập được sơ đồ");
    await tell(job.entryId, siteFailText(job.host, code));
    return c.state;
  }
}

/** test seam */
export function resetSiteCrawlForTest(): void {
  plans.clear();
  perDay.clear();
  aiDay.clear();
  batches.clear();
  notifiers.clear();
}
