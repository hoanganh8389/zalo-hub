/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-11-22 03:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-L2/L3 (link-import@1, doc 20 §3.3) — new file: ONE link learned into the Kho.
// A chain of CODE (AF-12: no planner, no agent loop); the model is called once per page only to understand it (name · about · points · keywords).
//   read root ⇒ understand ⇒ find links (page links ∪ Tavily /map, ≤ 2 levels) ⇒ score + keep (link-score) ⇒ write root (vault.write {link}) ⇒ read + understand + write
//   every kept page (parent = root) ⇒ rewrite root with the final link table (their LK- codes) ⇒ the receipt. Every page = one .md + one row (common.link) + its card meta.
// Never throws; a root that cannot be read leaves a FAILED note (dialog) or nothing (Zalo) and an honest sentence.
import { createHash } from "node:crypto";
import type { HubMcpResult } from "../brain-core/mcp/hub-mcp-client.js";
import { callSiteTool, listSiteTools, type SiteToolScope } from "../brain-core/mcp/site-tools.js";
import { interpretMcpResult } from "../agent/tools/mcp-result.js";
import { byOf, clipEntryMeta, errorMeta, parseModelJson, salvageModelJson, withMeta11, type EntryMeta } from "../brain-api/entry-meta.js";
import { clipPoints11 } from "../brain-api/doc-meta.js";
import { metaSet } from "../brain-api/meta.js";
import type { BrainOpts } from "../brain-api/types.js";
import { createLogger } from "../shared/logger.js";
import type { LinkDepth } from "./link-intake.js";
import { linkFailText, linkNoteMarkdown, linkPagePrompt, linkReceiptText, readStamp } from "./link-note.js";
import { mapLinks, readPages, type Page, type PageCtx } from "./link-page.js";
import { foldWords, scoreLink, selectLinks, type LinkCandidate, type ScoredLink } from "./link-score.js";
import { displayUrl, hostOf, normalizeUrl } from "./link-url.js";

const log = createLogger("link-learn");

export type LinkJob = { scope: SiteToolScope; who: { accountId: string; threadId: string }; url: string; depth: LinkDepth; folder?: string; from: "web" | "zalo" };
export type LinkDeps = {
  call?: (scope: SiteToolScope, name: string, args: Record<string, unknown>, o: { readOnly: boolean; seq?: number }) => Promise<HubMcpResult>;
  read?: (urls: readonly string[], ctx: PageCtx) => Promise<Page[]>;
  map?: (url: string, depth: 1 | 2, ctx: PageCtx) => Promise<string[]>;
  generate?: (prompt: string, who: { accountId: string; threadId: string }) => Promise<string>;
  tavilyAllowed?: (tenantId: number, accountId: string) => Promise<boolean>;
  brain?: BrainOpts;
  now?: () => Date;
  timeZone?: () => string;
};
export type LinkOutcome = { status: "done" | "failed"; code?: string; ref?: string; title?: string; text: string; kept: number; dropped: number; pages: number };
type Understood = { title: string; about: string; points: string[]; keywords: string[]; meta: EntryMeta };

/** what the model said about one page ⇒ the site meta + the parts the note shows; an empty answer ⇒ the page's first words as about (never invented). Pure. */
export function understoodOf(answer: string, page: Pick<Page, "title" | "text" | "url">, at: Date): Understood {
  const model = parseModelJson(answer) ?? salvageModelJson(answer) ?? {};
  const meta = clipEntryMeta({ title: model.title, about: model.about, keywords: model.keywords, topics: model.topics, entities: model.entities });
  const about = meta.about ?? page.text.replace(/\s+/g, " ").slice(0, 280);
  const points = clipPoints11(model.points);
  const title = meta.title || page.title || hostOf(page.url);
  const keywords = (meta.keywords ?? []).slice(0, 10);
  return { title, about, points, keywords, meta: withMeta11({ ...meta, title, about, keywords, status: "done", by: byOf("", "link.read", at, answer.trim() ? 0.7 : 0.3) }, { points }) };
}

// [2026-11-22 07:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C2 — exported as tavilyAllowedFor: the website job uses the same key + plan gate
export const tavilyAllowedFor = (tenantId: number, accountId: string): Promise<boolean> => defaultTavilyAllowed(tenantId, accountId);
async function defaultTavilyAllowed(tenantId: number, accountId: string): Promise<boolean> {
  const { getTavilyApiKey } = await import("../config/runtime-tool-settings.js");
  if (!getTavilyApiKey().trim()) return false;
  if (tenantId <= 0) return true;
  try {
    const { getAccount } = await import("../config/account-store.js");
    const { getAgentForAccount } = await import("../config/agent-store.js");
    const { toolDecisionForTenant } = await import("../agent/tools/tenant-tool-policy.js");
    const acc = await getAccount(accountId);
    const agent = await getAgentForAccount(acc?.agentId ?? "");
    return toolDecisionForTenant("web_search", tenantId, agent).ok; // the plan opens web search ⇒ Tavily; else the free path (own fetch) still reads
  } catch {
    return false;
  }
}

export async function runLinkLearn(job: LinkJob, d: LinkDeps = {}): Promise<LinkOutcome> {
  const now = d.now ?? (() => new Date());
  const tz = d.timeZone ?? (() => "Asia/Ho_Chi_Minh");
  const url = normalizeUrl(job.url);
  if (!url) return { status: "failed", code: "link_invalid", text: "Link không hợp lệ hoặc là link nội bộ, em không đọc được.", kept: 0, dropped: 0, pages: 0 };
  let seq = 0;
  const call = d.call ?? ((s, n, a, o) => callSiteTool(s, n, a, o));
  const listed = d.brain ? null : await listSiteTools(job.scope).catch(() => null);
  const bo: BrainOpts = d.brain ?? { axis: { siteTools: listed?.ok ? listed.tools : undefined } };
  const scopeN = (): SiteToolScope => ({ ...job.scope, turnId: `${job.scope.turnId}-${++seq}` }); // a fresh idempotency key per site write (the Hub replays a repeated key)
  const ctx: PageCtx = { tenantId: job.scope.keyId, accountId: job.who.accountId, threadId: job.who.threadId, tavily: await (d.tavilyAllowed ?? defaultTavilyAllowed)(job.scope.keyId, job.who.accountId).catch(() => false) };
  const read = d.read ?? readPages;
  const map = d.map ?? mapLinks;
  const gen = d.generate ?? (await import("../brain-api/entry-meta-generate.js")).generateDocumentReading;

  const write = async (page: Page, u: Understood, web: Record<string, unknown>, extra: { links?: { kept: (ScoredLink & { ref?: string })[]; dropped: ScoredLink[] }; parentRef?: string } = {}): Promise<{ ref: string; entryId: number } | null> => {
    const readAt = readStamp(now(), tz());
    const markdown = linkNoteMarkdown({ url: page.url, title: u.title, readAt, about: u.about, points: u.points, keywords: u.keywords, text: page.text, ...(extra.parentRef ? { parentRef: extra.parentRef } : {}), ...(extra.links ? { links: extra.links } : {}) });
    const args: Record<string, unknown> = {
      title: u.title.slice(0, 160),
      markdown,
      ...(job.folder ? { folder: job.folder } : {}),
      ...(u.keywords.length ? { frontmatter: { tags: u.keywords } } : {}),
      link: { url: page.url, from: job.from, status: "done", fetched_at: now().toISOString().replace(/\.\d+Z$/, "Z"), via: page.via, content_sha256: createHash("sha256").update(page.text).digest("hex"), title: u.title, ...(extra.parentRef ? { parent_ref: extra.parentRef } : {}), ...web },
    };
    const o = interpretMcpResult(await call(scopeN(), "vault.write", args, { readOnly: false }).catch(() => ({ ok: false, kind: "network", status: 0, code: "transport_error", message: "" }) as HubMcpResult));
    if (o.kind !== "ok") {
      log.warn({ url: page.url, code: o.code, message: o.kind === "tool_error" ? o.message.slice(0, 200) : o.reason }, "Site không ghi được ghi chú link");
      return null;
    }
    const ref = String(o.data.source_ref ?? "").split("@")[0]!.toUpperCase();
    const entryId = Number(o.data.entry_id ?? 0);
    if (entryId > 0) {
      const m = await metaSet(scopeN(), { entry_id: entryId, meta: u.meta as Record<string, unknown>, source: "cell_auto" }, bo);
      if (!m.ok) log.warn({ ref, code: m.code, message: String(m.message ?? "").slice(0, 160) }, "Site từ chối thẻ đọc được của trang - ghi chú vẫn lưu");
    }
    return { ref, entryId };
  };
  const understand = async (page: Page): Promise<Understood> => understoodOf(await gen(linkPagePrompt(page.url, page.title, page.text), job.who).catch(() => ""), page, now());

  try {
    // [2026-11-22 04:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-L2 (chủ 22/11: "tiến trình đang đọc link, đọc xong, ghi sổ xong") — before any page is read the note says so:
    // named by its whole link, web.status reading, its Sổ row pending (by.op link.read ⇒ the bar shows "đang đọc"); a Zalo link shows up in the Kho at once
    const started = interpretMcpResult(await call(scopeN(), "vault.write", { title: displayUrl(url), markdown: `> Nguồn: <${url}>\n\nTrợ lý đang đọc trang này (Ghi sổ ✓ · Đọc · Vào kho).\n`, ...(job.folder ? { folder: job.folder } : {}), link: { url, from: job.from, status: "reading", depth: job.depth } }, { readOnly: false }).catch(() => ({ ok: false, kind: "network", status: 0, code: "transport_error", message: "" }) as HubMcpResult));
    const startedId = started.kind === "ok" ? Number(started.data.entry_id ?? 0) : 0;
    if (startedId > 0) await metaSet(scopeN(), { entry_id: startedId, meta: { status: "pending", by: byOf("", "link.read", now()) }, source: "cell_auto" }, bo);
    const [root] = await read([url], ctx);
    if (!root) {
      {
        // [2026-11-22 04:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-L2 — a Zalo link now has its note from the start too: it becomes FAILED as well, never stays "đang đọc"
        const failed = linkNoteMarkdown({ url, title: displayUrl(url), readAt: readStamp(now(), tz()), text: "Trợ lý chưa đọc được trang này (trang chặn bot, cần đăng nhập hoặc không có chữ)." });
        const o = interpretMcpResult(await call(scopeN(), "vault.write", { title: displayUrl(url), markdown: failed, link: { url, from: job.from, status: "failed", depth: job.depth } }, { readOnly: false }).catch(() => ({ ok: false, kind: "network", status: 0, code: "transport_error", message: "" }) as HubMcpResult));
        const entryId = o.kind === "ok" ? Number(o.data.entry_id ?? 0) : 0;
        if (entryId > 0) await metaSet(scopeN(), { entry_id: entryId, meta: errorMeta("failed", "link_unreachable", "Trợ lý chưa đọc được trang này.", "Tải trang về thành tệp (PDF / Word) rồi tải lên Kho.", byOf("", "link.read", now())) as Record<string, unknown>, source: "cell_auto" }, bo);
      }
      log.info({ url, tavily: ctx.tavily }, "Học link: không đọc được trang gốc");
      return { status: "failed", code: "link_unreachable", text: linkFailText(url), kept: 0, dropped: 0, pages: 0 };
    }
    const u = await understand(root);
    const words = foldWords([u.title, root.title, ...u.keywords].join(" "));
    const rootInfo = { url, words };

    // links: tier 1 = in the page ∪ Tavily map depth 1; tier 2 = Tavily map depth 2 (else: the links of the tier-1 pages, after reading them)
    const tier1 = new Map<string, string>();
    if (job.depth >= 1) {
      for (const l of root.links) tier1.set(l.url, l.text);
      for (const m of await map(url, 1, ctx).catch(() => [])) if (!tier1.has(m)) tier1.set(m, "");
    }
    const cands: LinkCandidate[] = [...tier1.entries()].map(([u2, text]) => ({ url: u2, text, tier: 1 as const }));
    if (job.depth === 2 && ctx.tavily) {
      for (const m of await map(url, 2, ctx).catch(() => [])) if (!tier1.has(m) && m !== url) cands.push({ url: m, tier: 2 });
    }
    let sel = selectLinks(cands, rootInfo);
    const authority = scoreLink({ url, text: u.title }, rootInfo).score;
    const rootWeb = { depth: job.depth, internal: true, authority };
    const rootW = await write(root, u, { ...rootWeb, links_found: cands.length, links_kept: sel.kept.length }, { links: { kept: sel.kept, dropped: sel.dropped } });
    if (!rootW) return { status: "failed", code: "vault_write_failed", text: "Em đọc được trang nhưng chưa ghi được vào Kho tri thức (website từ chối). Boss thử lại sau ít phút nhé.", kept: 0, dropped: 0, pages: 0 };

    const refs = new Map<string, string>();
    let failed = 0;
    const learn = async (list: readonly ScoredLink[]): Promise<Page[]> => {
      if (!list.length) return [];
      const pages = await read(list.map((k) => k.url), ctx);
      failed += list.length - pages.length;
      for (const p of pages) {
        const k = list.find((x) => x.url === p.url);
        const pu = await understand(p);
        const w = await write(p, pu, { depth: k?.tier ?? 1, internal: k?.internal ?? false, authority: k?.score ?? 0 }, { parentRef: rootW.ref });
        if (w?.ref) refs.set(p.url, w.ref);
      }
      return pages;
    };
    const pages1 = await learn(sel.kept.filter((k) => k.tier === 1));
    if (job.depth === 2 && !ctx.tavily) {
      const seen = new Set([url, ...cands.map((c) => c.url)]);
      for (const p of pages1) for (const l of p.links) if (!seen.has(l.url)) { seen.add(l.url); cands.push({ url: l.url, text: l.text, tier: 2 }); }
      sel = selectLinks(cands, rootInfo);
    }
    await learn(sel.kept.filter((k) => k.tier === 2));

    const kept = sel.kept.map((k) => (refs.has(k.url) ? { ...k, ref: refs.get(k.url)! } : k));
    if (kept.length || sel.dropped.length) await write(root, u, { ...rootWeb, links_found: cands.length, links_kept: kept.length }, { links: { kept, dropped: sel.dropped } }); // the final table with the LK- codes
    const text = linkReceiptText({ ref: rootW.ref, title: u.title, host: hostOf(url), readAt: readStamp(now(), tz()), about: u.about, kept, dropped: sel.dropped, failed });
    log.info({ url, ref: rootW.ref, tavily: ctx.tavily, depth: job.depth, found: cands.length, kept: kept.length, learned: refs.size, failed }, "Học link xong");
    return { status: "done", ref: rootW.ref, title: u.title, text, kept: kept.length, dropped: sel.dropped.length, pages: 1 + refs.size };
  } catch (err) {
    log.warn({ url, err: err instanceof Error ? err.message.slice(0, 200) : String(err) }, "Học link lỗi");
    return { status: "failed", code: "link_learn_error", text: linkFailText(url), kept: 0, dropped: 0, pages: 0 };
  }
}
