import { getTuning } from "../config/runtime-tuning-settings.js";
import type { MentionTarget } from "./send-reply-in-parts.js";
import type { ParsedMessage } from "./zalo-message-parser.js";

/**
 * Tự động tag lại đúng người (hay bot khác) vừa @tag mình trong nhóm - nhưng
 * chặn vòng lặp: A tag B -> B tự tag lại A -> A tự tag lại B -> ... vô hạn nếu
 * CẢ HAI bên đều có logic "được tag thì tag lại". Không có cách nào đoán tin
 * cậy "đầu kia có phải bot không" (cùng lý do `group-flood-detector.ts` chỉ
 * đo NHỊP chứ không đoán danh tính), nên chặn bằng cooldown: tối đa tag lại
 * CÙNG một UID trong CÙNG một thread một lần mỗi cửa sổ, bất kể người hay bot.
 *
 * Thuần bộ nhớ, không bền qua restart - cùng lý do `windows` của
 * group-flood-detector.ts: cửa sổ chỉ vài chục giây, mất khi restart là hành
 * vi chấp nhận được.
 */

type Key = { accountId: string; threadId: string; targetUid: string };

const keyOf = (k: Key): string => `${k.accountId}:${k.threadId}:${k.targetUid}`;

const lanTagLaiCuoi = new Map<string, number>();

/**
 * true = được tag lại lần này (đã GHI NHẬN NGAY trong lúc gọi, trước khi gửi
 * thật) - ghi trước để nhiều lượt xử lý gần nhau (tin chen) không cùng lọt
 * qua cửa kiểm này. false = còn trong cửa sổ chờ, KHÔNG tag lại lần này.
 */
export function coTuTagLaiDuoc(key: Key, now: number): boolean {
  const k = keyOf(key);
  const lanCuoi = lanTagLaiCuoi.get(k);
  const dangCho = lanCuoi !== undefined && now - lanCuoi < getTuning("AUTO_TAG_BACK_COOLDOWN_SECONDS") * 1000;
  if (dangCho) return false;
  lanTagLaiCuoi.set(k, now);
  return true;
}

/**
 * Ai là người cần tag lại trong lượt này - người gửi của tin GẦN NHẤT trong
 * lượt (tin mở đầu hoặc tin chen) mà có @tag bot, trong MỘT NHÓM (DM không có
 * khái niệm mention thật của Zalo). Duyệt ngược vì tin chen thêm vào SAU tin
 * mở đầu - ai tag mình lần cuối mới là người nên nhận lại tag ở câu trả lời.
 */
export function nguoiCanTagLai(msgs: ParsedMessage[]): MentionTarget | undefined {
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i]!;
    if (m.isGroup && m.mentionsMe) return { uid: m.senderId, name: m.senderName };
  }
  return undefined;
}

/** Chỉ dùng cho test - xoá sạch state trong bộ nhớ để mỗi ca test bắt đầu từ 0 */
export function _resetAutoTagBackGuard(): void {
  lanTagLaiCuoi.clear();
}
