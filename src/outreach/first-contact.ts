// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-17 11:12 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B12 — người chưa từng nhắn vừa nhắn tới ⇒ hỏi lại chủ (D120-16 §3, chủ chốt Q120-7).
import type { API } from "zca-js";
import { getTuning } from "../config/runtime-tuning-settings.js";
import { createLogger } from "../shared/logger.js";
import { deliverToThread } from "./deliver-to-thread.js";
import { listWaitingDrafts, reopenWaitingDraft } from "./outreach-store.js";

const log = createLogger("outreach-first-contact");

/**
 * Số nào CÓ nháp đang đợi người nhắn tới lần đầu. undefined = chưa biết (sau khởi động) ⇒ hỏi DB một lần.
 * Không có map này thì MỌI tin đến của mọi số đều tốn một câu SELECT chỉ để thấy "không có gì".
 */
const hasWaiting = new Map<string, boolean>();

export function markAccountHasWaitingDraft(accountId: string): void {
  hasWaiting.set(accountId, true);
}

/** Chỉ cho test */
export function resetFirstContactMemo(): void {
  hasWaiting.clear();
}

/**
 * Gọi cho mọi tin đến (không phải tin của chính số). Người/nhóm trong một nháp `waiting_first_contact` vừa có tin ⇒
 * nháp chuyển về `pending` và cell nhắn RIÊNG cho chủ hỏi có gửi không. KHÔNG tự gửi cho người kia (D120-16).
 * Không bao giờ ném - đây là đường phụ, không được làm vỡ đường nhận tin.
 */
export async function onInboundForOutreach(
  p: { accountId: string; ownerUserId: string; api: API; threadId: string; senderId: string },
  now: Date = new Date(),
): Promise<number> {
  try {
    if (!p.ownerUserId || p.senderId === p.ownerUserId || hasWaiting.get(p.accountId) === false) return 0;
    const waiting = await listWaitingDrafts(p.accountId, now);
    if (waiting.length === 0) {
      hasWaiting.set(p.accountId, false);
      return 0;
    }
    hasWaiting.set(p.accountId, true);
    let asked = 0;
    for (const d of waiting) {
      const hit = d.recipients.find((r) => r.threadId === p.threadId);
      if (!hit || d.ownerThreadId !== p.ownerUserId) continue;
      if (!(await reopenWaitingDraft(d.id, getTuning("OUTREACH_DRAFT_TTL_MINUTES"), now))) continue;
      const text =
        `${hit.name} vừa nhắn tới số này. Nội dung em đã soạn sẵn cho ${hit.name}:\n\n"${d.body}"\n\n` +
        `Gõ "gửi" để em gửi (mã nháp ${d.code}), hoặc "huỷ" để bỏ.`;
      const r = await deliverToThread({
        accountId: p.accountId,
        api: p.api,
        threadId: p.ownerUserId,
        threadType: 0,
        text,
        traceRef: `outreach-ask:${d.id}`,
        now,
        countAccountCap: false,
      });
      if (r.ok) asked++;
      else log.warn({ accountId: p.accountId, block: r.block }, "Không hỏi lại chủ được về nháp chờ người nhắn tới");
    }
    return asked;
  } catch (err) {
    log.warn({ accountId: p.accountId, err }, "Kiểm nháp chờ người nhắn tới lỗi");
    return 0;
  }
}
