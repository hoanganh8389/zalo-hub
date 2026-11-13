/**
 * Bizcity Central Brain - phụ thuộc THẬT của bộ chạy "video từ ảnh": giao về chat chủ, lên web, đo usage, khởi động (PHASE-0.110 S110-B7/B9, doc 30 §1).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 *
 * Khuôn của `harness/harness-deliver.ts`: gửi về ĐÚNG UID chủ tài khoản bằng `deliverProactively` (qua `thread-run-chain`, đếm trần proactive), idempotent theo
 * job (`claimOutbound("pv:<job_id>")` ⇒ cell chạy lại giữa chừng không gửi file hai lần), tin gửi vào lịch sử hội thoại như tin bot thường.
 * Không PII vào log (jobId + tenantId). Không bao giờ ném ra ngoài `sendText`/`meter`; `sendFile` NÉM để runner thử lại.
 */
// [2026-10-14 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B7 — new file.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ThreadType } from "zca-js";
import { guiFileKemCaption } from "../agent/tools/send-attachment-with-caption.js";
import { identityOfTurn, setUsageIdentity, withUsageScope } from "../brain-core/ledger/usage-identity.js";
import { recordToolUsage, type ToolUsageInput } from "../brain-core/usage/tool-usage.js";
import { dataDir, env } from "../config/env.js";
import { getAccount } from "../config/account-store.js";
import { appendMessage } from "../conversation/history-store.js";
import { deliverProactively } from "../scheduler/proactive-send-queue.js";
import { createLogger } from "../shared/logger.js";
import { startDailyTask } from "../shared/daily-task-schedule.js";
import { getTenant } from "../tenant/tenant-store.js";
import { createMoneyPrinterClient, photoVideoEnabled } from "../video/moneyprinter-client.js";
import { claimOutbound, completeOutbound, failOutbound } from "../wp-surface/outbound-idempotency-store.js";
import { wpRuntime } from "../wp-surface/runtime.js";
import { dinhDangNeuBat } from "../zalo/prepare-outgoing-text.js";
import { sendScheduledReplyInParts } from "../zalo/send-reply-in-parts.js";
import { OpsError, opsFetch } from "../llm-gateway/ops/common.js";
import { PIAPI_VIDEO_MODELS, buildPiapiVideoBody, piapiCreate, piapiGet, piapiReady, piapiUploadEphemeral } from "../llm-gateway/ops/piapi-client.js";
import { resolveMediaPath } from "./photo-video-images.js";
import { measureOf } from "./photo-video-measure.js";
import { MOTION_PROMPT, type MotionDeps } from "./photo-video-motion.js";
import { syncVideoToWeb, videoLinkOf } from "./photo-video-event.js";
import { photoVideoTick, DEFAULT_RUNNER_CONFIG, type PhotoVideoDeps } from "./photo-video-runner.js";
import { pruneOldPhotoVideoJobs, wakePhotoVideoJobsAfterRestart, type PhotoVideoJob } from "./photo-video-store.js";

const log = createLogger("photo-video");

const logFields = (j: PhotoVideoJob) => ({ jobId: j.jobId, tenantId: j.tenantId });
const hashOf = (s: string): string => createHash("sha256").update(s).digest("hex");

/** Tên file video gửi người dùng: ASCII an toàn từ tiêu đề (Zalo hiển thị tên file) */
export function videoFileName(subject: string, jobId: string): string {
  const slug = subject
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `${slug || "video"}-${jobId.slice(-6)}.mp4`;
}

/** Chủ của số + phiên Zalo đang chạy; null (kèm lý do) khi không gửi được */
async function ownerTarget(job: PhotoVideoJob): Promise<{ acc: NonNullable<Awaited<ReturnType<typeof getAccount>>>; ownerUid: string; api: NonNullable<ReturnType<ReturnType<typeof wpRuntime>["getRunningAccountApi"]>> } | { reason: string }> {
  const acc = await getAccount(job.accountId);
  const ownerUid = (acc?.ownerUserId ?? "").trim();
  if (!acc || !ownerUid) return { reason: "no_owner_uid" };
  const api = wpRuntime().getRunningAccountApi(acc.id);
  if (!api) return { reason: "account_offline" };
  return { acc, ownerUid, api };
}

/** Gửi file video về chat chủ. Idempotent theo job; NÉM khi lỗi gửi để runner thử lại (hoặc rơi sang link nếu lỗi về cỡ). */
export async function sendVideoToOwner(job: PhotoVideoJob, filePath: string, caption: string): Promise<void> {
  const t = await ownerTarget(job);
  if ("reason" in t) throw new Error(`photo_video_send_${t.reason}`);
  const claim = await claimOutbound(job.tenantId, t.acc.id, `pv:${job.jobId}`, hashOf(`file:${job.outputBytes}`));
  if (claim.status === "replayed") return; // đã gửi (cell chạy lại giữa chừng)
  if (claim.status !== "claimed") throw new Error("photo_video_send_in_progress");
  const threadKey = `${t.acc.id}:${t.ownerUid}`;
  try {
    await deliverProactively(threadKey, async () => {
      await guiFileKemCaption(t.api, threadKey, t.ownerUid, ThreadType.User, filePath, caption);
    });
    await appendMessage(t.acc.id, t.ownerUid, { role: "assistant", content: `[Đã gửi video ${path.basename(filePath)}] ${caption}`.slice(0, 1000) }).catch(() => undefined);
    await completeOutbound(claim.id, { ok: true, job_id: job.jobId, via: "file", bytes: job.outputBytes });
  } catch (err) {
    await failOutbound(claim.id);
    log.warn({ ...logFields(job), err: String((err as Error)?.message ?? err).slice(0, 120) }, "gửi video về chat chủ lỗi");
    throw err;
  }
}

/** Gửi một tin chữ về chat chủ (best-effort, không ném). Cùng nội dung một lần cho mỗi job (claim theo hash chữ). */
export async function sendTextToOwner(job: PhotoVideoJob, text: string): Promise<void> {
  try {
    const t = await ownerTarget(job);
    if ("reason" in t) {
      log.warn({ ...logFields(job), reason: t.reason }, "không gửi được tin cho chủ");
      return;
    }
    const claim = await claimOutbound(job.tenantId, t.acc.id, `pv-msg:${job.jobId}:${hashOf(text).slice(0, 16)}`, hashOf(text));
    if (claim.status !== "claimed") return;
    const threadKey = `${t.acc.id}:${t.ownerUid}`;
    try {
      const sent = await deliverProactively(threadKey, async () => {
        const { text: body, styles } = dinhDangNeuBat(text);
        const s = await sendScheduledReplyInParts({ api: t.api, threadKey, threadId: t.ownerUid, threadType: ThreadType.User }, body, styles);
        if (s.deliveredText) await appendMessage(t.acc.id, t.ownerUid, { role: "assistant", content: s.deliveredText }).catch(() => undefined);
        return s;
      });
      if (sent.deliveredText) await completeOutbound(claim.id, { ok: true, job_id: job.jobId, via: "text" });
      else await failOutbound(claim.id);
    } catch (err) {
      await failOutbound(claim.id);
      log.warn({ ...logFields(job), err: String((err as Error)?.message ?? err).slice(0, 120) }, "gửi tin chữ cho chủ lỗi");
    }
  } catch (err) {
    log.warn({ ...logFields(job), err: String((err as Error)?.message ?? err).slice(0, 120) }, "gửi tin chữ cho chủ lỗi (ngoài)");
  }
}

/**
 * [2026-10-15 03:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 (kiểm sổ cái): việc chạy NỀN không nằm trong phạm vi usage của một lượt ⇒ trước đây hàng sổ rơi về danh tính `system` (không user, không thread, surface `system`).
 * Việc video do CHỦ số Zalo ra lệnh ⇒ ghi đúng trục danh tính: platform zalo_personal · kênh `zp:<số>` · thread = chat riêng của chủ · vai owner (user_hash của việc) · surface zalo. Không ném.
 */
export async function recordPhotoVideoUsage(job: PhotoVideoJob, u: ToolUsageInput): Promise<void> {
  let threadId: string | null = null;
  try {
    threadId = ((await getAccount(job.accountId))?.ownerUserId ?? "").trim() || null;
  } catch {
    /* không có thread cũng ghi được */
  }
  await withUsageScope(async () => {
    setUsageIdentity(identityOfTurn({ platform: "zalo_personal", channelRef: `zp:${job.accountId}`, threadId, role: "owner", userHash: job.userHash, surface: "zalo" }));
    await recordToolUsage(u);
  });
}

/** Sổ usage khi ĐÃ GIAO (một việc = một đơn vị `task`, Hub tính theo hạn mức `create_video`). Không ném. */
export async function meterPhotoVideo(job: PhotoVideoJob, now = Date.now()): Promise<void> {
  try {
    const started = Date.parse(job.startedAt ?? job.createdAt);
    await recordPhotoVideoUsage(job, {
      tenantId: job.tenantId,
      accountId: job.accountId,
      callId: job.jobId,
      tool: "create_photo_video",
      provider: "moneyprinter",
      model: "local",
      unit: "task",
      units: 1,
      providerCostUsd: null,
      latencyMs: Number.isFinite(started) ? Math.max(0, now - started) : 0,
      ok: true,
      measure: measureOf(job),
    });
  } catch (err) {
    log.warn({ ...logFields(job), err: String((err as Error)?.message ?? err).slice(0, 100) }, "ghi usage create_photo_video lỗi");
  }
}

/**
 * [2026-10-15 02:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B6: ghi sổ MỘT đoạn chuyển động AI (unit `segment` = 5 s) ngay khi PiAPI nhận việc. callId theo job + đoạn ⇒ ghi lại không tính hai lần.
 * Cùng tool `create_photo_video` ⇒ cùng hạn mức `create_video` của gói; event `tool_usage` về Hub là sổ cái để Hub tính tiền / quyết hoàn. Không ném.
 */
export async function meterMotionClip(job: PhotoVideoJob, clip: { idx: number; seconds: number }, now = Date.now()): Promise<void> {
  try {
    await recordPhotoVideoUsage(job, {
      tenantId: job.tenantId,
      accountId: job.accountId,
      callId: hashOf(`${job.jobId}:motion:${clip.idx}`).slice(0, 16),
      tool: "create_photo_video_motion", // tên riêng: Hub tính tiền theo đoạn (create_photo_video_motion/segment) mà KHÔNG đếm thêm vào hạn mức create_video của gói
      provider: "piapi",
      model: job.params.motion?.model ?? "",
      unit: "segment",
      units: clip.seconds / 5,
      providerCostUsd: null,
      latencyMs: Math.max(0, now - Date.parse(job.createdAt) || 0),
      ok: true,
    });
  } catch (err) {
    log.warn({ ...logFields(job), err: String((err as Error)?.message ?? err).slice(0, 100) }, "ghi usage đoạn chuyển động AI lỗi");
  }
}

/** Tải một MP4 (https) về đĩa, dừng và xoá khi quá `maxBytes`. NÉM khi lỗi. */
export async function downloadClip(url: string, dest: string, maxBytes: number): Promise<number> {
  if (!url.toLowerCase().startsWith("https://")) throw new OpsError(502, "provider_error", "url đoạn video không hợp lệ");
  const res = await opsFetch()(url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok || !res.body) throw new OpsError(502, "provider_error", `tải đoạn video HTTP ${res.status}`);
  await fs.promises.mkdir(path.dirname(dest), { recursive: true });
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    total += chunk.byteLength;
    if (total > maxBytes) throw new OpsError(502, "provider_error", "đoạn video quá lớn");
    chunks.push(Buffer.from(chunk));
  }
  await fs.promises.writeFile(dest, Buffer.concat(chunks));
  return total;
}

export function realMotionDeps(): MotionDeps {
  return {
    ready: () => piapiReady(),
    now: () => Date.now(),
    resolveImage: (rel) => resolveMediaPath(rel),
    uploadImage: async (abs) => piapiUploadEphemeral(path.basename(abs), await fs.promises.readFile(abs)),
    create: (body) => piapiCreate(body),
    get: (id) => piapiGet(id),
    download: downloadClip,
    clipPath: (jobId, idx) => path.join(dataDir, "tmp", "photo-video", `${jobId}-m${idx}.mp4`),
    meter: (job, clip) => meterMotionClip(job, clip),
    buildBody: (model, imageUrl, seconds) => {
      if (!PIAPI_VIDEO_MODELS[model]) throw new OpsError(422, "unknown_model", "model chuyển động không hỗ trợ");
      return buildPiapiVideoBody({ prompt: MOTION_PROMPT, model, image_url: imageUrl, duration: seconds });
    },
  };
}

export function realPhotoVideoDeps(): PhotoVideoDeps {
  return {
    client: createMoneyPrinterClient(),
    now: () => Date.now(),
    cfg: { ...DEFAULT_RUNNER_CONFIG, timeoutMs: env.PHOTO_VIDEO_TIMEOUT_MS, zaloMaxBytes: env.PHOTO_VIDEO_ZALO_MAX_BYTES },
    resolveImage: (rel) => resolveMediaPath(rel),
    tmpPath: (id) => path.join(dataDir, "tmp", "photo-video", `${id}.mp4`),
    rmFile: (p) => fs.promises.rm(p, { force: true }),
    sync: (job, filePath) =>
      syncVideoToWeb({ tenantId: job.tenantId, accountId: job.accountId, userHash: job.userHash, traceId: job.traceId, jobId: job.jobId, filePath, fileName: videoFileName(job.subject, job.jobId), bytes: job.outputBytes }),
    siteLink: async (job, mediaId) => videoLinkOf((await getTenant(job.tenantId))?.callbackUrl ?? "", mediaId),
    sendFile: sendVideoToOwner,
    sendText: sendTextToOwner,
    meter: (job) => meterPhotoVideo(job),
    motion: realMotionDeps(),
  };
}

let started = false;

/** Khởi động nhịp nền (5 s) + dọn dòng việc cũ mỗi ngày. Tắt (`PHOTO_VIDEO_ENABLED=off`/thiếu khoá ở chế độ auto) ⇒ không làm gì. Gọi nhiều lần an toàn. */
export function startPhotoVideoRunner(): void {
  if (started || !photoVideoEnabled()) return;
  started = true;
  const deps = realPhotoVideoDeps();
  void wakePhotoVideoJobsAfterRestart().catch(() => undefined);
  const timer = setInterval(() => void photoVideoTick(deps), DEFAULT_RUNNER_CONFIG.pollMs);
  timer.unref();
  startDailyTask("photo-video-prune", () => void pruneOldPhotoVideoJobs(env.PHOTO_VIDEO_KEEP_DAYS).catch(() => undefined));
  log.info("bộ chạy video từ ảnh đã bật (MoneyPrinter)");
}
