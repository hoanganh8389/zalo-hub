/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-15 03:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B2 — ghi hàng `activity` (0 token) vào CHÍNH sổ cái token khi tin đã tới / không tới kênh
//
// R-ACTIVITY-3: đếm cái khách NHẬN ĐƯỢC, không đếm lần gọi LLM. Mỗi lượt tối đa MỘT hàng mỗi `activity_code` (`ref_request_id = act:<turn>:<code>`): `deliverChatReply` gọi nhiều lần
// cho một lượt (stream từng đoạn) ⇒ lần hai là `duplicate`, không đếm thêm. Không ném: đo hoạt động hỏng không được làm hỏng lượt đã trả lời.
// Chỉ lượt CÓ danh tính (phạm vi usage đang mở) mới ghi — câu gửi ngoài lượt (lệnh thủ công, lịch) không phải "khách được trả lời".
// Không có sự kiện Hub: site nhận hàng này qua đường `usage-ledger@1` có sẵn (cùng account_seq), nên không đổi outbox, không đổi tiền.
import { getDb } from "../../db/index.js";
import type { ActivityCode } from "../ledger/ledger-math.js";
import { appendLedgerRow } from "../ledger/ledger-store.js";
import { resolvePolicy } from "../ledger/token-policy.js";
import { currentUsageIdentity, identityOfTurn, systemIdentityOf, type UsageIdentity } from "../ledger/usage-identity.js";
import { contactOut } from "../../agent/contact-ref.js";
import { brainLogger } from "../log.js";
import { ownerUserRefOf } from "../identity/user-ref.js";

const log = brainLogger("activity");

/** Công tắc lùi: `ACTIVITY_ROWS=off` ⇒ không ghi hàng activity (bản tin vẫn chạy, chỉ thiếu số nhóm/đã giao). Mặc định bật. */
export const activityRowsEnabled = (): boolean => (process.env.ACTIVITY_ROWS ?? "on").toLowerCase() !== "off";

/**
 * [2026-10-15 07:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B2 — hàng `reply_delivered` cho kênh ngoài (Messenger, Composio…) sau khi kênh NHẬN câu trả lời.
 * Chạy NGOÀI phạm vi usage của lượt (người gọi gọi sau khi Graph gửi xong) nên dựng lại danh tính khách từ chính thân thư: cùng `contactOut()` với hàng llm của lượt
 * ⇒ cùng `contact_ref`. Mỗi cụm tin một hàng (`turnId` = trace_id của tin cuối). Không ném.
 */
export async function recordChannelReplyActivity(i: {
  tenantId: number;
  accountId: string;
  platform: string;
  channelRef: string;
  threadId: string;
  contactChannelRef: string;
  contactUid: string;
  turnId: string;
  code: ActivityCode;
  eventKind?: UsageIdentity["eventKind"];
}): Promise<"written" | "duplicate" | "skipped"> {
  if (!i.turnId) return "skipped";
  return recordReplyActivity({
    tenantId: i.tenantId,
    accountId: i.accountId,
    turnId: i.turnId,
    code: i.code,
    identity: identityOfTurn({
      platform: i.platform,
      channelRef: i.channelRef,
      threadId: i.threadId,
      role: "customer",
      userHash: "",
      contactPlatformRef: contactOut(i.tenantId, i.platform, i.contactChannelRef, i.contactUid).platform_ref,
      surface: "channel",
      ...(i.eventKind ? { eventKind: i.eventKind } : {}),
    }),
  });
}

export async function recordReplyActivity(i: {
  tenantId: number;
  accountId: string;
  turnId: number | string;
  code: ActivityCode;
  /** vắng ⇒ danh tính của phạm vi lượt đang chạy; không có ⇒ không ghi */
  identity?: UsageIdentity;
  /** nơi lượt diễn ra khi caller biết rõ hơn danh tính (vd Zalo nhóm) */
  threadKind?: UsageIdentity["threadKind"];
  /** chỉ test */
  at?: Date;
}): Promise<"written" | "duplicate" | "skipped"> {
  if (i.tenantId < 0 || !activityRowsEnabled()) return "skipped";
  const base = i.identity ?? currentUsageIdentity();
  if (!base) return "skipped";
  // Chỉ KHÁCH được tính là "khách được trả lời"; chủ / nhân viên / hệ thống không ghi (chống cày, luật 6)
  if (base.actorRole !== "customer") return "skipped";
  try {
    const at = i.at ?? new Date();
    const identity: UsageIdentity = i.threadKind ? { ...base, threadKind: i.threadKind } : base;
    const policy = await resolvePolicy(i.tenantId, at);
    const ownerUserRef = await ownerUserRefOf(i.tenantId, i.accountId); // [2026-10-16 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I3
    let outcome: "written" | "duplicate" = "written";
    await getDb().withTx(async (tx) => {
      const w = await appendLedgerRow(tx, {
        tenantId: i.tenantId,
        accountId: i.accountId,
        entryKind: "activity",
        refRequestId: `act:${i.turnId}:${i.code}`,
        occurredAt: at,
        turnId: String(i.turnId),
        stepNo: 0,
        provider: "cell",
        model: "activity",
        costE8: null,
        costSource: "none",
        isError: i.code === "reply_failed",
        identity,
        ownerUserRef,
        policy,
        activityCode: i.code,
      });
      if (w.duplicate) outcome = "duplicate";
    });
    return outcome;
  } catch (err) {
    log.warn({ tenantId: i.tenantId, err: err instanceof Error ? err.message : String(err) }, "Không ghi được hàng hoạt động (đo hoạt động bỏ qua, lượt không ảnh hưởng)");
    return "skipped";
  }
}

/**
 * [2026-10-16 06:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S112-B11 — hàng `activity / job_done`: MỘT việc theo lịch / kịch bản Automation đã chạy xong và kết quả đã tới chủ (chat 1-1).
 * Khác `recordReplyActivity` ở chỗ cố ý: người thực hiện là HỆ THỐNG (actor_role = system, không contact) nên không qua cổng "chỉ khách" của luật 6;
 * chống cày bằng khoá: một `run_id` một hàng (`act:<run_id>:job_done`, lần hai là duplicate). Phía đếm: `buildJobs` ⇒ nhãn "automation", 3 điểm.
 * Chỉ gọi khi lượt chạy đạt VÀ kết quả đã giao. Không ném.
 */
export async function recordJobDoneActivity(i: { tenantId: number; accountId: string; runId: string; at?: Date }): Promise<"written" | "duplicate" | "skipped"> {
  if (i.tenantId <= 0 || !i.accountId || !i.runId || !activityRowsEnabled()) return "skipped";
  try {
    const at = i.at ?? new Date();
    const policy = await resolvePolicy(i.tenantId, at);
    const ownerUserRef = await ownerUserRefOf(i.tenantId, i.accountId);
    let outcome: "written" | "duplicate" = "written";
    await getDb().withTx(async (tx) => {
      const w = await appendLedgerRow(tx, {
        tenantId: i.tenantId,
        accountId: i.accountId,
        entryKind: "activity",
        refRequestId: `act:${i.runId}:job_done`.slice(0, 191),
        occurredAt: at,
        turnId: i.runId.slice(0, 64),
        stepNo: 0,
        provider: "cell",
        model: "activity",
        costE8: null,
        costSource: "none",
        isError: false,
        identity: systemIdentityOf(i.accountId),
        ownerUserRef,
        policy,
        activityCode: "job_done",
      });
      if (w.duplicate) outcome = "duplicate";
    });
    return outcome;
  } catch (err) {
    log.warn({ tenantId: i.tenantId, err: err instanceof Error ? err.message : String(err) }, "Không ghi được hàng job_done (đo bỏ qua, việc không ảnh hưởng)");
    return "skipped";
  }
}
