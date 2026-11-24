// @axis twin-agent-axis@1 surface channel
import { Hono } from "hono";
import { bizcityJobResult } from "../../jobs/ledger-job.js";
import { getJob } from "../../jobs/job-store.js";
import { fail } from "../errors.js";
import type { WpEnv } from "../middleware.js";

/**
 * PHASE-0.117 S117-J3 (read side) — `GET /wp/jobs/:id`: the site reads a Job back (reconcile when it misses an event, 50 §1).
 * Only the Job's OWNER may read it (`x-bizcity-user-ref` must equal owner_user_ref); anyone else gets 404, no existence leak.
 * Answers `job-result@1`: references + hashes, never content.
 */
// [2026-10-17 02:11 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J3

export const jobsRoutes = new Hono<WpEnv>();

jobsRoutes.get("/jobs/:id", async (c) => {
  const id = c.req.param("id");
  if (!/^job_[0-9A-Za-z]{10,40}$/.test(id)) return fail(c, 400, "invalid_param", "job id không hợp lệ.", "");
  const tenantId = c.get("tenant").keyId;
  const ref = (c.req.header("x-bizcity-user-ref") ?? "").trim().toLowerCase();
  const job = await getJob(tenantId, id);
  if (!job || !/^[0-9a-f]{64}$/.test(ref) || job.owner_user_ref !== ref) return fail(c, 404, "job_not_found", "Không có việc này.", "");
  const result = await bizcityJobResult(tenantId, id);
  if (!result) return fail(c, 500, "job_result_invalid", "Không dựng được kết quả việc.", "");
  return c.json({ ok: true, seq: job.event_seq, result });
});
