import { reconcileIfUnconfigured } from "../wp-surface/config-reconciler.js";
import { noteGroupMessage } from "../agent/group-secretary/group-brief-job.js"; // [2026-10-19 10:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W3
import { reportOwnerPresence, zcaMemberReader } from "../agent/group-secretary/owner-presence.js"; // [2026-11-16 09:04 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 V4
import type { API } from "zca-js";
import type { AccountConfig } from "../config/account-store.js";
import { getAccount } from "../config/account-store.js";
import { getAgentForAccount } from "../config/agent-store.js";
import { getTuning, getTuningForAccount } from "../config/runtime-tuning-settings.js";
import { recordContactActivity } from "../conversation/contact-store.js";
import { appendMessage, setMessageContent, setMessageImages } from "../conversation/history-store.js";
import {
  imagePathsOf,
  persistBatchImages,
  readBatchDocuments,
  transcribeBatchVoice,
} from "../conversation/media-store.js";
import {
  getThreadAgentId,
  getThreadDisplayName,
  hasDisplayName,
  isBotEnabled,
  recordThreadActivity,
  setThreadDisplayName,
} from "../conversation/thread-store.js";
import { shouldRespond } from "../middleware/allowlist-filter.js";
import { enqueueMessage } from "../middleware/message-batcher.js";
import { createLogger } from "../shared/logger.js";
import { maybeNotifyBusyWait } from "./busy-wait-notice.js";
import { maybeNotifyAiDenied } from "./ai-denied-notice.js"; // [2026-11-14 11:17 PM Johnny Chu - Chu Hoàng Anh] R-ERROR-UX
import { xuLyDonDapNhom } from "./group-flood-response.js";
import { sendDeliveredReceipt } from "./message-receipts.js";
import { processBatch } from "./message-turn-processor.js";
import { reportPayloadAnomalies } from "./payload-anomaly-watch.js";
import { recordSelfEcho } from "./self-echo-registry.js";
import { resolveBatchStickers } from "./sticker-resolver.js";
import { describeForHistory, parseIncomingMessage, type ParsedMessage } from "./zalo-message-parser.js";
import { buildInboundForward } from "../hub-sink/inbound-forward.js";
import { emitCakeTouch, emitHubEvent, isHubAccount } from "../hub-sink/hub-sink.js";
import { ownSendInFlight, takeOutboundOrigin, whenOwnSendsSettle } from "../hub-sink/outbound-origin-registry.js";
import { lyDoChanBot } from "./bot-gate.js";
import { startTurnContext } from "../brain-core/context/prefetch.js";
import { tenantOfTurn } from "../brain-core/tenant-of-turn.js";
import { markReceived, receivedAtOf } from "../brain-core/trace/spans.js";
import { recordGatedTurn } from "../brain-core/trace/gate-trace.js";
import { bizcityOwnerClaimIntake } from "../agent/owner-claim-intake.js";
import { onInboundForOutreach } from "../outreach/first-contact.js"; // [2026-10-17 11:12 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B12
import { groupKey, noteGroupMembers } from "./group-member-directory.js"; // [2026-11-12 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-6

/** PHASE-0.81 A5.4 (S81-S4): lượt đầu của tenant chưa cấu hình chờ kéo cấu hình tối đa chừng này rồi mới xử lý */
export const FIRST_PULL_WAIT_MS = 2_000;

const log = createLogger("message-router");

/**
 * Mọi tin đến (kể cả tin sẽ bị lọc): ghi contact + thread ("auto-collected").
 * Đọc config mới nhất từ DB mỗi tin để sửa policies từ dashboard ăn ngay.
 *
 * Async vì store đi qua cổng DB async (PHASE-0.80 P-4) - listener bọc bằng
 * `Promise.resolve(onMessage(...)).catch(...)` nên lỗi ném ra vẫn được log.
 * Thứ tự các bước GIỮ NGUYÊN như bản đồng bộ: ghi contact/thread -> self-echo
 * -> shouldRespond -> enqueue; các bước ghi được `await` để tin sau không vượt
 * tin trước trong history.
 */
export async function routeIncomingMessage(
  accountId: string,
  api: API,
  selfId: string,
  raw: unknown,
): Promise<void> {
  const found = await getAccount(accountId);
  if (!found) return;
  let config: AccountConfig = found;

  const msg = parseIncomingMessage(config.id, selfId, raw, getTuning("ZALO_IMAGE_QUALITY"));
  // PHASE-0.81 A4.1: mốc t_recv của lượt (tin đầu của batch)
  markReceived(msg);

  // Chạy TRƯỚC mọi nhánh return bên dưới: tin thiếu threadId bị bỏ qua lặng lẽ
  // ở ngay dòng dưới, không cảnh báo ở đây thì không còn chỗ nào biết
  reportPayloadAnomalies(config.id, msg);

  // [2026-11-12 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-6 — danh bạ tên → uid của nhóm: người gửi + người được @, chạy cho MỌI tin nhóm (kể cả tin chỉ ghi passive) trước mọi nhánh return
  if (msg.isGroup && !msg.isSelf && msg.threadId) {
    noteGroupMembers(groupKey(config.id, msg.threadId), [
      ...(msg.senderId && msg.senderName ? [{ uid: msg.senderId, name: msg.senderName }] : []),
      ...(msg.mentions ?? []),
    ]);
  }

  // Tiếng vọng của chính tin bot vừa gửi - nguồn DUY NHẤT có cliMsgId thật để
  // khớp với msgId từ response sendMessage (xem self-echo-registry.ts). Chạy
  // VÔ ĐIỀU KIỆN, trước cả nhánh isSelf bị bỏ qua bên dưới - lỡ mất echo này
  // thì undo_message không bao giờ thu hồi được tin vừa gửi.
  if (msg.isSelf && msg.msgId && msg.cliMsgId) {
    recordSelfEcho(config.id, msg.msgId, msg.cliMsgId);
  }

  // PHASE-0.80: tiếng vọng tin CHÍNH NICK gửi. Tin của bot đã đi `bot_reply`
  // nên không forward; tin nhân viên gửi qua `/wp/outbound` forward `origin=crm`
  // (parity zca `mapping.direction=out`); còn lại là chủ nick gõ trên điện thoại.
  if (msg.isSelf && msg.threadId && isHubAccount(config.id)) {
    const nguon = takeOutboundOrigin(config.id, msg.msgId);
    if (nguon === undefined && ownSendInFlight(config.id, msg.threadId)) {
      // PHASE-0.81 P0-6: echo về trước khi chính nick (bot / nhân viên CRM) ghi xong msgId ⇒ quyết sau khi lần gửi
      // đó xong. KHÔNG chặn listener (tin khách tới cùng lúc vẫn đi tiếp).
      const acc = config;
      void whenOwnSendsSettle(acc.id, msg.threadId)
        .then(async () => {
          const sau = takeOutboundOrigin(acc.id, msg.msgId);
          if (sau !== "bot") {
            await emitHubEvent(acc.id, buildInboundForward(acc, msg, sau === "crm" || sau === "cake" ? "crm" : "native_zalo", "self", await groupNameForForward(acc.id, api, msg)));
            if (sau !== "cake") await emitCakeTouch(acc, msg, sau === "crm" ? "crm" : "native_zalo", await groupNameForForward(acc.id, api, msg)); // S018-7: tin của chính lệnh Cake không phát lại // [2026-11-26 06:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-5
          }
        })
        .catch((err) => log.warn({ err: String(err) }, "Không xử lý được tiếng vọng đến sớm"));
    } else if (nguon !== "bot") {
      await emitHubEvent(config.id, buildInboundForward(config, msg, nguon === "crm" || nguon === "cake" ? "crm" : "native_zalo", "self", await groupNameForForward(config.id, api, msg)));
      if (nguon !== "cake") await emitCakeTouch(config, msg, nguon === "crm" ? "crm" : "native_zalo", await groupNameForForward(config.id, api, msg)); // S018-7: tin của chính lệnh Cake không phát lại // [2026-11-26 06:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-5
    }
  }

  // [2026-10-07 01:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-23 — mã BIZ ###### của owner-uid-claim@1: tiêu thụ TRƯỚC mọi ghi chép
  // (contact/thread, CRM forward, history, lượt AI); lỗi DB ⇒ tin đi tiếp như thường
  const daNhanClaim = await bizcityOwnerClaimIntake(config, api, msg).catch((err) => {
    log.warn({ accountId: config.id, err: err instanceof Error ? err.name : "error" }, "owner_claim.intake_failed");
    return false;
  });
  if (daNhanClaim) return;

  if (!msg.isSelf && msg.threadId) {
    // "Đã nhận" cho MỌI tin về tới listener, kể cả tin sắp bị lọc - client Zalo
    // thật cũng báo nhận tự động, không phụ thuộc người dùng có đọc hay không
    sendDeliveredReceipt(api, msg);
    await recordContactActivity(config.id, msg.senderId, msg.senderName);
    await recordThreadActivity({
      accountId: config.id,
      threadId: msg.threadId,
      threadType: msg.threadType,
      displayName: msg.isGroup ? "" : msg.senderName,
      lastSenderName: msg.senderName,
    });
    if (msg.isGroup && !(await hasDisplayName(config.id, msg.threadId))) {
      void resolveGroupName(config.id, api, msg.threadId);
    }
    // PHASE-0.120 D120-16: người/nhóm chưa từng nhắn mà chủ đã nhờ gửi vừa nhắn tới ⇒ hỏi lại chủ (chạy nền, không chặn tin)
    void onInboundForOutreach({ accountId: config.id, ownerUserId: config.ownerUserId ?? "", api, threadId: msg.threadId, senderId: msg.senderId });
  }

  // Phát hiện dồn dập/spam trong nhóm (bot rác trả lời vô hạn...) - chạy NỀN,
  // độc lập hoàn toàn với allowlist/shouldRespond bên dưới: phải đếm được cả
  // tin sẽ bị lọc, vì bot rác thường không @mention ai. Không bao giờ được
  // làm vỡ đường nhận tin chính.
  void xuLyDonDapNhom(config, api, msg).catch((err) =>
    log.warn({ accountId: config.id, threadId: msg.threadId, err }, "Xử lý dồn dập nhóm lỗi"),
  );

  // D-ZA-2: số của tenant chưa từng nhận cấu hình (đẩy bị lỡ, cell mới) ⇒ kéo qua Hub ngay.
  // PHASE-0.81 A5.4 (S81-S4): CHỜ tối đa 2 s để lượt đầu dùng đúng Bot Studio của site; quá hạn ⇒ tiếp tục với persona
  // mặc định của cell (D-S81-4), việc kéo vẫn chạy nền. Tenant đã có cấu hình trả null ngay (nhớ trong bộ nhớ).
  if (!msg.isSelf && isHubAccount(config.id)) {
    const keo = reconcileIfUnconfigured(config.id).catch((err) => {
      log.warn({ accountId, err }, "Kéo cấu hình tenant lỗi");
      return null;
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ketQua = await Promise.race([keo, new Promise<"timeout">((res) => (timer = setTimeout(() => res("timeout"), FIRST_PULL_WAIT_MS)))]);
    if (timer) clearTimeout(timer);
    if (ketQua === "applied") config = (await getAccount(accountId)) ?? config;
  }

  let decision = shouldRespond(config, msg, await isBotEnabled(config.id, msg.threadId));
  // Cổng của PHASE-0.80 (mode manual, AI tắt, on-behalf bị từ chối, ngoài giờ
  // trực, nhân viên vừa gõ) - chỉ hạ từ "trả lời" xuống "ghi history", không
  // bao giờ nâng ngược. Tin vẫn forward về CRM kèm lý do.
  if (decision.respond) {
    const chan = await lyDoChanBot(config, msg.threadId);
    if (chan) decision = { respond: false, record: true, reason: chan };
    // PHASE-0.81 A2.6: bị từ chối QUYỀN AI ⇒ vẫn có một lượt im lặng trên Trace (E6), không chỉ lý do ở CRM
    if (chan && isHubAccount(config.id)) void recordGatedTurn(config.id, msg.threadId, chan, receivedAtOf(msg));
    // [2026-11-14 11:17 PM Johnny Chu - Chu Hoàng Anh] R-ERROR-UX — the owner's 1-1 message stopped by the AI-permission gate is answered by ONE fixed notice (no model), never silence
    if (chan?.startsWith("ai_denied:")) {
      void maybeNotifyAiDenied({ api, accountId: config.id, ownerUserId: config.ownerUserId, senderId: msg.senderId, threadId: msg.threadId, threadType: msg.threadType, isGroup: msg.isGroup }, chan)
        .catch((err) => log.warn({ accountId: config.id, err: String(err) }, "Không gửi được thông báo gói hết hạn mức"));
    }
  }
  // Forward MỌI tin đến (kể cả bị lọc) cho Hub → WP (01 §3.1 bước 2) - ghi
  // outbox trước, worker gửi sau, không chặn đường tin.
  if (!msg.isSelf && msg.threadId && isHubAccount(config.id)) {
    await emitHubEvent(config.id, buildInboundForward(config, msg, "customer", decision.respond ? "" : decision.reason, await groupNameForForward(config.id, api, msg)));
    await emitCakeTouch(config, msg, "customer", await groupNameForForward(config.id, api, msg)); // [2026-11-26 06:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-5
  }
  // [2026-10-19 10:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W3 — sổ ghi chép nhóm: đếm tin của nhóm ĐANG THEO DÕI (mọi tin, kể cả không @); đủ N / im 2 giờ ⇒ job ghi brief (không chặn tin)
  if (msg.isGroup && !msg.isSelf && msg.threadId) noteGroupMessage(config, msg.threadId);
  // [2026-11-16 09:04 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 V4 — báo site chủ có trong nhóm không (chọn cột ma trận lưu); nền, không chặn tin
  if (msg.isGroup && !msg.isSelf && msg.threadId && isHubAccount(config.id)) {
    void reportOwnerPresence(config, msg.threadId, { readMemberIds: zcaMemberReader(api) }).catch(() => undefined);
  }

  if (!decision.respond) {
    if (decision.record) {
      await ghiVaoHistory(config, api, msg);
    }
    log.debug(
      { accountId: config.id, threadId: msg.threadId, reason: decision.reason },
      decision.record ? "Ghi passive, không trả lời" : "Bỏ qua tin",
    );
    return;
  }

  const threadKey = `${config.id}:${msg.threadId}`;
  // PHASE-0.81 A7.1 (R-GS-7a): tin ĐẦU của batch khởi động lấy trước profile + context Guru, song song với debounce
  if (isHubAccount(config.id)) {
    const agent = await getAgentForAccount((await getThreadAgentId(config.id, msg.threadId)) ?? config.agentId);
    startTurnContext(threadKey, { agent, tenantId: tenantOfTurn(config, agent), accountId: config.id, threadId: msg.threadId, query: msg.text.slice(0, 2000) });
  }
  const cfg = config;
  // Chờ gộp THEO ACCOUNT (Bot Studio gửi `debounce_seconds` cho từng số): ở đây chưa có ngữ cảnh lượt nên `getTuning`
  // chỉ thấy giá trị toàn cell - trước PHASE-0.81 cài đặt theo số không bao giờ có hiệu lực. DL-19: kèm trần chờ gộp.
  const daNhan = enqueueMessage(
    threadKey,
    msg,
    (batch) => processBatch(cfg, api, batch),
    getTuningForAccount(cfg.id, "MESSAGE_BATCH_DEBOUNCE_MS"),
    getTuningForAccount(cfg.id, "MESSAGE_BATCH_MAX_WAIT_MS"),
  );

  // Chạm trần hàng chờ. Tin không tới được `processBatch` - mà đó là nơi DUY
  // NHẤT ghi history cho nhánh có-trả-lời - nên phải tự ghi ở đây. Không ghi
  // thì tin biến mất khỏi cả cuộc hội thoại lẫn trí nhớ của bot, trong khi
  // `sendDeliveredReceipt` bên trên đã báo "đã nhận" và người ta đinh ninh bot
  // có nghe. Với bot cá nhân, im lặng nuốt một câu người ta đã nói là kết cục
  // tệ nhất - cùng lý do đã chốt cho job lịch hẹn trễ hạn.
  //
  // ĐÁNH ĐỔI đã biết: dòng này ghi NGAY, còn batch đang đỗ thì mãi tới lúc lượt
  // chạy xong mới ghi - nên trong history tin bị bỏ nằm TRƯỚC những tin đến
  // trước nó. Chấp nhận: sai thứ tự một tin trong một ca bệnh lý vẫn hơn mất
  // hẳn tin đó. Đường passive bên trên vốn đã có đúng tính chất này.
  if (!daNhan) {
    await ghiVaoHistory(config, api, msg);
    log.warn(
      { accountId: config.id, threadId: msg.threadId },
      "Tin bị bỏ khỏi lượt vì hàng chờ chạm trần - đã ghi vào history để bot còn biết",
    );
  }

  // Bot đã bận rất lâu thì nói một câu cho người ta biết vẫn đang làm. Hàm này
  // tự quyết có đáng gửi hay không (xem `busy-wait-notice.ts` - mặc định chỉ
  // gửi sau khi dấu "đang nhập..." đã tắt). Fire-and-forget và tự nuốt lỗi:
  // đây là việc phụ, không được làm chậm đường nhận tin.
  void maybeNotifyBusyWait({
    api,
    threadKey,
    threadId: msg.threadId,
    threadType: msg.threadType,
  }).catch((err) => log.debug({ threadId: msg.threadId, err }, "Gửi câu trấn an thất bại"));
}

/**
 * Ghi 1 tin vào history ngay lập tức.
 *
 * Ảnh tải xong (async) mới gắn vào row qua id - `persistBatchImages` không bao
 * giờ reject nên fire-and-forget được. Tin nhắn THOẠI cùng nếp: ghi NGAY với
 * chữ tạm (`describeForHistory` khi `msg.text` còn rỗng), phiên âm xong mới
 * `setMessageContent` cập nhật lại - KHÔNG chặn đường ghi chỉ để chờ STT.
 *
 * Đo thật 2026-09-03: đây là ĐƯỜNG DUY NHẤT tin thoại gửi trong group KHÔNG
 * kèm @mention đi qua (nhánh "ghi passive" của `shouldRespond`) -
 * `processBatch`/`transcribeBatchVoice` chỉ chạy ở nhánh CÓ trả lời. Thiếu
 * bước phiên âm ở đây thì tin thoại passive nằm lại trong history MÃI MÃI
 * dưới dạng "[tin nhắn thoại]" chưa dịch - lượt sau dù có @mention, agent đọc
 * lại đúng chuỗi rác đó từ history chứ không phải nội dung thật đã nói. Áp
 * dụng ĐÚNG bài học đó cho file đính kèm (`readBatchDocuments`) và STICKER
 * (`resolveBatchStickers`) ngay từ đầu, không đợi bug thật như voice.
 */
async function ghiVaoHistory(config: AccountConfig, api: API, msg: ParsedMessage): Promise<void> {
  const rowId = await appendMessage(config.id, msg.threadId, {
    role: "user",
    content: describeForHistory(msg),
    senderName: msg.senderName,
    senderId: msg.senderId,
  });
  if (msg.images.length > 0) {
    void persistBatchImages(config.id, [msg]).then(() => setMessageImages(rowId, imagePathsOf(msg.images)));
  }
  if (msg.voiceUrl) {
    const agent = await getAgentForAccount((await getThreadAgentId(config.id, msg.threadId)) ?? config.agentId);
    void transcribeBatchVoice(
      { tenantId: config.tenantId, agent },
      [msg],
      undefined,
      undefined,
      { accountId: config.id, threadId: msg.threadId },
    ).then(() => setMessageContent(rowId, describeForHistory(msg)));
  }
  if (msg.documentUrl) {
    void readBatchDocuments([msg], undefined, undefined, { tenantId: config.tenantId }, { accountId: config.id }).then(() =>
      setMessageContent(rowId, describeForHistory(msg)),
    );
  }
  if (msg.stickerRef) {
    // Tra chi tiết XONG mới biết có ảnh tĩnh hay không (gắn vào msg.images
    // trong lúc tra) - nên persistBatchImages phải lồng SAU, không tự chạy
    // song song như nhánh `msg.images.length > 0` ở trên (tại đây mảng đó
    // vẫn còn rỗng lúc hàm này được gọi).
    void resolveBatchStickers(api, [msg]).then(async () => {
      await setMessageContent(rowId, describeForHistory(msg));
      if (msg.images.length > 0) {
        await persistBatchImages(config.id, [msg]);
        await setMessageImages(rowId, imagePathsOf(msg.images));
      }
    });
  }
}

/** Lấy tên group 1 lần khi gặp lần đầu, cache vào bảng threads */
/**
 * [2026-10-20 08:43 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 — tên nhóm kèm tin forward về site: đã có ở thread ⇒ dùng; chưa có ⇒ hỏi zca tối đa 2 s (quá hạn ⇒ bỏ trường,
 * việc đọc vẫn chạy nền và tin SAU sẽ mang tên). Không bao giờ ném — tin vẫn phải đi.
 */
export async function groupNameForForward(accountId: string, api: API, msg: { isGroup: boolean; threadId: string }, waitMs = 2000): Promise<string> {
  if (!msg.isGroup || !msg.threadId) return "";
  try {
    const have = await getThreadDisplayName(accountId, msg.threadId);
    if (have) return have;
    const late = new Promise<string>((r) => setTimeout(() => r(""), waitMs));
    return await Promise.race([resolveGroupName(accountId, api, msg.threadId), late]);
  } catch {
    return "";
  }
}

async function resolveGroupName(accountId: string, api: API, threadId: string): Promise<string> {
  try {
    /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
    const info: any = await api.getGroupInfo(threadId);
    const name = info?.gridInfoMap?.[threadId]?.name ?? info?.name;
    if (name) {
      await setThreadDisplayName(accountId, threadId, String(name));
      return String(name);
    }
  } catch (err) {
    log.debug({ accountId, threadId, err }, "Không lấy được tên nhóm - để trống");
  }
  return "";
}
