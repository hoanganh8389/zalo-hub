/**
 * Bizcity Central Brain - intake mã BIZ ###### (owner-uid-claim@1, doc 71 §4.7 G-1…G-6): chạy TRƯỚC lượt chat của một tin 1-1.
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-07 01:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-23 — tin đã xử lý không vào AI, history, CRM, knowledge; nội dung không bao giờ ghi log
import { createHash, timingSafeEqual } from "node:crypto";
import { ThreadType, type API } from "zca-js";
import { beginOwnSend, recordOutboundOrigin } from "../hub-sink/outbound-origin-registry.js";
import { enqueueSend } from "../middleware/rate-limiter.js";
import { createLogger } from "../shared/logger.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";
import {
  bizcityBumpOwnerClaimAttempt,
  bizcityMarkOwnerClaimClaimed,
  bizcityNormalizeOwnerClaimCode,
  bizcityPendingOwnerClaim,
  OWNER_CLAIM_CODE_RE,
  type OwnerClaimRole,
} from "./owner-claim-store.js";

const log = createLogger("owner-claim");

/** Văn bản cố định của fixture `cell_reply_text` - không qua model */
export const OWNER_CLAIM_REPLY = {
  owner: "Đã nhận Zalo này là chủ của số trên website {site_name}. Trợ lý sẽ nhắc lịch và nhận lệnh từ Zalo này.",
  staff: "Đã nhận Zalo này cho tài khoản của bạn trên website {site_name}. Trợ lý sẽ nhắc lịch và nhận lệnh từ Zalo này.",
  wrong_or_expired: "Mã chưa đúng hoặc đã hết hạn. Lấy mã mới trên website rồi nhắn lại.",
} as const;

export const OWNER_CLAIM_WRONG_REPLY_GAP_MS = 60_000;

export function bizcityOwnerClaimReplyText(role: OwnerClaimRole, siteName: string): string {
  return OWNER_CLAIM_REPLY[role].replace("{site_name}", siteName);
}

/** 1.1.0 (S97-B5): `greeting` của site khi có, không thì văn bản cố định 1.0 */
export function bizcityOwnerClaimReplyFor(claim: { role: OwnerClaimRole; site_name: string; greeting?: string }): string {
  const g = (claim.greeting ?? "").trim();
  return g !== "" ? g : bizcityOwnerClaimReplyText(claim.role, claim.site_name);
}

const lastWrongReplyAt = new Map<string, number>();

export function bizcityResetOwnerClaimIntake(): void {
  lastWrongReplyAt.clear();
}

export type OwnerClaimIntakeDeps = { now?: () => Date };

function sameHex(a: string, b: string): boolean {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b.toLowerCase(), "hex");
  return x.length === 32 && y.length === 32 && timingSafeEqual(x, y);
}

async function sendSystem(accountId: string, api: API, threadId: string, text: string): Promise<void> {
  const done = beginOwnSend(accountId, threadId);
  try {
    const r = (await enqueueSend(`${accountId}:${threadId}`, () => api.sendMessage({ msg: text }, threadId, ThreadType.User))) as { message?: { msgId?: unknown } } | null;
    const msgId = r?.message?.msgId;
    if (msgId !== undefined && msgId !== null) recordOutboundOrigin(accountId, String(msgId), "bot");
  } catch (err) {
    log.warn({ accountId, err: err instanceof Error ? err.name : "error" }, "owner_claim.reply_failed");
  } finally {
    done();
  }
}

/**
 * true = tin đã thuộc về claim (người gọi dừng tại đây); false = tin đi tiếp y như hôm nay.
 * Hình dạng mã được kiểm TRƯỚC khi đụng DB nên tin thường không tốn truy vấn nào.
 */
export async function bizcityOwnerClaimIntake(account: { id: string }, api: API, msg: ParsedMessage, deps: OwnerClaimIntakeDeps = {}): Promise<boolean> {
  if (msg.isSelf || msg.isGroup || !msg.threadId || !msg.senderId) return false;
  const code = bizcityNormalizeOwnerClaimCode(msg.text ?? "");
  if (!OWNER_CLAIM_CODE_RE.test(code)) return false;
  const now = deps.now?.() ?? new Date();
  const claim = await bizcityPendingOwnerClaim(account.id, now);
  if (!claim) return false;

  const digest = createHash("sha256").update(code).digest("hex");
  if (sameHex(digest, claim.code_sha256) && (await bizcityMarkOwnerClaimClaimed(claim.claim_id, msg.senderId, now))) {
    log.info({ claimId: claim.claim_id, accountId: account.id, status: "claimed" }, "owner_claim.intake");
    // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.97 S97-B5 — 1.1.0: câu chào site soạn (vai + quyền) thắng văn bản cố định
    await sendSystem(account.id, api, msg.threadId, bizcityOwnerClaimReplyFor(claim));
    return true;
  }

  const status = await bizcityBumpOwnerClaimAttempt(claim.claim_id, now);
  log.info({ claimId: claim.claim_id, accountId: account.id, status }, "owner_claim.intake");
  const key = `${account.id}:${msg.senderId}`;
  const last = lastWrongReplyAt.get(key) ?? 0;
  if (now.getTime() - last >= OWNER_CLAIM_WRONG_REPLY_GAP_MS) {
    if (lastWrongReplyAt.size > 5_000) lastWrongReplyAt.clear();
    lastWrongReplyAt.set(key, now.getTime());
    await sendSystem(account.id, api, msg.threadId, OWNER_CLAIM_REPLY.wrong_or_expired);
  }
  return true;
}
