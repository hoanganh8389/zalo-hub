/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-11-22 07:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C2 (site-crawl@1, doc 21 §4.4) — new file: who runs the website jobs.
//   the 5-minute beat (entry-meta-sweep) calls sweepSiteCrawl ⇒ each Kho (tenant × owner of a number) ⇒ its website rows (journal.find common.link,
//   meta_status pending, card.web_kind site) ⇒ ONE step each (stepSiteCrawl). While any job is running, a 60-second beat of its own keeps stepping;
//   it stops by itself when no job runs. One step at a time in the process (a batch reads 10 pages). Switch: SITE_CRAWL=off (and LINK_LEARN=off) in the env.
import type { HubMcpResult } from "../brain-core/mcp/hub-mcp-client.js";
import { callSiteTool, type SiteToolScope } from "../brain-core/mcp/site-tools.js";
import { interpretMcpResult } from "../agent/tools/mcp-result.js";
import { callJournal } from "../brain-api/call.js";
import { JOURNAL_TOOL, type BrainCall } from "../brain-api/types.js";
import type { AccountConfig } from "../config/account-store.js";
import { khoPrincipalsOf, listKhoAccounts, unsweptTenantsOf, type KhoAccount } from "../brain-api/kho-principals.js"; // [2026-12-07 10:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q2 — a site without a Zalo number learns through its web home
import { createLogger } from "../shared/logger.js";
import { siteAckText } from "./link-intake.js";
import { linkLearnOn } from "./link-learn-sweep.js";
import { notifySiteDone, sitePath, siteJobOf, stepSiteCrawl, type CrawlDeps, type SiteJob } from "./site-crawl.js";

const log = createLogger("site-crawl");
export const SITE_TICK_MS = 60_000;
const RUNNING = new Set(["queued", "mapping", "reading"]);

export function siteCrawlOn(): boolean {
  return linkLearnOn() && (process.env.SITE_CRAWL ?? "").trim().toLowerCase() !== "off";
}

export type SiteSweepDeps = {
  accounts?: () => Promise<readonly (Pick<AccountConfig, "id" | "tenantId" | "ownerUserId" | "ownerAgent"> & { enabled?: boolean })[]>;
  call?: BrainCall;
  crawl?: CrawlDeps;
  step?: typeof stepSiteCrawl;
};

// [2026-11-23 11:18 AM Johnny Chu - Chu Hoàng Anh] HOTFIX-SITE-CRAWL-VIEW — what the last beat saw, for the dashboard "Học website" (in memory; a restart empties it until the next beat ≤ 30 s).
//   One line per Kho scanned, plus the tenants whose numbers have NO owner (no principal hash / owner user) — their Kho is never scanned, so a job queued there waits forever.
export type SiteSweepKho = { tenantId: number; accountId: string; owner: string; ok: boolean; code?: string; jobs: { ref: string; host: string; state: string; stored: number; kept: number; limit: number; found: number; updated_at: string; waiting: boolean; want?: string }[] };
export type SiteSweepStatus = { on: boolean; at: string | null; ms: number; beat60: boolean; running: number; accounts: number; kho: SiteSweepKho[]; unowned: { tenantId: number; accounts: string[] }[]; error?: string };
let last: SiteSweepStatus = { on: false, at: null, ms: 0, beat60: false, running: 0, accounts: 0, kho: [], unowned: [] };
export function siteCrawlStatus(): SiteSweepStatus {
  return { ...last, on: siteCrawlOn(), beat60: !!timer };
}

let unownedLoggedAt = 0; // one line / 30 min, the 60-second beat would repeat it
let sweeping = false;
let timer: ReturnType<typeof setInterval> | null = null;

const ACTIVE = new Set(["mapping", "mapped", "reading", "paused"]);
/**
 * [2026-11-22 08:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C5 (chủ 22/11: dca.com.vn chờ super-mro.com) — the jobs of ONE Kho that may step this beat:
 * the running one (mapping / mapped / reading / paused), else the OLDEST queued one; every job that is not queued (done + AI pass, a cancel) steps too;
 * a queued job with a pending cancel always steps (so it can be cancelled while it waits). Pure.
 */
export function runnableOf(jobs: readonly SiteJob[]): Set<number> {
  const out = new Set<number>();
  const active = jobs.find((j) => ACTIVE.has(j.crawl.state));
  const queued = jobs.filter((j) => j.crawl.state === "queued").sort((a, b) => a.entryId - b.entryId);
  for (const j of jobs) {
    if (j.crawl.state !== "queued") out.add(j.entryId);
    else if (j.want?.do === "cancel" && j.want.at > (j.crawl.want_seen ?? "")) out.add(j.entryId);
  }
  if (!active && queued[0]) out.add(queued[0].entryId);
  return out;
}

/** one beat over every Kho. Returns how many jobs are still running (0 ⇒ the 60-second beat stops; -1 ⇒ the previous beat is still busy). Never throws. */
export async function sweepSiteCrawl(deps: SiteSweepDeps = {}): Promise<number> {
  if (!siteCrawlOn()) return 0;
  if (sweeping) return -1;
  sweeping = true;
  let running = 0;
  const t0 = Date.now();
  const kho: SiteSweepKho[] = [];
  const unowned = new Map<number, string[]>();
  let error: string | undefined;
  let nAcc = 0;
  try {
    const accounts = (await (deps.accounts ?? listKhoAccounts)().catch(() => [])) as readonly KhoAccount[];
    nAcc = accounts.length;
    // [2026-12-07 10:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q2 — numbers with an owner as before; a tenant with none goes through its web home (site owner's Kho). Still nothing ⇒ listed as unowned (HOTFIX-SITE-CRAWL-VIEW)
    const principals = khoPrincipalsOf(accounts);
    for (const [t, ids] of unsweptTenantsOf(accounts, principals)) unowned.set(t, ids);
    for (const p of principals) {
      const acc = { id: p.accountId, tenantId: p.tenantId };
      const hash = p.principalHash;
      const owner = p.ownerKey;
      const scope: SiteToolScope = { keyId: acc.tenantId, accountId: acc.id, principalHash: hash, turnId: `scs-${acc.tenantId}-${Date.now().toString(36)}` };
      const r = await callJournal(scope, "find", JOURNAL_TOOL.find, { kind: "common.link", meta_status: "pending", limit: 20 }, { readOnly: true, ...(deps.call ? { call: deps.call } : {}) }).catch(() => null);
      // [2026-11-22 07:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C2 — a refused find and a found website job each leave one line (a silent beat could not be told from a beat that never ran)
      if (!r?.ok || !Array.isArray(r.data.items)) {
        log.warn({ tenant: acc.tenantId, code: r && !r.ok ? r.code : "no_answer" }, "Học website: site không trả danh sách việc");
        kho.push({ tenantId: acc.tenantId, accountId: acc.id, owner, ok: false, code: r && !r.ok ? String(r.code ?? "error") : "no_answer", jobs: [] });
        continue;
      }
      const sites = (r.data.items as Record<string, unknown>[]).map((row) => siteJobOf(row as never)).filter((j): j is NonNullable<typeof j> => !!j);
      if (sites.length) log.info({ tenant: acc.tenantId, jobs: sites.map((j) => `${j.ref}:${j.crawl.state}`) }, "Học website: tìm thấy việc");
      const allowed = runnableOf(sites);
      kho.push({ tenantId: acc.tenantId, accountId: acc.id, owner, ok: true, jobs: sites.map((j) => ({ ref: j.ref, host: j.host, state: j.crawl.state, stored: j.crawl.stored ?? 0, kept: j.crawl.kept ?? 0, limit: j.crawl.limit ?? 200, found: j.crawl.found ?? 0, updated_at: j.crawl.updated_at ?? "", waiting: !allowed.has(j.entryId), ...(j.want && j.want.at > (j.crawl.want_seen ?? "") ? { want: j.want.do } : {}) })) });
      for (const job of sites) {
        if (!allowed.has(job.entryId)) { running++; continue; } // PHASE-0.153 S153-C5 — waits in the queue (still counts: the 60-second beat keeps going)
        const state = await (deps.step ?? stepSiteCrawl)(job, { ...scope, turnId: `sc-${job.entryId}-${Date.now().toString(36)}` }, { accountId: acc.id, ownerKey: `${acc.tenantId}|${owner}` }, deps.crawl ?? {});
        if (RUNNING.has(state) || (job.want && job.want.at > (job.crawl.want_seen ?? ""))) running++;
      }
    }
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
    log.warn({ err: error }, "Vòng học website lỗi");
  } finally {
    sweeping = false;
  }
  last = { on: true, at: new Date().toISOString(), ms: Date.now() - t0, beat60: !!timer, running, accounts: nAcc, kho, unowned: [...unowned].map(([tenantId, ids]) => ({ tenantId, accounts: ids })), ...(error ? { error } : {}) };
  if (unowned.size && Date.now() - unownedLoggedAt > 30 * 60_000 && (unownedLoggedAt = Date.now())) log.info({ tenants: [...unowned.keys()] }, "Học website: tenant chưa có số của chủ — Kho không được quét");
  if (running && !timer) {
    timer = setInterval(() => {
      void sweepSiteCrawl(deps).then((n) => {
        if (n === 0 && timer) {
          clearInterval(timer);
          timer = null;
        }
      });
    }, SITE_TICK_MS);
    timer.unref?.();
    log.info({ running }, "Học website: bật nhịp 60 giây");
  }
  return running;
}

export type SiteStartJob = { scope: SiteToolScope; host: string; url: string; folder: string };
export type SiteStartDeps = { call?: (scope: SiteToolScope, name: string, args: Record<string, unknown>, o: { readOnly: boolean }) => Promise<HubMcpResult>; find?: BrainCall; sweep?: () => Promise<number>; now?: () => Date };

/**
 * [2026-11-22 07:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C4 (doc 21 §4.4, cửa B) — a website job asked on Zalo: the SAME waiting note + meta the dialog's
 * POST /crawl writes (the cell has no REST door of the person; it writes through vault.write + journal.meta.set as the owner), one busy job per person (Q153-C1),
 * then one beat right away. `notify` gets the result sentence when the job ends. Never throws; the outcome is said back on Zalo by the caller / notify.
 */
// [2026-11-22 08:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C4 (ảnh chủ 20:08: "đang học super-mro…" rồi lại "Em đã nhận việc học dca.com.vn") — the start no longer
// says busy / refused in the chat itself: it RETURNS the sentence, the caller awaits it and sends exactly one reply (acceptance OR the reason it was not queued)
export type SiteStartOutcome = { out: "queued" | "busy" | "off" | "failed"; text: string };
export async function bizcityStartSiteCrawl(job: SiteStartJob, notify: (text: string) => Promise<boolean>, d: SiteStartDeps = {}): Promise<SiteStartOutcome> {
  if (!siteCrawlOn()) return { out: "off", text: "Học cả website đang tắt ở máy chủ trợ lý, em chưa làm được việc này." };
  const call = d.call ?? ((s, n, a, o) => callSiteTool(s, n, a, o));
  let seq = 0;
  const tool = async (name: string, args: Record<string, unknown>, readOnly = false) => interpretMcpResult(await call({ ...job.scope, turnId: `${job.scope.turnId}-${++seq}` }, name, args, { readOnly }).catch(() => ({ ok: false, kind: "network", status: 0, code: "transport_error", message: "" }) as HubMcpResult));
  const busy = await callJournal(job.scope, "find", JOURNAL_TOOL.find, { kind: "common.link", meta_status: "pending", limit: 20 }, { readOnly: true, ...(d.find ? { call: d.find } : {}) }).catch(() => null);
  // [2026-11-22 08:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C5 (chủ 22/11) — another website no longer refuses: the new one QUEUES behind it (one runs at a time);
  // only the same website twice is refused
  const live = busy?.ok && Array.isArray(busy.data.items) ? (busy.data.items as Record<string, unknown>[]).map((r) => siteJobOf(r as never)).filter((j): j is SiteJob => !!j && ["queued", "mapping", "mapped", "reading", "paused"].includes(j.crawl.state)) : [];
  const same = live.find((j) => j.host === job.host);
  if (same) {
    return { out: "busy", text: `Em đang học (hoặc đã xếp) website ${job.host} rồi (${same.crawl.stored ?? 0}/${same.crawl.kept ?? same.crawl.limit ?? 200} trang). Xong em báo Boss ngay.` };
  }
  const ahead = live.find((j) => j.crawl.state !== "queued") ?? null;
  const waiting = live.filter((j) => j.crawl.state === "queued").length;
  const now = (d.now ?? (() => new Date()))().toISOString().replace(/\.\d+Z$/, "Z");
  const w = await tool("vault.write", {
    title: `Website ${job.host}`, path: sitePath(job.host), folder: job.folder,
    markdown: `> Nguồn: <${job.url}>\n\nTrợ lý đang chờ lập sơ đồ website này để học tối đa 200 trang (Lập sơ đồ · Đọc trang · Vào kho).\n`,
    link: { url: job.url, from: "zalo", status: "pending", depth: 0, kind: "site" },
  });
  const entryId = w.kind === "ok" ? Number(w.data.entry_id ?? 0) : 0;
  if (!(entryId > 0)) {
    log.warn({ host: job.host, code: w.kind !== "ok" ? w.code : "no_entry_id" }, "Học website (Zalo): site không ghi được ghi chú chờ");
    return { out: "failed", text: `Em chưa xếp được việc học ${job.host} (website chưa nhận lệnh ghi). Boss thử lại sau ít phút, hoặc dán link ở Kho tri thức › Thêm vào kho › Cả website nhé.` };
  }
  const presets = ["/dang-nhap", "/dang-ky", "/login", "/register", "/tai-khoan", "/my-account", "/wp-login.php", "/wp-admin", "/gio-hang", "/cart", "/checkout", "/thanh-toan", "/tag", "/page", "/author", "/search", "/tim-kiem"];
  const m = await tool("journal.meta.set", { entry_id: entryId, meta: { status: "pending", crawl: { state: "queued", scope: { host: job.host, subdomains: false, exclude: presets.slice(0, 20) }, limit: 200, run: 1, preview: false, updated_at: now, want_seen: now } }, source: "cell_auto" });
  if (m.kind !== "ok") {
    log.warn({ host: job.host, code: m.code }, "Học website (Zalo): site không nhận tiến trình");
    return { out: "failed", text: `Em chưa xếp được việc học ${job.host}. Boss thử lại sau ít phút nhé.` };
  }
  notifySiteDone(entryId, notify);
  log.info({ host: job.host, entryId, after: ahead?.host ?? "", waiting }, "Học website (Zalo): đã xếp việc");
  setTimeout(() => { void (d.sweep ?? (() => sweepSiteCrawl()))().catch(() => 0); }, 1000).unref?.();
  if (ahead || waiting) {
    const behind = ahead ? `${ahead.host} (đang ${ahead.crawl.stored ?? 0}/${ahead.crawl.kept ?? ahead.crawl.limit ?? 200} trang)` : "website đang chờ trước";
    return { out: "queued", text: `📥 Em đã xếp việc học website ${job.host} (tối đa 200 trang) vào hàng chờ, thứ ${waiting + 1}, sau ${behind}. Học xong việc trước em tự học tiếp và báo Boss. Hàng chờ hiện ở Kho tri thức › 00 Home.` };
  }
  return { out: "queued", text: siteAckText(job.url) };
}

/** test seam */
export function resetSiteCrawlSweepForTest(): void {
  if (timer) clearInterval(timer);
  timer = null;
  sweeping = false;
  last = { on: false, at: null, ms: 0, beat60: false, running: 0, accounts: 0, kho: [], unowned: [] };
}
