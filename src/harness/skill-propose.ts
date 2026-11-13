/**
 * Bizcity Central Brain - `candidate_skill` của việc harness ⇒ nháp skill trên website (PHASE-0.101 S101-B11, doc 90 §4, R-BCB-13).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 *
 * Kinh nghiệm về CLIENT, có chủ duyệt (R-BCB-12 (e)): khi một việc `live` xong `done`/`partial` và kết quả có `candidate_skill` hợp lệ,
 * CELL (không phải harness — harness không có tool này, harness-policy) gọi MCP site `skills.propose` với principal của chủ việc.
 * Site chỉ tạo/ghi NHÁP, không bao giờ ghi đè skill đã duyệt (`skill_exists`). Chủ duyệt bằng `skills.set_status` (confirm) hoặc trang
 * 📘 Skill. Mọi lỗi chỉ ghi `harness_events` + log; không chặn bàn giao kết quả. Không gửi body vào log.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B11 — new file.

import { callSiteTool } from "../brain-core/mcp/site-tools.js";
import type { HubMcpResult } from "../brain-core/mcp/hub-mcp-client.js";
import { createLogger } from "../shared/logger.js";
import { addHarnessEvent, getHarnessJob, harnessLogFields, settleHarnessEvent, type HarnessJob } from "./harness-job-store.js";

const log = createLogger("harness-skill-propose");

export const SKILL_PROPOSE_TOOL = "skills.propose";

type Candidate = { name: string; description: string; body_md: string; references?: string[] };

/** Ứng viên hợp lệ từ envelope kết quả (THUẦN); null khi không có / sai dạng / việc không đủ điều kiện. */
export function candidateOf(job: Pick<HarnessJob, "mode" | "status" | "userHash" | "result">): Candidate | null {
  if (job.mode !== "live" || !["done", "partial"].includes(job.status) || !/^[a-f0-9]{64}$/.test(job.userHash || "")) return null;
  const c = (job.result as { candidate_skill?: unknown } | null)?.candidate_skill as Partial<Candidate> | null | undefined;
  if (!c || typeof c !== "object") return null;
  const name = String(c.name ?? "");
  const description = String(c.description ?? "").trim();
  const body = String(c.body_md ?? "");
  if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(name) || description.length < 10 || description.length > 300 || body.length < 20 || body.length > 8192) return null;
  return { name, description, body_md: body, ...(Array.isArray(c.references) ? { references: c.references.slice(0, 10).map(String) } : {}) };
}

/** Tool nhắc trong thân skill (`@nhom.viec`) ⇒ `metadata.bizcity.tools` (THUẦN, ≤ 12). */
export function toolsMentioned(body: string): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(/@([a-z][a-z0-9_]*(?:\.[a-z0-9_]+){1,3})/g)) {
    if (!out.includes(m[1]!)) out.push(m[1]!);
    if (out.length >= 12) break;
  }
  return out;
}

export type SkillProposeDeps = {
  getJob?: typeof getHarnessJob;
  call?: (scope: Parameters<typeof callSiteTool>[0], name: string, args: Record<string, unknown>) => Promise<HubMcpResult>;
  addEvent?: typeof addHarnessEvent;
  settleEvent?: typeof settleHarnessEvent;
};

/** Đề xuất nháp skill của một việc vừa xong. Trả mã kết quả để log/test; không bao giờ ném. */
export async function proposeCandidateSkill(jobId: string, deps: SkillProposeDeps = {}): Promise<"proposed" | "none" | "refused" | "error"> {
  try {
    const job = await (deps.getJob ?? getHarnessJob)(jobId);
    if (!job) return "none";
    const c = candidateOf(job);
    if (!c) return "none";
    const add = deps.addEvent ?? addHarnessEvent;
    const settle = deps.settleEvent ?? settleHarnessEvent;
    const seq = await add(job.jobId, { kind: "mcp_call", tool: SKILL_PROPOSE_TOOL, owner: "cell", args: { name: c.name } });
    const started = Date.now();
    const r = await (deps.call ?? ((s, n, a) => callSiteTool(s, n, a, { readOnly: false, seq })))(
      { keyId: job.tenantId, accountId: job.accountId, principalHash: job.userHash, turnId: job.jobId },
      SKILL_PROPOSE_TOOL,
      { name: c.name, description: c.description, body_md: c.body_md, tools: toolsMentioned(c.body_md), scope: "number", from_job: job.jobId },
    );
    await settle(job.jobId, seq, { durationMs: Date.now() - started, status: r.ok ? "ok" : "error", ...(r.ok ? {} : { errorCode: r.code }) });
    if (!r.ok) {
      log.warn({ ...harnessLogFields(job), code: r.code }, "skills.propose bị từ chối - giữ kết quả, không đề xuất skill");
      return "refused";
    }
    log.info({ ...harnessLogFields(job) }, "đã đề xuất nháp skill");
    return "proposed";
  } catch (err) {
    log.warn({ job: jobId, err: String((err as Error)?.message ?? err).slice(0, 120) }, "đề xuất skill lỗi");
    return "error";
  }
}
