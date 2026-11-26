import { groundingOf } from "../brain-core/memory/grounding.js";
import { zaloChannelPort } from "../agent/channel-port.js";
import type { API } from "zca-js";
import { runAgentTurn, type AgentTurnParams } from "../agent/agent-loop.js";
import { maHttpCua, phanLoaiLoiProvider, tomTatLoiProvider } from "../agent/provider-error-classifier.js";
import { evaluate } from "../brain-core/entitlement/store.js";
import { BrainDeniedError, brainDenyReason } from "../brain-core/llm/errors.js";
import { receivedAtOf, startSpans, type Spans } from "../brain-core/trace/spans.js";
import { saveTurnMeta, traceReplyKind, type TurnMeta } from "../brain-core/trace/turn-meta.js";
import { recordGuruTurn } from "../ops/guru-feedback.js"; // [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL1 — bộ đếm + khen / chê theo Guru
import { bizcitySiteSearchOffered } from "../agent/tools/site-search-gate.js"; // [2026-10-11 11:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G3 fix
import { bizcityLogScenarioMatch } from "../brain-core/trace/scenario-match-log.js";
import { bizcityPersonKeyOf } from "../conversation/memory-ladder-store.js";
import { bizcityAfterTurnPersonTrace, bizcityAfterTurnSummarize } from "../conversation/after-turn.js";
import { recordLlmUsage } from "../brain-core/usage/record.js";
import { partialUsageOfSteps } from "../brain-core/usage/read-usage.js"; // [2026-10-13 06:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B30 (G1)
import type { StepTrace } from "../agent/agent-step-trace.js";
import type { AccountConfig } from "../config/account-store.js";
import { getAgentForAccount } from "../config/agent-store.js";
import { appendMessage, getRecentMessages } from "../conversation/history-store.js";
import {
  imagePathsOf,
  persistBatchImages,
  readBatchDocuments,
  transcribeBatchVoice,
} from "../conversation/media-store.js";
import { getThreadAgentId, markThreadTurn } from "../conversation/thread-store.js";
import { resolveBatchStickers } from "./sticker-resolver.js";
import { batchOverflowOf, layTinDangDo } from "../middleware/message-batcher.js";
import { bizcitySummarySignalsHookFor } from "../conversation/summary-signals-hook.js"; // [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-C6
import { saveTurnTrace } from "../agent/agent-trace-store.js";
import { traceLuotHong } from "../agent/failed-turn-trace.js";
import { finishAgentTurn, openAgentTurn } from "../conversation/usage-store.js";
import { getCellTuning, getTuning, getTuningForAccount } from "../config/runtime-tuning-settings.js";
import { createLogger } from "../shared/logger.js";
import { runInTurnLogContext } from "../shared/turn-log-context.js";
import { sendSeenReceipt } from "./message-receipts.js";
import { toZaloReaction } from "./reaction-icons.js";
import { coTuTagLaiDuoc, nguoiCanTagLai } from "./auto-tag-back-guard.js";
import { deliverChatReply } from "./deliver-chat-reply.js";
import { createStreamReply } from "./stream-reply.js";
// [2026-10-11 09:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P10 — tin tiến trình cho lượt dài của chủ/nhân sự (Q99-2)
import { startTurnProgress, type TurnProgressHandle } from "./turn-progress.js";
import { sendReplyInParts } from "./send-reply-in-parts.js";
import { dangGuiTren } from "../middleware/rate-limiter.js";
import { captureStatusNoteOn, zaloTurnProgressOn } from "../agent/notebook-freshness.js"; // PHASE-0.99 S99-P10/P44/P45
import { notifyTechnicalError, type ReplyTarget } from "./send-reply-in-parts.js";
import { startTypingIndicator } from "./typing-indicator.js";
import { describeForHistory, type ParsedMessage } from "./zalo-message-parser.js";
import { env } from "../config/env.js";
import { emitHubEvent, isHubAccount } from "../hub-sink/hub-sink.js";
import { incCounter, observeTurnLatency } from "../shared/metrics.js";
import { detectOnBehalfDenied, markOnBehalfDenied } from "../tenant/on-behalf-backoff.js";
import {
  acquireTurnSlot,
  assertCircuitClosed,
  LlmCircuitOpenError,
  recordLlmFailure,
  recordLlmSuccess,
} from "../tenant/tenant-quota.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";
// PHASE-0.87 (R-TWIN-AGENT-AXIS) - adapter Zalo: vai của lượt, tự lưu file của chủ, ghi ngược turn-complete
import { CUSTOMER_ROLE, isAgentRole, resolveTurnRole } from "../agent/turn-role.js";
import { contactOut, personIdOfRole } from "../agent/contact-ref.js";
import { identityOfTurn, setUsageIdentity, withUsageScope } from "../brain-core/ledger/usage-identity.js"; // [2026-10-13 01:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B11
import { recordMcpCall, type TurnAxis } from "../agent/turn-axis.js"; // [2026-10-17 04:22 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-B1 — + recordMcpCall
import type { CellOutput } from "../agent/cell-chat/cell-output.js"; // [2026-10-13 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.106 S106-B4
import { recordingZaloApi, zaloSessionId } from "../agent/cell-chat/zalo-file-recorder.js";
import {
  attachmentsOf,
  captureDayLabel,
  captureFailedNoteLine,
  captureFilesOffLine,
  captureHistoryLine,
  captureNoteLine,
  captureNoteLineNamed,
  captureNotebookName,
  captureOwnerFilesDetailed,
  DOCUMENT_FILE_CAPTURE,
  ownerCaptureBatchOn,
} from "../agent/owner-capture.js";
import { emitTurnComplete, toolsOfTrace, zaloTraceId } from "../agent/turn-complete.js";
import { availableGroups, classifyTurn, compareRoute, makeDefaultGenerate, type RouteDeps, type RouteOutcome } from "../agent/turn-router.js";
import { listAvailableTools } from "../agent/tools/tool-registry.js";
import { botTimeZone } from "../config/runtime-tuning-settings.js";
import { gatherIntoMeeting } from "../meeting/meeting-gather.js";
import { transcribeBatchRecordings } from "../voice/recording-intake.js"; // [2026-10-18 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M1 // [2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3
import { bizcityGuestHash } from "../brain-core/mcp/guest-hash.js";
import { buildToolFit } from "../ops/tool-fit.js"; // [2026-10-26 10:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B16
import { fillFitFollowup } from "../ops/tool-fit-store.js";
import { openAskOf } from "../agent/intake/open-ask.js"; // [2026-10-24 09:06 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-6
import { flushDeferredFiles } from "../agent/tools/deliver-generated-file.js"; // W6-20
import { maybeNotifyAiDenied } from "./ai-denied-notice.js"; // [2026-11-14 11:17 PM Johnny Chu - Chu Hoàng Anh] R-ERROR-UX

const log = createLogger("message-turn");

/** Tuning TURN_ROUTER_MODE (off when unset or unreadable) */
function currentRouterMode(): "off" | "shadow" | "on" {
  try {
    const m = getTuning("TURN_ROUTER_MODE") as string;
    return m === "shadow" || m === "on" ? m : "off";
  } catch {
    return "off";
  }
}
const TECHNICAL_ERROR_REPLY_TIMEOUT_MS = 15_000;

class AgentTurnTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`agent turn timeout after ${timeoutMs}ms`);
    this.name = "AgentTurnTimeoutError";
  }
}

function withTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new AgentTurnTimeoutError(timeoutMs)), timeoutMs);
  });
  return Promise.race([work, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * Các điểm tiêm CHỈ dùng cho test - chạy thật thì bỏ trống hết và mỗi thứ tự
 * phân giải như cũ. Cùng nếp seam đã dùng ở `run-scheduled-job.ts`.
 */
type XuLyLuotOptions = {
  resolveModel?: AgentTurnParams["resolveModel"];
  /** Điểm tiêm agent giả để test timeout mà không gọi provider thật. */
  runAgentTurn?: typeof runAgentTurn;
  /** Chỉ dùng trong test; production lấy LLM_TURN_TIMEOUT_MS. */
  timeoutMs?: number;
  /**
   * Lưu ảnh xuống đĩa. Có seam vì đường thật gọi mạng thẳng, mà bất biến "ảnh
   * của tin chen cũng được lưu" thì phải ghim được: thiếu nó là history chỉ còn
   * dòng chữ "[gửi kèm N ảnh]" và ảnh mất hẳn khi URL Zalo hết hạn.
   */
  persistImages?: typeof persistBatchImages;
  /** Phiên âm tin nhắn thoại. Cùng lý do có seam với `persistImages`. */
  transcribeVoice?: typeof transcribeBatchVoice;
  /** [2026-10-18 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M1 — tệp ghi âm (.m4a/.mp3/…): giữ bản gốc, ngắn ⇒ chuyển chữ, dài ⇒ hỏi chủ (tiêm được cho test) */
  transcribeRecordings?: typeof transcribeBatchRecordings;
  /** [2026-10-25 10:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B19 — tests: the video intake (speech + frames ⇒ timeline before the turn) */
  readVideos?: typeof import("../video/video-intake.js").bizcityReadBatchVideos;
  /** Đọc file đính kèm (PDF/Word/Excel/PowerPoint). Cùng lý do có seam với `persistImages`. */
  readDocuments?: typeof readBatchDocuments;
  /** Tra chi tiết sticker (nhãn chữ + ảnh tĩnh). Cùng lý do có seam với `persistImages`. */
  resolveStickers?: typeof resolveBatchStickers;
  /** PHASE-0.89 S89-R4: router mode / classifier for tests (production reads TURN_ROUTER_MODE and calls the side model) */
  routerMode?: "off" | "shadow" | "on";
  routeGenerate?: RouteDeps["generate"];
};

/**
 * Báo cho người nhắn biết bot đã nhận: thả reaction vào tin vừa gửi.
 * Không await ở luồng chính và tự nuốt lỗi - reaction hỏng không được làm
 * chậm hay chết đường trả lời.
 */
function sendAutoReaction(config: AccountConfig, api: API, msg: ParsedMessage): void {
  if (!config.autoReactEnabled || !msg.msgId) return;
  void api
    .addReaction(toZaloReaction(config.autoReactIcon), {
      data: { msgId: msg.msgId, cliMsgId: msg.cliMsgId },
      threadId: msg.threadId,
      type: msg.threadType,
    })
    .catch((err) =>
      log.debug({ err }, "Auto-react thất bại"),
    );
}

/**
 * Xử lý 1 lượt: batch tin đã gộp -> agent -> trả lời xuống Zalo -> ghi history.
 * Được gọi từ message-batcher nên các lượt cùng thread luôn chạy tuần tự.
 *
 * Mở lượt TRƯỚC rồi mới chạy: có id ngay từ dòng log đầu tiên, và nhánh lỗi có
 * chỗ mà gắn trace vào. Toàn bộ phần xử lý chạy trong ngữ cảnh lượt để mọi dòng
 * log bên trong - kể cả log của các tool vốn tự tạo logger riêng - tự mang
 * accountId/threadId/turnId.
 */
export async function processBatch(
  config: AccountConfig,
  api: API,
  batch: ParsedMessage[],
  /**
   * Chỉ để TEST tiêm model giả - đúng seam `run-scheduled-job.ts` đang dùng.
   * Chạy thật thì bỏ trống và `runAgentTurn` tự phân giải như cũ.
   */
  options: XuLyLuotOptions = {},
): Promise<void> {
  const latest = batch[batch.length - 1]!;
  // Hàng công bằng theo tenant (1c-3): giữ suất TRƯỚC khi mở lượt để lượt xếp
  // hàng không nằm trong bảng agent_turns như lượt đang chạy.
  const tenantId = tenantIdOf(config.id);
  // PHASE-0.81 A4.1: t_recv = tin ĐẦU của batch tới cell (router đánh dấu), t_batch_close = debounce xong
  const spans = startSpans(receivedAtOf(batch[0]) ?? Date.now());
  spans.mark("t_batch_close");
  const nhaSuat = await acquireTurnSlot(tenantId);
  const batDau = Date.now();
  try {
    const turnId = await openAgentTurn(config.id, latest.threadId);
    // [2026-10-13 01:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B11 — phạm vi usage của lượt: mọi hàng sổ cái (LLM, tool, MCP) mang danh tính đặt trong xuLyLuot
    return await withUsageScope(() =>
      runInTurnLogContext({ accountId: config.id, threadId: latest.threadId, turnId }, () => xuLyLuot(config, api, batch, turnId, options, spans)),
    );
  } finally {
    nhaSuat();
    observeTurnLatency(tenantId, Date.now() - batDau);
  }
}

async function xuLyLuot(
  config: AccountConfig,
  api: API,
  batch: ParsedMessage[],
  turnId: number,
  options: XuLyLuotOptions,
  spans: Spans = startSpans(Date.now()),
): Promise<void> {
  const latest = batch[batch.length - 1]!;
  // PHASE-0.81 C-7: trace nguồn của lượt (agent-loop điền guru/context/knowledge/llm), lưu agent_turns.meta ở finally
  const meta: TurnMeta = {};
  // PHASE-0.87 BC-1: vai từ dữ kiện server (UID chủ + 1-1 + bundle có principal), TRƯỚC runAgentTurn. Tin isSelf không
  // bao giờ tới đây (router bỏ); lỡ tới thì coi như khách - không đổi hành vi cũ.
  const vai = resolveTurnRole({ account: config, latest });
  const role = vai.turn ? vai : CUSTOMER_ROLE;
  const axis: TurnAxis = {
    surface: "zalo_personal",
    deferredFiles: [], // [2026-10-24 12:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-20: files made in this turn go out right AFTER the reply
    role: role.role,
    modes: [...role.modes],
    blocks: [...role.blocks],
    userHash: role.userHash,
    ...(vai.turn && vai.caps ? { caps: [...vai.caps] } : {}),
    traceId: zaloTraceId(env.CELL_ID, turnId),
    tenantId: tenantIdOf(config.id),
    accountId: config.id,
    // W2-10: công tắc lưu của ĐÚNG người của lượt (chủ: capture của số; nhân sự: capture của dòng staff đó)
    capture: { files: isAgentRole(role.role) && role.capture.files, remember: isAgentRole(role.role) && role.capture.remember },
    anchorMsgId: latest.msgId || `turn-${turnId}`,
    packsRead: [],
    captured: 0,
    rememberCalls: 0,
    // PHASE-0.90 S90-Z4: ContactOut of the sender (zalo · number · UID) + person when the bundle projected one
    contact: contactOut(tenantIdOf(config.id), "zalo", config.id, latest.senderId, personIdOfRole(config.ownerAgent, role.role, role.userHash)),
    // S90-W3: internal person id of an owner/staff turn ⇒ their memory follows them across channels (never traced)
    ...(personIdOfRole(config.ownerAgent, role.role, role.userHash) ? { personId: personIdOfRole(config.ownerAgent, role.role, role.userHash)! } : {}),
    // [2026-10-06 09:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-2 — khách nhắn 1-1: user_hash của chính người đó (site trả kết quả kịch bản về đúng người)
    ...(role.role === "customer" && !latest.isGroup && latest.senderId ? { guestHash: bizcityGuestHash(tenantIdOf(config.id), latest.senderId) } : {}),
  };
  // [2026-10-13 01:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B11 — trục danh tính của mọi hàng sổ trong lượt (vai + hash, không UID thô)
  setUsageIdentity(identityOfTurn({ platform: "zalo_personal", channelRef: `zp:${config.id}`, threadId: latest.threadId, role: axis.role, userHash: axis.userHash, contactPlatformRef: axis.contact?.platform_ref, surface: "zalo", threadKind: latest.isGroup ? "group" : "direct" })); // PHASE-0.112 S112-B1 — nhóm do caller nói rõ
  // [2026-10-13 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.106 S106-B4 (Q106-5) — files an OWNER / STAFF turn made are also kept 7 days and listed on the site ("Tệp đã tạo");
  // never for a customer turn. The wrap only copies; what is sent to Zalo does not change.
  const madeFiles: CellOutput[] = [];
  const recordFiles = isAgentRole(role.role) && axis.tenantId > 0 && role.userHash !== "";
  let turnResult: Awaited<ReturnType<typeof runAgentTurn>> | undefined;
  // [2026-10-13 06:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B30 (G1) — mọi bước đã tính tiền của lượt (kể cả khi lượt hỏng): nhánh lỗi ghi token/tiền đã đốt thay vì `usage:null`
  const stepSink: NonNullable<AgentTurnParams["stepSink"]> = [];
  /**
   * BC-13: file/ảnh/thoại của CHỦ ⇒ outbox owner-capture, mỗi tệp một item, không phụ thuộc model.
   *
   * [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P44 (K2, doc 90 §1.3) — `offWithFile` phân biệt "không có
   * gì để lưu" (batch không có tệp) với "có tệp nhưng công tắc lưu tệp đang TẮT": trước đây cả hai đều im lặng trả về
   * `{0,0}`, nên model không có cách nào biết CÔNG TẮC tắt để nói thật - chỉ còn cách tự đoán (ca thật: "chưa có công
   * cụ..."). Chỉ true khi vai là chủ/nhân sự (khách gửi file đã có `BASE_NOTEBOOK_RULE` lo, không cần dòng riêng).
   */
  const luuFileCuaChu = async (msgs: ParsedMessage[]): Promise<{ saved: number; failed: number; offWithFile: boolean }> => {
    const coTep = attachmentsOf(msgs).length > 0;
    // [2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3 (Q121-27) — a meeting open in this 1-1 chat gathers text / voice / photos / files (never throws, never in a group)
    const meetingTag = isAgentRole(axis.role) && !latest.isGroup ? await gatherIntoMeeting(axis, latest.threadId, msgs) : "";
    if (!isAgentRole(axis.role) || !axis.capture.files) return { saved: 0, failed: 0, offWithFile: coTep && isAgentRole(axis.role) };
    const t0 = Date.now();
    const r = await captureOwnerFilesDetailed({ tenantId: axis.tenantId, accountId: axis.accountId, userHash: axis.userHash, traceId: axis.traceId, role: axis.role, ...(meetingTag ? { meetingTag } : {}) }, msgs);
    axis.captured += r.queued;
    // [2026-10-17 04:22 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-B1 — R-EXEC-4: executor `document.file.capture` để lại MỘT hàng sổ mỗi lượt có file mới vào hộp thư (trùng do gửi lại ⇒ không ghi)
    if (r.queued + r.failed > 0) recordMcpCall(axis, { tool: DOCUMENT_FILE_CAPTURE, ms: Date.now() - t0, ok: r.queued > 0, degraded: r.failed > 0 });
    // Only files really in the outbox (new or already queued) may be confirmed to the owner
    return { saved: r.queued + r.duplicate, failed: r.failed, offWithFile: false };
  };
  const goiLuc = Date.now();
  const threadKey = `${config.id}:${latest.threadId}`;
  const replyTarget: ReplyTarget = {
    api,
    threadKey,
    threadId: latest.threadId,
    threadType: latest.threadType,
  };

  // Mảng do CHỖ NÀY sở hữu: agent-loop chỉ push vào. Lượt ném lỗi vẫn còn đủ
  // những step đã chạy được - trước đây mảng nằm trong agent-loop nên throw là
  // mất sạch, lượt chạy tốt 5 step rồi step 6 gặp 500 không để lại dấu vết nào.
  const trace: StepTrace[] = [];
  /**
   * Dòng hệ thống cần ghi BỀN vào lịch sử thật (không chỉ system prompt của một lượt, khác `axis.captureNote`) - cùng
   * nếp với `trace`/`tinChen`: xử lý ở `writeBatchToHistory` để không thể quên ở nhánh lỗi.
   *
   * [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P44 §1.3 doc 90.
   */
  const ghiChuHeThong: string[] = [];

  log.info(
    {
      from: latest.senderName,
      batchSize: batch.length,
      images: batch.reduce((sum, m) => sum + m.images.length, 0),
    },
    "Xử lý lượt tin nhắn",
  );

  // "Đã xem" cho cả lượt: bot bắt đầu xử lý = giống người mở hội thoại ra đọc.
  // Tin bị lọc (passive listen) không có bước này - báo đã xem rồi im lặng sẽ
  // khiến người nhắn tưởng bot đang soạn trả lời.
  sendSeenReceipt(api, batch);
  sendAutoReaction(config, api, latest);

  // Giữ "đang nhập" xuyên suốt: qua cả lượt LLM lẫn delay của rate-limiter,
  // dừng trong finally kể cả khi agent ném lỗi
  const stopTyping = config.typingIndicatorEnabled
    ? startTypingIndicator({
        send: (threadId, threadType) => api.sendTypingEvent(threadId, threadType),
        threadId: latest.threadId,
        threadType: latest.threadType,
      })
    : () => {};

  // Lượt đã chốt sổ (usage + trace) chưa. Nhánh catch dùng cờ này để không chốt
  // lần hai - xem giải thích ở đó.
  let turnFinished = false;

  const luuAnh = options.persistImages ?? persistBatchImages;
  const phienAmThoai = options.transcribeVoice ?? transcribeBatchVoice;
  const docBatch = options.readDocuments ?? readBatchDocuments;
  const ghiAmTep = options.transcribeRecordings ?? transcribeBatchRecordings; // [2026-10-18 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M1
  // [2026-10-25 10:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B19 — video messages read before the turn (owner / staff), right after the recordings
  const docVideo = options.readVideos ?? (async (...a: Parameters<typeof import("../video/video-intake.js").bizcityReadBatchVideos>) => (await import("../video/video-intake.js")).bizcityReadBatchVideos(...a));
  const phanGiaiSticker = options.resolveStickers ?? resolveBatchStickers;

  /**
   * Tin người dùng nhắn thêm GIỮA lượt, đã được kéo vào ngữ cảnh của model.
   *
   * Mảng do CHỖ NÀY sở hữu, cùng nếp với `trace`: `runAgentTurn` chỉ lo đưa tin
   * vào input cho model, còn mọi hệ quả phụ - ghi history, báo "đã xem", thả
   * reaction, lưu ảnh - là việc ở đây. Không gom vào đây thì tin chen biến mất
   * khỏi history y như ca tin bị bỏ ở trần hàng chờ.
   */
  let agentHieuLuc: Awaited<ReturnType<typeof getAgentForAccount>> | undefined;
  const tinChen: ParsedMessage[] = [];
  const layTinChen = async (): Promise<ParsedMessage[]> => {
    const moi = layTinDangDo(threadKey);
    if (moi.length === 0) return moi;
    tinChen.push(...moi);
    // Đối xử y hệt tin mở đầu lượt: người gửi phải thấy bot đã nhận, không thì
    // họ tưởng tin rơi vào khoảng không và gửi lại.
    sendSeenReceipt(api, moi);
    sendAutoReaction(config, api, moi[moi.length - 1]!);
    // AWAIT + TRƯỚC luuAnh: sticker chỉ có ảnh SAU khi tra chi tiết xong (bước
    // này đẩy ảnh tĩnh vào msg.images), luuAnh chạy trước sẽ thấy mảng rỗng.
    await phanGiaiSticker(api, moi);
    // AWAIT chứ không fire-and-forget: `localPath` phải có TRƯỚC khi dựng nội
    // dung cho model, và trước khi ghi history. Thiếu nó thì history chỉ còn
    // dòng chữ "[gửi kèm N ảnh]" mà không đường dẫn nào - lượt sau bot không
    // nạp lại được ảnh, sidecar phải mô tả lại từ đầu mỗi lần vì cache khóa
    // theo chính `localPath`, và ảnh coi như mất hẳn khi URL Zalo hết hạn.
    await luuAnh(config.id, moi);
    // AWAIT cùng lý do: transcript phải sẵn sàng TRƯỚC khi model thấy tin này -
    // tin thoại chen giữa lượt cũng phải được hiểu chứ không chỉ tin mở đầu.
    if (!agentHieuLuc) throw new Error("agent chưa được phân giải trước khi xử lý tin chen");
    await phienAmThoai(
      { tenantId: config.tenantId, agent: agentHieuLuc },
      moi,
      undefined,
      undefined,
      { accountId: config.id, threadId: latest.threadId, turnId },
    );
    // [2026-10-18 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M1 — tệp ghi âm chen giữa lượt cũng được giữ / chuyển chữ (chỉ chủ/nhân sự tốn phí STT)
    await ghiAmTep({ tenantId: config.tenantId, agent: agentHieuLuc }, moi, { accountId: config.id, threadId: latest.threadId, turnId }, { allowStt: isAgentRole(axis.role) });
    await docVideo({ tenantId: config.tenantId, agent: agentHieuLuc }, moi, { tenantId: config.tenantId, accountId: config.id, threadId: latest.threadId, turnId }, { allow: isAgentRole(axis.role) }).catch(() => 0); // PHASE-0.140 S140-B19
    // AWAIT cùng lý do: nội dung file trích được phải sẵn sàng TRƯỚC khi model
    // thấy tin này.
    await docBatch(moi, undefined, undefined, { tenantId: config.tenantId }, { accountId: config.id, turnId });
    // PHASE-0.87 BC-13: file chủ gửi chen giữa lượt cũng được lưu (idempotency theo msg_id)
    await luuFileCuaChu(moi);
    return moi;
  };

  /**
   * Tin do TOOL gửi thẳng xuống Zalo trong lượt này (file, ảnh, tag).
   *
   * Mảng do CHỖ NÀY sở hữu chứ không để tool tự `appendMessage`: tin của NGƯỜI
   * DÙNG được ghi ở CUỐI lượt (ghi trước thì model thấy tin lặp hai lần), nên
   * tool ghi thẳng lúc gửi sẽ nằm TRƯỚC tin người dùng trong history - sai thứ
   * tự thật. Gom về đây thì thứ tự đúng: tin người dùng -> tin tool gửi -> câu
   * chốt của agent (`deliverChatReply` ghi sau cùng).
   */
  const daGuiBoiTool: string[] = [];
  const ghiNhanDaGui = (noiDung: string): void => {
    if (noiDung.trim()) daGuiBoiTool.push(noiDung.trim());
  };

  // Ghi 1 lần duy nhất, gọi được ở cả nhánh thành công và nhánh lỗi.
  // `await` từng dòng: history sắp theo id tự tăng, ghi song song là mất thứ tự.
  // PHASE-0.81 DL-17: ghi TĂNG DẦN (nhớ đã ghi tới đâu) thay vì một lần - gửi từng đoạn cần ghi tin khách TRƯỚC đoạn trả
  // lời đầu tiên, rồi cuối lượt ghi nốt tin chen tới sau. Không gửi sớm thì vẫn đúng một lần ghi như trước.
  let daGhiTin = 0;
  let daGhiTool = 0;
  let daGhiHeThong = 0; // PHASE-0.99 S99-P44 — cùng nếp đếm tăng dần với daGhiTool
  const writeBatchToHistory = async (): Promise<void> => {
    const tatCa = [...batch, ...tinChen];
    const moi = tatCa.slice(daGhiTin);
    daGhiTin = tatCa.length;
    // Tin chen ghi SAU tin mở đầu, đúng thứ tự người ta đã gửi
    for (const msg of moi) {
      await appendMessage(config.id, msg.threadId, {
        role: "user",
        content: describeForHistory(msg),
        senderName: msg.senderName,
        senderId: msg.senderId,
        images: imagePathsOf(msg.images),
      });
    }
    // Ghi trong CÙNG hàm này để không thể quên ở nhánh lỗi: lượt chết sau khi
    // tool đã gửi file thì file VẪN nằm trên máy người ta, history phải nói ra.
    const toolMoi = daGuiBoiTool.slice(daGhiTool);
    daGhiTool = daGuiBoiTool.length;
    for (const noiDung of toolMoi) {
      await appendMessage(config.id, latest.threadId, { role: "assistant", content: noiDung });
    }
    // PHASE-0.99 S99-P44 §1.3 doc 90 — ghi BỀN vào lịch sử thật (khác axis.captureNote, chỉ sống một lượt), để một
    // lượt SAU vẫn đọc lại được. Cùng nếp đếm tăng dần với toolMoi ở trên: gọi lại writeBatchToHistory trong cùng
    // lượt (đoạn trả lời theo phần) không ghi trùng.
    const heThongMoi = ghiChuHeThong.slice(daGhiHeThong);
    daGhiHeThong = ghiChuHeThong.length;
    for (const noiDung of heThongMoi) {
      await appendMessage(config.id, latest.threadId, { role: "assistant", content: noiDung });
    }
  };

  // PHASE-0.81 S81-X4 / DL-17: gửi đoạn đã xong ngay khi model còn viết (tuỳ chọn REPLY_STREAM_PARTS, mặc định tắt)
  const mentionLuc = () => {
    const nguoi = nguoiCanTagLai([...batch, ...tinChen]);
    return nguoi && coTuTagLaiDuoc({ accountId: config.id, threadId: latest.threadId, targetUid: nguoi.uid }, Date.now()) ? nguoi : undefined;
  };
  // PHASE-0.99 S99-P10 — owner/staff 1-1 only; customers and groups keep the typing indicator alone
  const progress: TurnProgressHandle | undefined =
    zaloTurnProgressOn() && isAgentRole(axis.role) && !latest.isGroup
      ? startTurnProgress({ send: (text) => sendReplyInParts(replyTarget, text), busy: () => dangGuiTren(threadKey) })
      : undefined;
  const stream = getTuningForAccount(config.id, "REPLY_STREAM_PARTS")
    ? createStreamReply({
        target: replyTarget,
        accountId: config.id,
        threadId: latest.threadId,
        minChars: getTuningForAccount(config.id, "REPLY_STREAM_MIN_CHARS"),
        mentionTarget: mentionLuc,
        onFirstSend: () => {
          spans.mark("t_first_send");
          progress?.stop(); // S99-P10: no progress once the reply is going out
        },
        deliver: async (...args) => {
          // Tin khách phải nằm TRƯỚC đoạn trả lời trong history
          await writeBatchToHistory();
          return deliverChatReply(...args);
        },
      })
    : undefined;

  try {
    // [2026-10-19 09:06 PM Johnny Chu - Chu Hoàng Anh] trần thời gian một lượt CHỈ theo trang Cấu hình của cell (lời chủ 19/10): bỏ qua dòng đè theo số do client đẩy xuống
    // (mặc định site 90 giây đã cắt lượt 13012). Cùng nếp R-AF-15 (số bước).
    const timeoutMs = options.timeoutMs ?? getCellTuning("LLM_TURN_TIMEOUT_MS");
    const chayAgent = options.runAgentTurn ?? runAgentTurn;
    const abortController = new AbortController();
    // Toàn bộ phần chuẩn bị + agent nằm trong cùng một trần thời gian. Trước đây
    // chỉ lời gọi model có timeout riêng, còn STT/file/sticker hoặc lỗi khởi tạo
    // trước `try` có thể giữ khóa thread vô thời hạn.
    let result: Awaited<ReturnType<typeof runAgentTurn>>;
    // PHASE-0.89 S89-R4: the Turn Router beside a Zalo OWNER/STAFF turn - shadow only (`on` stays web-only): it never delays or changes
    // the reply; what it said vs the tools the turn used is recorded in the trace meta so the cost/benefit is measured on real turns
    const routing: { p: Promise<RouteOutcome> | null } = { p: null };
    try {
      result = await withTimeout((async () => {
      // Não hiệu lực của lượt này: agent gán riêng cho thread thắng agent mặc định
      // của account, và STT phải dùng đúng cấu hình đó.
      agentHieuLuc = await getAgentForAccount(
        (await getThreadAgentId(config.id, latest.threadId)) ?? config.agentId,
      );
      // Tra chi tiết sticker TRƯỚC luuAnh - cùng lý do ở layTinChen bên trên.
      await phanGiaiSticker(api, batch);
      // Lưu ảnh xuống data/media TRƯỚC lượt agent: agent đọc từ đĩa (khỏi tải 2 lần)
      // và các lượt sau nạp lại được ảnh này từ history.
      await luuAnh(config.id, batch);
      // Phiên âm tin thoại TRƯỚC lượt agent + TRƯỚC writeBatchToHistory.
      await phienAmThoai(
        { tenantId: config.tenantId, agent: agentHieuLuc },
        batch,
        undefined,
        undefined,
        { accountId: config.id, threadId: latest.threadId, turnId },
      );
      // [2026-10-18 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M1 — tệp ghi âm: TRƯỚC docBatch (docBatch bỏ qua đuôi ghi âm)
      await ghiAmTep({ tenantId: config.tenantId, agent: agentHieuLuc }, batch, { accountId: config.id, threadId: latest.threadId, turnId }, { allowStt: isAgentRole(axis.role) });
      await docVideo({ tenantId: config.tenantId, agent: agentHieuLuc }, batch, { tenantId: config.tenantId, accountId: config.id, threadId: latest.threadId, turnId }, { allow: isAgentRole(axis.role) }).catch(() => 0); // PHASE-0.140 S140-B19
      // [2026-10-18 Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — chữ chủ THỰC SỰ gõ, đo TRƯỚC docBatch (docBatch nhét nội dung tệp vào text); trùng tên tệp = không phải chữ gõ
      const chuGoChu = batch.some((m) => !m.isSelf && (m.text ?? "").trim() !== "" && (m.text ?? "").trim() !== (m.documentFileName ?? "").trim());
      // Đọc file đính kèm cùng lý do - TRƯỚC lượt agent + TRƯỚC writeBatchToHistory.
      await docBatch(batch, undefined, undefined, { tenantId: config.tenantId }, { accountId: config.id, turnId });
      // PHASE-0.87 BC-13: lượt CHỦ có tệp ⇒ ghi outbox owner-capture trước khi gọi model, rồi cho model một dòng để xác nhận
      const tep = await luuFileCuaChu(batch);
      if (tep.failed > 0) {
        axis.captureNote = captureFailedNoteLine(tep.failed);
      } else if (tep.saved > 0) {
        // PHASE-0.99 S99-P44/P45 (doc 90 §1.3/§3) — tên sổ tất định + ghi bền vào lịch sử thật, không chỉ system
        // prompt của đúng lượt này. CAPTURE_STATUS_NOTE=off quay về đúng hành vi cũ (captureNoteLine + ngày, không
        // ghi lịch sử) - không đổi chữ nào so với trước khi có gói này.
        if (captureStatusNoteOn()) {
          const tenSo = captureNotebookName(new Date(), botTimeZone());
          axis.captureNote = captureNoteLineNamed(tep.saved, tenSo, axis.role);
          const cacTep = attachmentsOf(batch);
          const tenTep = cacTep.filter((a) => a.item.kind === "file").map((a) => a.item.file_name || "tệp");
          // [2026-10-27 09:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B6 — batch on: photos of the same batch join the one ack sentence (+ messages the batcher cap dropped)
          const soAnh = ownerCaptureBatchOn() ? cacTep.filter((a) => a.item.kind === "image").length : 0;
          if (!chuGoChu && !latest.isGroup && axis.role === "owner" && tenTep.length + soAnh > 0 && tenTep.length + soAnh === cacTep.length) axis.captureAck = { names: tenTep, notebook: tenSo, ...(soAnh ? { images: soAnh } : {}), ...(batchOverflowOf(batch) ? { overflow: batchOverflowOf(batch) } : {}) };
          ghiChuHeThong.push(captureHistoryLine(tep.saved, tenSo));
        } else {
          axis.captureNote = captureNoteLine(tep.saved, captureDayLabel(new Date(), botTimeZone()), axis.role);
        }
      } else if (tep.offWithFile && captureStatusNoteOn()) {
        // PHASE-0.99 S99-P44 (K2) — có tệp nhưng công tắc lưu tệp TẮT: nói thật thay vì để model tự đoán.
        axis.captureNote = captureFilesOffLine(axis.role);
      }
      // [2026-11-22 03:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-L2 (Q153-L1) — owner / staff 1-1, no file: a message that is ONLY a link ⇒ the cell asks "nghiên cứu để lưu
      // vào Kho tri thức không?" (1 / 2 / 0); the answer is read by code ⇒ the link job starts in the background and its result comes back to this chat. Never in a group.
      if (isAgentRole(axis.role) && !latest.isGroup && axis.capture.remember && axis.tenantId > 0 && axis.userHash && attachmentsOf(batch).length === 0) {
        const { linkIntake } = await import("../link-learn/link-intake.js");
        const { bizcityNotifyThread, bizcityStartLinkLearn, linkLearnOn } = await import("../link-learn/link-learn-sweep.js");
        const said = batch.filter((m) => !m.isSelf).map((m) => m.text ?? "").join("\n").trim();
        const step = linkLearnOn() ? linkIntake(`${config.id}|${latest.threadId}`, said, Date.now()) : null;
        if (step) {
          axis.linkReply = step.reply;
          if (step.kind === "start") {
            const out = bizcityStartLinkLearn(
              { scope: { keyId: axis.tenantId, accountId: config.id, principalHash: axis.userHash, turnId: `lk-${turnId}` }, who: { accountId: config.id, threadId: latest.threadId }, url: step.url, depth: step.depth, folder: "05", from: "zalo" },
              (text) => bizcityNotifyThread(config.id, latest.threadId, text),
            );
            if (out === "capped") axis.linkReply = "Hôm nay em đã đọc đủ 20 link cho số này rồi, Boss gửi lại link này vào ngày mai nhé.";
            else if (out === "duplicate") axis.linkReply = "Em đang đọc đúng link này rồi, xong em báo kết quả ngay.";
          } else if (step.kind === "site_start") {
            // [2026-11-22 07:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C4 — "học cả website": the website job (same note + meta as the Kho dialog); a busy slot / a refused write
            // is said back in this chat by the start itself; the result comes when the reading ends (≤ 2 messages after the answer)
            const { bizcityStartSiteCrawl } = await import("../link-learn/site-crawl-sweep.js");
            const { hostOf } = await import("../link-learn/link-url.js");
            // [2026-11-22 08:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C4 — awaited: the ONE reply is the acceptance or the reason (busy / off / refused), never both
            const started = await bizcityStartSiteCrawl(
              { scope: { keyId: axis.tenantId, accountId: config.id, principalHash: axis.userHash, turnId: `sc-${turnId}` }, host: hostOf(step.url), url: step.url, folder: "05" },
              (text) => bizcityNotifyThread(config.id, latest.threadId, text),
            ).catch(() => ({ out: "failed" as const, text: "Em chưa xếp được việc học website này. Boss thử lại sau ít phút nhé." }));
            axis.linkReply = started.text;
          }
          log.info({ step: step.kind }, "Tin chỉ có link: cell tự xử lý");
        }
      }

      // Circuit breaker LLM theo tenant (1c-3): mạch mở ⇒ không gọi Hub, ném
      // ra để nhánh catch ghi trace + im lặng (không nhắn câu lỗi cho khách).
      assertCircuitClosed(tenantIdOf(config.id));
      // PHASE-0.81 A2.4 (R-PF-7): cổng snapshot C-1 kiểm LẠI ngay trước khi gọi model - router đã kiểm lúc tin tới,
      // nhưng snapshot có thể hết hạn/bị thu hồi trong lúc debounce. Đồng thời làm tươi cache cho brain-core đọc model_policy.
      if (tenantIdOf(config.id) > 0) {
        const quyen = await evaluate(tenantIdOf(config.id));
        if (!quyen.ok) throw new BrainDeniedError(quyen.reason);
      }

      const routerMode = options.routerMode ?? currentRouterMode();
      if (routerMode !== "off" && tenantIdOf(config.id) > 0 && isAgentRole(axis.role)) {
        routing.p = (async () => {
          const recent = (await getRecentMessages(config.id, latest.threadId).catch(() => [])).slice(-6).map((h) => ({ role: h.role === "assistant" ? ("assistant" as const) : ("user" as const), text: h.content }));
          const keys = listAvailableTools({ agent: agentHieuLuc!, account: config }, { axis, noZalo: false, sender: undefined }).map((t) => t.key);
          return classifyTurn({ text: latest.text ?? "", recent, available: availableGroups(keys) }, { generate: options.routeGenerate ?? makeDefaultGenerate(config, latest.threadId, axis.traceId) });
        })().catch((): RouteOutcome => ({ route: null, ms: 0, skipped: "error" }));
      }

      // Chạy agent TRƯỚC khi ghi history: runAgentTurn tự đọc history cũ và tự
      // ghép batch hiện tại vào input - ghi trước sẽ khiến tin mới lặp 2 lần.
      return chayAgent({
        port: zaloChannelPort(recordFiles ? recordingZaloApi(api, { tenantId: axis.tenantId, accountId: config.id, ownerHash: role.userHash, sessionId: zaloSessionId(config.id), traceId: axis.traceId }, madeFiles) : api),
        account: config,
        batch,
        trace,
        turnId,
        resolveModel: options.resolveModel,
        layTinChen,
        ghiNhanDaGui,
        abortSignal: abortController.signal,
        meta,
        spans,
        streamReply: stream,
        axis,
        stepSink,
        ...(progress ? { onTwinEvent: progress.onEvent } : {}),
      });
      })(), timeoutMs);
    } catch (err) {
      if (err instanceof AgentTurnTimeoutError) abortController.abort();
      throw err;
    } finally {
      progress?.stop(); // S99-P10: the reply (or the error path) comes next
    }
    turnResult = result;
    if (routing.p) {
      const o = await routing.p;
      meta.route = {
        mode: "shadow",
        ms: o.ms,
        ...(o.route ? { needs: [...o.route.needs], confidence: o.route.confidence, reason_code: o.route.reason_code, action: o.route.action, ...compareRoute(o.route, toolsOfTrace(trace).map((t) => t.tool)) } : {}),
        ...(o.skipped ? { skipped: o.skipped } : {}),
      };
    }
    await finishAgentTurn(turnId, result.usage);
    // PHASE-0.91 R-CLIENT-TREE (doc 81 §1.3): vai + kết quả lượt cho trang Sessions
    await markThreadTurn(config.id, latest.threadId, { status: "ok", role: axis.role });
    // Từ đây trở đi lượt đã CHỐT SỔ THẬT. Nhánh catch bên dưới không được chốt
    // lại nữa - xem giải thích ở đó.
    turnFinished = true;
    meta.reply_kind = traceReplyKind(result.replyKind);
    // [2026-10-24 09:06 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-6 (mạch hội thoại) — a chat-road reply that ends with a question leaves `open_ask`: the next short reply is joined to the request
    if (!latest.isGroup && axis.surface === "zalo_personal" && result.replyKind === "agent") {
      const oa = openAskOf(meta.request, result.text ?? "", new Date().toISOString());
      if (oa) meta.open_ask = oa;
    }
    // [2026-10-26 10:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B16/B17 (D141-17/18, doc 55) — one tool-fit@1 line per request (question ⇒ expected tool ⇒ called ⇒ score), and the PREVIOUS turn is re-scored by this message (30 min window)
    try {
      meta.fit = buildToolFit({ ask: latest.text ?? "", role: axis.role, isGroup: !!latest.isGroup, surface: axis.surface, called: toolsOfTrace(trace), dropped: meta.tool_drops ?? [], reply: result.text ?? "" });
      void fillFitFollowup(config.id, latest.threadId, turnId, latest.text ?? "");
    } catch {
      /* the score never blocks a reply */
    }
    if (meta.llm) {
      meta.llm.model = result.usage.model || meta.llm.model;
      meta.llm.cost_usd = result.usage.costUsd ?? null;
      meta.llm.http = 200;
    }
    // PHASE-0.81 A3.3 (C-3): usage có chi phí → chi tiêu cục bộ (A2.5) + event `llm_usage` (gửi theo lô, A3.4)
    await recordLlmUsage({
      tenantId: tenantIdOf(config.id),
      accountId: config.id,
      turnId,
      purpose: meta.llm?.purpose ?? "bot_zalo",
      provider: meta.llm?.provider ?? "openrouter",
      model: result.usage.model ?? meta.llm?.model ?? "",
      usage: {
        cost_usd: result.usage.costUsd ?? null,
        prompt_tokens: result.usage.inputTokens,
        completion_tokens: result.usage.outputTokens,
        cached_tokens: result.usage.cachedTokens ?? 0,
        reasoning_tokens: result.usage.reasoningTokens ?? 0,
      },
      latencyMs: Date.now() - goiLuc,
      finishReason: result.replyKind === "agent" ? "stop" : result.replyKind,
    });
    recordLlmSuccess(tenantIdOf(config.id));
    incCounter("zalohub_turns_total", { tenant: tenantIdOf(config.id), result: "ok" });
    // Event `usage` (01 §5.3): Hub CHỈ ghi để hiển thị theo lượt, không relay;
    // tiền tính ở Branch 21 theo exact key.
    if (isHubAccount(config.id)) {
      await emitHubEvent(config.id, {
        event: "usage",
        key_id: tenantIdOf(config.id),
        account_id: config.id,
        bridge_instance_id: env.CELL_ID,
        turn_id: turnId,
        tokens_in: result.usage.inputTokens,
        tokens_out: result.usage.outputTokens,
        model: result.usage.model ?? "",
      });
    }
    // Trace lưu ở đây chứ không trong agent-loop: chỗ này vốn đã là nơi chốt
    // usage của lượt, gom một mối cho dễ tìm.
    if (trace.length > 0) await saveTurnTrace(turnId, trace);

    await writeBatchToHistory();

    if (!result.text) {
      // Đoạn gửi sớm (nếu có) phải xong hẳn trước khi lượt nhả khoá thread
      if (stream) await stream.finish("");
      log.debug("Agent không trả text (có thể chỉ thả reaction)");
      return;
    }

    // Ai vừa @tag bot trong lượt này (tin mở đầu hoặc tin chen) thì tự tag lại
    // NGƯỜI ĐÓ trong câu trả lời - nhưng chặn vòng lặp tag-lại nếu đầu kia
    // cũng là bot có cùng logic (xem auto-tag-back-guard.ts).
    // Làm sạch + gửi + ghi history gói trong `deliverChatReply`. Lớp làm sạch
    // đặt ở tầng caller chứ không trong `sendReplyInParts`: hàm đó còn phục vụ
    // scheduler, mà lượt theo lịch có luật `[SILENT]` riêng - lọc chung sẽ phá
    // logic đó. Gửi từng đoạn (DL-17): chỉ còn phần CHƯA gửi.
    // [2026-10-21 09:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B24 (D127-13) — new session after a long idle: ONE line, written by code, in front of the reply (never a proactive send)
    const replyText = !stream && meta.session?.notice ? `${meta.session.notice}\n${result.text}` : result.text;
    const giao = stream
      ? await stream.finish(result.text, result.replyKind)
      : await deliverChatReply(replyTarget, config.id, latest.threadId, replyText, mentionLuc(), result.replyKind);
    // Không gửi từng đoạn: mốc này = lúc sender trả về (≥ phần đầu thật). Có gửi từng đoạn thì đã đánh lúc đoạn đầu đi.
    spans.mark("t_first_send");
    // W6-20: the answer first, then the file(s) the turn made
    // [2026-10-24 12:58 PM Johnny Chu - Chu Hoàng Anh] W6-23: the file BUILT after the answer spent tokens ⇒ added to this turn's row (R-TOKEN-LEDGER-CELL: the cell counts every call)
    const them = { inputTokens: 0, outputTokens: 0, costUsd: 0 as number | null };
    await flushDeferredFiles(axis.deferredFiles, (u) => {
      them.inputTokens += u.inputTokens;
      them.outputTokens += u.outputTokens;
      them.costUsd = u.costUsd === null || them.costUsd === null ? null : them.costUsd + u.costUsd;
    });
    if (them.inputTokens + them.outputTokens > 0) {
      const tong = result.usage;
      await finishAgentTurn(turnId, {
        ...tong,
        inputTokens: tong.inputTokens + them.inputTokens,
        outputTokens: tong.outputTokens + them.outputTokens,
        totalTokens: tong.totalTokens + them.inputTokens + them.outputTokens,
        costUsd: tong.costUsd == null && them.costUsd == null ? tong.costUsd ?? null : (tong.costUsd ?? 0) + (them.costUsd ?? 0),
      }).catch(() => undefined);
    }
    if (giao.hong) return;

    // Memory lớp 2: gộp tin cũ vào summary - fire-and-forget sau khi đã trả lời,
    // maybeSummarizeThread tự nuốt lỗi nên không cần catch thêm
    // [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-C6 — khách 1-1: cùng lượt tóm tắt sinh nhãn NHIET/CAM_XUC/Y_DINH ⇒ crm_signal khi đổi (đường hệ thống)
    bizcityAfterTurnSummarize({ accountId: config.id, threadId: latest.threadId, signals: bizcitySummarySignalsHookFor(config, latest, axis.role) }); // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-LC0
  } catch (err) {
    // DL-17: chờ đoạn gửi sớm đang bay xong TRƯỚC câu báo lỗi, không thì thứ tự trên Zalo đảo
    if (stream) await stream.finish("").catch(() => undefined);
    await flushDeferredFiles(axis.deferredFiles); // W6-20: a file already made is still delivered when the turn fails afterwards
    // Agent lỗi (provider chết, hết quota, timeout) thì tin của người dùng VẪN
    // phải vào history - bỏ qua là lượt sau bot không biết họ đã nói gì
    await writeBatchToHistory();
    // Trace của những step ĐÃ chạy được là thứ quý nhất lúc này: lượt đi tốt 5
    // step rồi step 6 gặp 500 thì đây là toàn bộ manh mối. Trước đây nhánh này
    // không lưu gì nên lượt hỏng vừa không có trace vừa không lên trang Trace.
    // CHỈ chốt sổ khi lượt CHƯA từng chốt. `finishAgentTurn` là UPDATE thuần và
    // `saveTurnTrace` là INSERT, nên chạy lần hai sẽ ĐÈ MẤT số token thật bằng
    // {0,0,0} và NHÂN ĐÔI số dòng agent_steps. Ca đó có thật: mọi thứ sau
    // `finishAgentTurn` ở trên (lưu trace, ghi history, gửi tin) đều có thể ném
    // vì DB hoặc mạng, và lúc đó lượt ĐÃ chạy xong, đã tiêu token thật.
    // `run-scheduled-job.ts` đã có đúng lá chắn này; đường chat thì chưa.
    // PHASE-0.80: hai ca IM LẶNG có chủ đích (không nhắn câu lỗi cho khách):
    //  - Branch 21 từ chối on-behalf (gói hết hạn/quota/số vượt hạn mức): fail
    //    closed giữ dữ liệu, lùi theo account, trace `ai_denied:<reason>` (10 §6).
    //  - Mạch LLM của tenant đang mở (1c-3).
    // Tin đã ghi history + đã forward về CRM ở router, nên chủ site vẫn thấy.
    //  - PHASE-0.81 A2.4/A1.3: brain-core từ chối (snapshot thiếu/hết hạn/allowed:false/hết ngân sách, không model nào
    //    được phép) - cùng nhánh im lặng, nhưng KHÔNG lùi theo account: cổng kiểm lại mỗi tin, Hub đẩy snapshot mới là
    //    lượt sau trả lời ngay.
    const tuChoiHub = detectOnBehalfDenied(err);
    const tuChoi = tuChoiHub ?? brainDenyReason(err);
    if (tuChoi || err instanceof LlmCircuitOpenError) {
      const lyDo = tuChoi ? `ai_denied:${tuChoi}` : "circuit_open";
      if (tuChoiHub) markOnBehalfDenied(config.id, tuChoiHub);
      meta.reply_kind = "silent";
      meta.denied = lyDo;
      if (!turnFinished) {
        // Từ chối của brain-core là cổng quyền, không phải lỗi provider - nhãn trace phải nói đúng bệnh
        const buoc = brainDenyReason(err)
          ? traceLuotHong({ loai: "tu-choi-quyen", lyDo })
          : traceLuotHong({ loai: "loi-provider", loai_loi: lyDo, thongDiep: tomTatLoiProvider(err) });
        await saveTurnTrace(turnId, [buoc]);
        await finishAgentTurn(turnId, { inputTokens: 0, outputTokens: 0, totalTokens: 0, steps: trace.length });
        await markThreadTurn(config.id, latest.threadId, { status: brainDenyReason(err) ? "blocked" : "error", role: axis.role });
      }
      incCounter("zalohub_turns_total", { tenant: tenantIdOf(config.id), result: lyDo });
      log.warn({ lyDo }, "Bot im lặng - không gọi LLM cho lượt này");
      // [2026-11-14 11:17 PM Johnny Chu - Chu Hoàng Anh] R-ERROR-UX — silent for customers, but the OWNER (1-1) gets one fixed notice (throttled, shared with the router gate)
      if (tuChoi) {
        void maybeNotifyAiDenied({ api, accountId: config.id, ownerUserId: config.ownerUserId, senderId: latest.senderId, threadId: latest.threadId, threadType: latest.threadType, isGroup: latest.isGroup }, lyDo)
          .catch((e) => log.warn({ err: String(e) }, "Không gửi được thông báo gói hết hạn mức"));
      }
      return;
    }

    // Phân loại để chọn ĐÚNG câu báo. Một câu cho mọi thứ khiến "bot sai cấu
    // hình" (chờ bao lâu cũng không tự hết) đọc y hệt "mạng chập vài giây".
    const loaiLoi = phanLoaiLoiProvider(err);
    if (loaiLoi !== "cau_hinh" && loaiLoi !== "auth") recordLlmFailure(tenantIdOf(config.id));
    incCounter("zalohub_turns_total", { tenant: tenantIdOf(config.id), result: `error:${loaiLoi}` });
    const maHttp = maHttpCua(err) ?? null;
    meta.reply_kind = "fallback_error";
    meta.denied = `error:${loaiLoi}`;
    if (meta.llm) meta.llm.http = maHttp;
    // Lời gọi provider THẬT đã hỏng (không phải thiếu cấu hình) ⇒ vẫn ghi usage lỗi cho Hub theo dõi (C-3 is_error)
    if (!turnFinished && loaiLoi !== "cau_hinh" && meta.llm) {
      await recordLlmUsage({
        tenantId: tenantIdOf(config.id),
        accountId: config.id,
        turnId,
        purpose: meta.llm.purpose,
        provider: meta.llm.provider,
        model: meta.llm.model,
        usage: partialUsageOfSteps(stepSink), // [2026-10-13 06:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B30 (G1)
        latencyMs: Date.now() - goiLuc,
        isError: true,
        errorCode: maHttp ? `http_${maHttp}` : loaiLoi,
      });
    }

    if (!turnFinished) {
      // Lượt chết TRƯỚC khi chạy được step nào (sai khóa, router 404, chưa cấu
      // hình) không có dòng `agent_steps` nào, mà `getRecentTurnsAllThreads`
      // INNER JOIN sang bảng đó - nên nó BIẾN MẤT khỏi trang Trace, đúng ca hỏng
      // phổ biến nhất của bản cài mới. Ghi một bước tổng hợp để lượt vừa lên
      // được danh sách vừa có thứ để đọc khi bấm vào.
      const buoc =
        trace.length > 0
          ? trace
          : [traceLuotHong({ loai: "loi-provider", loai_loi: loaiLoi, thongDiep: tomTatLoiProvider(err) })];
      await saveTurnTrace(turnId, buoc);
      // Token thì KHÔNG biết - lỗi ném ra từ giữa lượt không mang theo usage -
      // nên để 0 và đọc số step trên trang Trace.
      await finishAgentTurn(turnId, { inputTokens: 0, outputTokens: 0, totalTokens: 0, steps: trace.length });
      await markThreadTurn(config.id, latest.threadId, { status: "error", role: axis.role });
    }
    log.error({ err, loaiLoi, steps: trace.length }, "Lỗi xử lý lượt tin nhắn");
    // Báo cho người nhắn thay vì im lặng bỏ treo. KHÔNG ghi câu này vào history:
    // nó là thông báo hệ thống, để lại chỉ khiến lượt sau model neo vào tiền lệ hỏng.
    const notifyTimeoutMs = Math.min(options.timeoutMs ?? TECHNICAL_ERROR_REPLY_TIMEOUT_MS, TECHNICAL_ERROR_REPLY_TIMEOUT_MS);
    await withTimeout(notifyTechnicalError(replyTarget, loaiLoi), notifyTimeoutMs).catch((notifyErr) => {
      log.error({ notifyErr, loaiLoi }, "Thông báo lỗi cũng vượt thời gian - giải phóng lượt");
    });
  } finally {
    stopTyping();
    spans.mark("t_done");
    meta.spans = spans.toJSON();
    // PHASE-0.87 BC-12: bằng chứng trục (không UID, không user_hash)
    Object.assign(meta, {
      axis: "twin-agent-axis@1",
      surface: axis.surface,
      role: axis.role,
      modes: axis.modes,
      blocks: axis.blocks,
      packs_read: axis.packsRead,
      captured: axis.captured,
      trace_id: axis.traceId,
      // PHASE-0.88: lời gọi MCP của lượt chủ/nhân sự (tên tool chuẩn, ms, ok, degraded) - không có tham số/nội dung
      ...(axis.mcpCalls?.length ? { mcp_calls: axis.mcpCalls } : {}),
      ...(axis.contact ? { contact: axis.contact } : {}),
      // [2026-10-09 04:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-CU2 — bước "Tư vấn" (chỉ khi lượt gọi tool tìm trả consult-result)
      ...(axis.consultTrace ? { consult: axis.consultTrace } : {}),
      // [2026-10-11 11:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G3 fix
      search_offered: bizcitySiteSearchOffered({ axis, tenantId: axis.tenantId }),
    } satisfies Partial<TurnMeta>);
    // PHASE-0.91 R-MEMORY-5-95 (M-8c): căn cứ MCP của câu trả lời - đo trước, chưa chặn (Q91-27)
    const ground = groundingOf(meta, toolsOfTrace(trace).map((t) => t.tool));
    if (ground.grounded !== null) Object.assign(meta, { grounded: ground.grounded, ...(ground.reason ? { grounded_reason: ground.reason } : {}) });
    await saveTurnMeta(turnId, meta);
    // [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL1 (doc 35 C-BM2/C-BM3) — bộ đếm theo Guru (guru_id gắn LÚC GHI từ meta.guru.ref) + khen / chê của khách trong
    // 30 phút sau câu trả lời của Guru (từ điển + RFT) ⇒ audit `guru.feedback` (chỉ mã). Nền, không bao giờ ném, không chặn lượt.
    void recordGuruTurn({
      tenantId: tenantIdOf(config.id),
      accountId: config.id,
      threadId: latest.threadId,
      turnId,
      role: axis.role,
      replyKind: meta.reply_kind,
      guruRef: meta.guru?.ref,
      contactRef: axis.contact?.platform_ref,
      text: batch.filter((m) => !m.documentUrl).map((m) => m.text ?? "").join("\n").slice(0, 2000),
      tools: toolsOfTrace(trace),
    });
    // [2026-10-08 12:07 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-B3 — nhật ký nhận diện (D94-14): chỉ khi lượt có gợi ý hoặc có ý định đăng; nền, không bao giờ làm hỏng lượt
    // [2026-10-08 12:07 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-5 — L4 dấu vết người (tên gọi · vai · kênh đã gặp), không LLM, nền
    if (latest.senderId && meta.reply_kind !== "silent") {
      const personKey = bizcityPersonKeyOf({ personId: axis.personId, platform: "zalo", platformUid: latest.senderId });
      bizcityAfterTurnPersonTrace({ accountId: config.id, personKey, personName: latest.senderName, role: axis.role, platform: "zalo" }); // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-LC0
    }
    if (meta.scenario_hint && (meta.scenario_hint.matches.length > 0 || meta.scenario_hint.publish_intent)) {
      void bizcityLogScenarioMatch({ tenantId: tenantIdOf(config.id), accountId: config.id, role: axis.role, text: latest.text ?? "", hint: meta.scenario_hint, mcpCalls: meta.mcp_calls }).catch((err) => {
        log.warn({ err }, "Ghi nhật ký nhận diện kịch bản lỗi - bỏ qua");
      });
    }
    // PHASE-0.87 BC-9: ghi ngược turn-complete (bot_reply vẫn đi như cũ cho CRM). Lượt im lặng vì cổng quyền/mạch mở
    // không có câu trả lời nào ⇒ không có bản ghi twin.
    if (meta.reply_kind !== "silent") {
      await emitTurnComplete({
        axis,
        answer: turnResult?.text ?? "",
        finishReason: turnResult ? "stop" : "error",
        model: turnResult?.usage.model ?? meta.llm?.model ?? "",
        tokens: { prompt: turnResult?.usage.inputTokens ?? 0, completion: turnResult?.usage.outputTokens ?? 0 },
        trace,
        spans: meta.spans ?? {},
        // only a turn that made files carries the 1.2 fields (every other turn keeps its exact 1.0 / 1.1 bytes)
        ...(madeFiles.length ? { via: "zalo" as const, session: { sessionId: zaloSessionId(config.id), threadKind: "zalo_1_1" as const, files: madeFiles } } : {}),
      });
    }
  }
}
