/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 09:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B11 (AC-5, D127-5, doc 53 §3.3, hợp đồng session-compact@1) — new file.
//
// Nén phiên TRƯỚC thành một khối XML ≤ 1 200 ký tự, dựng bằng MÃ (không thêm lời gọi model — AC-11 đơn giản trước):
//   <muc_tieu>  = bản tóm tắt cuộn của thread (threads.summary, do thread-summarizer viết, ĐỌC TRƯỚC khi startNewSession xoá nó)
//   <da_lam>    = việc nền của chat trong 7 ngày: trạng thái + mục tiêu + mã việc
//   <tep>       = tệp chủ gửi / cell làm trong chat (tên)
//   <con_mo>    = câu hỏi của việc nền chưa được trả lời
// Mã tham chiếu (job id, tên tệp) không bao giờ bị cắt: cắt <muc_tieu> trước, rồi <da_lam> cũ nhất. Lưu `threads.compact_xml` (migration 059);
// planner + lớp ý định đọc nó làm <ngu_canh_phien> cho yêu cầu kế tiếp ("làm tiếp cái file hôm qua"). Persona chat vẫn dùng threads.summary như cũ.
import { getDb } from "../db/index.js";
import { env } from "../config/env.js";
import { createLogger } from "../shared/logger.js";

const log = createLogger("session-compact");

export const SESSION_COMPACT_CONTRACT = "session-compact@1.0.0";
export const SESSION_COMPACT_MAX = 1200;

const esc = (s: string): string => s.replace(/</g, "‹").replace(/>/g, "›");
const one = (s: string, n: number): string => {
  const t = s.replace(/\s+/g, " ").replace(/(?:\+?84|0)(?:[\s.-]?\d){8,10}/g, "***").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

export type CompactInput = {
  from: string | null;
  to: string;
  messages: number;
  summary: string;
  jobs: { job_id: string; status: string; goal: string }[];
  files: string[];
  open: string[];
};

/** pure: the XML block, ≤ SESSION_COMPACT_MAX chars — the summary is cut first, then the oldest jobs; ids and file names are never cut mid-way */
export function compactXml(i: CompactInput): string {
  const build = (summary: string, jobs: CompactInput["jobs"]): string =>
    [
      `<phien_truoc${i.from ? ` tu="${esc(i.from.slice(0, 16))}"` : ""} den="${esc(i.to.slice(0, 16))}" so_tin="${i.messages}">`,
      summary ? `<muc_tieu>${esc(summary)}</muc_tieu>` : "",
      jobs.length ? `<da_lam>\n${jobs.map((j) => `<viec ma="${esc(j.job_id)}" ket_cuc="${esc(j.status)}">${esc(one(j.goal, 120))}</viec>`).join("\n")}\n</da_lam>` : "",
      i.files.length ? `<tep>${esc(i.files.slice(0, 8).join(" · "))}</tep>` : "",
      i.open.length ? `<con_mo>${esc(i.open.slice(0, 3).map((o) => one(o, 160)).join(" | "))}</con_mo>` : "",
      "</phien_truoc>",
    ]
      .filter(Boolean)
      .join("\n");
  let summary = one(i.summary, 600);
  let jobs = i.jobs.slice(0, 6); // newest first
  let x = build(summary, jobs);
  while (x.length > SESSION_COMPACT_MAX && summary.length > 0) {
    summary = summary.length > 80 ? `${summary.slice(0, summary.length - 80).trimEnd()}…` : "";
    x = build(summary, jobs);
  }
  while (x.length > SESSION_COMPACT_MAX && jobs.length > 0) {
    jobs = jobs.slice(0, -1);
    x = build(summary, jobs);
  }
  return x.slice(0, SESSION_COMPACT_MAX);
}

/** gather the facts of the session that is ending (call BEFORE startNewSession — it clears threads.summary) */
export async function collectSessionFacts(tenantId: number, accountId: string, threadId: string, nowIso = new Date().toISOString()): Promise<CompactInput> {
  const db = getDb();
  const t = await db.get<{ summary: string }>("SELECT summary FROM threads WHERE account_id = ? AND thread_id = ?", [accountId, threadId]);
  const n = await db.get<{ n: number; first: string | null }>("SELECT COUNT(*) AS n, MIN(created_at) AS first FROM messages WHERE account_id = ? AND thread_id = ?", [accountId, threadId]);
  const since = new Date(Date.parse(nowIso) - 7 * 86_400_000).toISOString();
  const rows = tenantId > 0 ? await db.all<{ job_id: string; status: string; contract_json: string; output_json?: string | null }>("SELECT job_id, status, contract_json FROM assistant_jobs WHERE tenant_id = ? AND skill_id LIKE 'plan:%' AND created_at > ? ORDER BY created_at DESC LIMIT 30", [tenantId, since]) : [];
  const jobs: CompactInput["jobs"] = [];
  const files: string[] = [];
  const open: string[] = [];
  for (const r of rows) {
    try {
      const c = JSON.parse(r.contract_json) as { origin?: { account_id?: string }; inputs?: { thread_id?: string; plan?: { goal?: string } } };
      if (String(c.origin?.account_id ?? "") !== accountId || String(c.inputs?.thread_id ?? "") !== threadId) continue;
      jobs.push({ job_id: r.job_id, status: r.status, goal: String(c.inputs?.plan?.goal ?? "") });
      const steps = await db.all<{ output_json: string | null }>("SELECT output_json FROM assistant_job_steps WHERE job_id = ?", [r.job_id]);
      for (const s of steps) {
        if (!s.output_json) continue;
        const ck = JSON.parse(s.output_json) as { output?: { artifact?: { title?: string; version?: number | null } | null }; gate?: { question?: string; resolved?: unknown } };
        const a = ck.output?.artifact;
        if (a?.title && files.length < 8) files.push(`${a.title}${a.version ? ` (v${a.version})` : ""}`);
        if (ck.gate?.question && !ck.gate.resolved) open.push(ck.gate.question);
      }
    } catch {
      /* unreadable row: skip */
    }
  }
  return { from: n?.first ?? null, to: nowIso, messages: Number(n?.n ?? 0), summary: t?.summary ?? "", jobs, files: [...new Set(files)], open };
}

/** build + store the compact of the ending session; returns the XML (empty when the session had nothing worth carrying). Never throws. */
export async function compactSession(tenantId: number, accountId: string, threadId: string, nowIso = new Date().toISOString()): Promise<string> {
  try {
    const f = await collectSessionFacts(tenantId, accountId, threadId, nowIso);
    if (!f.summary && f.jobs.length === 0 && f.files.length === 0) return "";
    const xml = compactXml(f);
    await getDb().run("UPDATE threads SET compact_xml = ?, compact_at = ? WHERE account_id = ? AND thread_id = ?", [xml, nowIso, accountId, threadId]);
    return xml;
  } catch (err) {
    log.warn({ accountId, err: err instanceof Error ? err.message.slice(0, 160) : String(err) }, "Không nén được phiên trước (bỏ qua)");
    return "";
  }
}

/** the stored compact of the previous session (≤ 7 days old), or null */
export async function readSessionCompact(accountId: string, threadId: string, nowMs = Date.now()): Promise<string | null> {
  // [2026-11-15 08:17 PM Johnny Chu - Chu Hoàng Anh] owner 15/11: no session resume while SESSION_ROLLOVER is off (a compact written before stays unread)
  if (env.SESSION_ROLLOVER !== true) return null;
  try {
    const r = await getDb().get<{ compact_xml: string | null; compact_at: string | null }>("SELECT compact_xml, compact_at FROM threads WHERE account_id = ? AND thread_id = ?", [accountId, threadId]);
    if (!r?.compact_xml || !r.compact_at || nowMs - Date.parse(r.compact_at) > 7 * 86_400_000) return null;
    return r.compact_xml;
  } catch {
    return null; // before migration 059
  }
}

/** a stored compact is well formed: one <phien_truoc> block, ≤ SESSION_COMPACT_MAX chars */
export function isSessionCompact(x: string): boolean {
  return x.length <= SESSION_COMPACT_MAX && /^<phien_truoc[ >]/.test(x) && x.endsWith("</phien_truoc>");
}
