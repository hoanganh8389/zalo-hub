import { zaloChannelPort } from "../agent/channel-port.js";
import type { API } from "zca-js";
import { runAgentTurn, type AgentTurnParams } from "../agent/agent-loop.js";
import { maHttpCua, phanLoaiLoiProvider, tomTatLoiProvider } from "../agent/provider-error-classifier.js";
import { evaluate } from "../brain-core/entitlement/store.js";
import { BrainDeniedError, brainDenyReason } from "../brain-core/llm/errors.js";
import { receivedAtOf, startSpans, type Spans } from "../brain-core/trace/spans.js";
import { saveTurnMeta, traceReplyKind, type TurnMeta } from "../brain-core/trace/turn-meta.js";
import { recordLlmUsage } from "../brain-core/usage/record.js";
import type { StepTrace } from "../agent/agent-step-trace.js";
import type { AccountConfig } from "../config/account-store.js";
import { getAgentForAccount } from "../config/agent-store.js";
import { appendMessage } from "../conversation/history-store.js";
import {
  imagePathsOf,
  persistBatchImages,
  readBatchDocuments,
  transcribeBatchVoice,
} from "../conversation/media-store.js";
import { getThreadAgentId } from "../conversation/thread-store.js";
import { resolveBatchStickers } from "./sticker-resolver.js";
import { layTinDangDo } from "../middleware/message-batcher.js";
import { maybeSummarizeThread } from "../conversation/thread-summarizer.js";
import { saveTurnTrace } from "../agent/agent-trace-store.js";
import { traceLuotHong } from "../agent/failed-turn-trace.js";
import { finishAgentTurn, openAgentTurn } from "../conversation/usage-store.js";
import { getTuning, getTuningForAccount } from "../config/runtime-tuning-settings.js";
import { createLogger } from "../shared/logger.js";
import { runInTurnLogContext } from "../shared/turn-log-context.js";
import { sendSeenReceipt } from "./message-receipts.js";
import { toZaloReaction } from "./reaction-icons.js";
import { coTuTagLaiDuoc, nguoiCanTagLai } from "./auto-tag-back-guard.js";
import { deliverChatReply } from "./deliver-chat-reply.js";
import { createStreamReply } from "./stream-reply.js";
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
import type { TurnAxis } from "../agent/turn-axis.js";
import { attachmentsOf, captureDayLabel, captureNoteLine, captureOwnerFiles } from "../agent/owner-capture.js";
import { emitTurnComplete, zaloTraceId } from "../agent/turn-complete.js";
import { botTimeZone } from "../config/runtime-tuning-settings.js";

const log = createLogger("message-turn");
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
  /** Đọc file đính kèm (PDF/Word/Excel/PowerPoint). Cùng lý do có seam với `persistImages`. */
  readDocuments?: typeof readBatchDocuments;
  /** Tra chi tiết sticker (nhãn chữ + ảnh tĩnh). Cùng lý do có seam với `persistImages`. */
  resolveStickers?: typeof resolveBatchStickers;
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
    return await runInTurnLogContext({ accountId: config.id, threadId: latest.threadId, turnId }, () =>
      xuLyLuot(config, api, batch, turnId, options, spans),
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
    role: role.role,
    modes: [...role.modes],
    blocks: [...role.blocks],
    userHash: role.userHash,
    traceId: zaloTraceId(env.CELL_ID, turnId),
    tenantId: tenantIdOf(config.id),
    accountId: config.id,
    // W2-10: công tắc lưu của ĐÚNG người của lượt (chủ: capture của số; nhân sự: capture của dòng staff đó)
    capture: { files: isAgentRole(role.role) && role.capture.files, remember: isAgentRole(role.role) && role.capture.remember },
    anchorMsgId: latest.msgId || `turn-${turnId}`,
    packsRead: [],
    captured: 0,
    rememberCalls: 0,
  };
  let turnResult: Awaited<ReturnType<typeof runAgentTurn>> | undefined;
  /** BC-13: file/ảnh/thoại của CHỦ ⇒ outbox owner-capture, mỗi tệp một item, không phụ thuộc model */
  const luuFileCuaChu = async (msgs: ParsedMessage[]): Promise<number> => {
    if (!isAgentRole(axis.role) || !axis.capture.files) return 0;
    const moi = await captureOwnerFiles({ tenantId: axis.tenantId, accountId: axis.accountId, userHash: axis.userHash, traceId: axis.traceId, role: axis.role }, msgs);
    axis.captured += moi;
    return attachmentsOf(msgs).length;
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
  };

  // PHASE-0.81 S81-X4 / DL-17: gửi đoạn đã xong ngay khi model còn viết (tuỳ chọn REPLY_STREAM_PARTS, mặc định tắt)
  const mentionLuc = () => {
    const nguoi = nguoiCanTagLai([...batch, ...tinChen]);
    return nguoi && coTuTagLaiDuoc({ accountId: config.id, threadId: latest.threadId, targetUid: nguoi.uid }, Date.now()) ? nguoi : undefined;
  };
  const stream = getTuningForAccount(config.id, "REPLY_STREAM_PARTS")
    ? createStreamReply({
        target: replyTarget,
        accountId: config.id,
        threadId: latest.threadId,
        minChars: getTuningForAccount(config.id, "REPLY_STREAM_MIN_CHARS"),
        mentionTarget: mentionLuc,
        onFirstSend: () => spans.mark("t_first_send"),
        deliver: async (...args) => {
          // Tin khách phải nằm TRƯỚC đoạn trả lời trong history
          await writeBatchToHistory();
          return deliverChatReply(...args);
        },
      })
    : undefined;

  try {
    const timeoutMs = options.timeoutMs ?? getTuning("LLM_TURN_TIMEOUT_MS");
    const chayAgent = options.runAgentTurn ?? runAgentTurn;
    const abortController = new AbortController();
    // Toàn bộ phần chuẩn bị + agent nằm trong cùng một trần thời gian. Trước đây
    // chỉ lời gọi model có timeout riêng, còn STT/file/sticker hoặc lỗi khởi tạo
    // trước `try` có thể giữ khóa thread vô thời hạn.
    let result: Awaited<ReturnType<typeof runAgentTurn>>;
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
      // Đọc file đính kèm cùng lý do - TRƯỚC lượt agent + TRƯỚC writeBatchToHistory.
      await docBatch(batch, undefined, undefined, { tenantId: config.tenantId }, { accountId: config.id, turnId });
      // PHASE-0.87 BC-13: lượt CHỦ có tệp ⇒ ghi outbox owner-capture trước khi gọi model, rồi cho model một dòng để xác nhận
      const soTep = await luuFileCuaChu(batch);
      if (soTep > 0) axis.captureNote = captureNoteLine(soTep, captureDayLabel(new Date(), botTimeZone()), axis.role);

      // Circuit breaker LLM theo tenant (1c-3): mạch mở ⇒ không gọi Hub, ném
      // ra để nhánh catch ghi trace + im lặng (không nhắn câu lỗi cho khách).
      assertCircuitClosed(tenantIdOf(config.id));
      // PHASE-0.81 A2.4 (R-PF-7): cổng snapshot C-1 kiểm LẠI ngay trước khi gọi model - router đã kiểm lúc tin tới,
      // nhưng snapshot có thể hết hạn/bị thu hồi trong lúc debounce. Đồng thời làm tươi cache cho brain-core đọc model_policy.
      if (tenantIdOf(config.id) > 0) {
        const quyen = await evaluate(tenantIdOf(config.id));
        if (!quyen.ok) throw new BrainDeniedError(quyen.reason);
      }

      // Chạy agent TRƯỚC khi ghi history: runAgentTurn tự đọc history cũ và tự
      // ghép batch hiện tại vào input - ghi trước sẽ khiến tin mới lặp 2 lần.
      return chayAgent({
        port: zaloChannelPort(api),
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
      });
      })(), timeoutMs);
    } catch (err) {
      if (err instanceof AgentTurnTimeoutError) abortController.abort();
      throw err;
    }
    turnResult = result;
    await finishAgentTurn(turnId, result.usage);
    // Từ đây trở đi lượt đã CHỐT SỔ THẬT. Nhánh catch bên dưới không được chốt
    // lại nữa - xem giải thích ở đó.
    turnFinished = true;
    meta.reply_kind = traceReplyKind(result.replyKind);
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
    const giao = stream
      ? await stream.finish(result.text, result.replyKind)
      : await deliverChatReply(replyTarget, config.id, latest.threadId, result.text, mentionLuc(), result.replyKind);
    // Không gửi từng đoạn: mốc này = lúc sender trả về (≥ phần đầu thật). Có gửi từng đoạn thì đã đánh lúc đoạn đầu đi.
    spans.mark("t_first_send");
    if (giao.hong) return;

    // Memory lớp 2: gộp tin cũ vào summary - fire-and-forget sau khi đã trả lời,
    // maybeSummarizeThread tự nuốt lỗi nên không cần catch thêm
    void maybeSummarizeThread(config.id, latest.threadId);
  } catch (err) {
    // DL-17: chờ đoạn gửi sớm đang bay xong TRƯỚC câu báo lỗi, không thì thứ tự trên Zalo đảo
    if (stream) await stream.finish("").catch(() => undefined);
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
      }
      incCounter("zalohub_turns_total", { tenant: tenantIdOf(config.id), result: lyDo });
      log.warn({ lyDo }, "Bot im lặng - không gọi LLM cho lượt này");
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
        usage: null,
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
    } satisfies Partial<TurnMeta>);
    await saveTurnMeta(turnId, meta);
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
      });
    }
  }
}
