/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
/**
 * [2026-10-17 09:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — a spoken "đã nhắn / đã gửi cho chị Trang Hana" is NEVER evidence. Live Zalo 21:00 and 21:09:
 * the assistant said "Em đã nhắn tin cho Trang Hana như sau" and then "Em đã xác nhận và gửi tin nhắn … tới chị Trang Hana ✅ … Em sẽ thông báo ngay khi có phản hồi"
 * with no find_recipient / send_to_contact / approve_outbound call — nothing reached Zalo. Same net as unbacked-ledger-claim: when the final text CLAIMS a message
 * went to a THIRD PARTY and `approve_outbound` did not really send or schedule in this turn, the claim is replaced by a plain correction. Pure module.
 */

/** the person after "cho / tới / đến": a title + Capitalised name ("chị Trang Hana", "anh Nam", "nhóm Kinh doanh") or a bare Capitalised name ("Trang Hana"). A bare "cho anh" (the owner) is NOT a third party. */
// [2026-10-18 00:05 AM Johnny Chu - Chu Hoàng Anh] ca 23:28: "em đã gửi thành công tin nhắn tới **Tranghana Nutritionist**" lọt lưới vì dấu ** (markdown đậm) chen giữa "tới" và tên - cho phép ký tự bọc * _ " “ « ( trước tên
const THIRD_PARTY = String.raw`(?:cho|tới|đến)\s+[*_"“«(]*(?:(?:chị|em|bạn|cô|chú|bác|nhóm|công\s+ty|khách|anh)\s+[*_"“«(]*)?\p{Lu}[\p{L}]+`;

/** "đã nhắn tin cho Trang Hana", "đã xác nhận và gửi tin nhắn nhắc lịch … tới chị Trang", "vừa gửi file cho anh Nam" */
const CLAIM = new RegExp(String.raw`(?<!\p{L})(?:[đĐ]ã|[vV]ừa)\s+(?:xác\s+nhận\s+và\s+)?(?:nhắn|gửi|nhắc)(?!\p{L})[^.\n]{0,120}?${THIRD_PARTY}`, "u"); // no `i` flag: it would make \p{Lu} match lowercase

export const UNBACKED_OUTREACH_NOTICE =
  'Em xin đính chính: em CHƯA gửi tin nào cho ai cả — tin vừa rồi của em là sai, anh đừng dựa vào nó. Anh nhắn lại người cần gửi; em sẽ tìm trong danh bạ, soạn bản nháp cho anh xem, anh trả lời "gửi" thì em mới gửi thật và báo lại ai đã nhận.';

/**
 * [2026-10-18 00:15 AM Johnny Chu - Chu Hoàng Anh] ca 23:50: "đã **gửi lại tin nhắn** tới **Tranghana Nutritionist**" - markdown đậm bao cả cụm động từ lẫn tên và lọt lưới lần thứ hai.
 * Bỏ ký tự định dạng (* _ ` ~) khỏi chữ trước khi so mẫu thay vì vá từng chỗ chen giữa. Chỉ dùng để KIỂM; câu gửi đi vẫn là bản gốc.
 */
const plain = (text: string): string => text.normalize("NFC").replace(/[*_`~]+/g, "");

type ToolStep = { toolResults?: { toolName?: string; output?: unknown }[] };

/** true when `approve_outbound` really sent or scheduled to at least one person in this turn */
export function turnHasRealOutreachSend(steps: readonly ToolStep[] | undefined): boolean {
  for (const s of steps ?? []) {
    for (const r of s.toolResults ?? []) {
      if (r.toolName !== "approve_outbound") continue;
      let o = r.output as unknown;
      if (o && typeof o === "object" && "value" in o) o = (o as { value: unknown }).value;
      if (typeof o === "string") {
        try {
          o = JSON.parse(o);
        } catch {
          continue;
        }
      }
      if ((o as { ok?: unknown } | null)?.ok === true && !(o as { cancelled?: unknown }).cancelled) return true;
    }
  }
  return false;
}

export function claimsOutreachSend(text: string): boolean {
  return CLAIM.test(plain(text));
}

/** the text to send: unchanged unless it claims a send to someone else that nothing backed */
export function guardUnbackedOutreachClaim(text: string, steps: readonly ToolStep[] | undefined): { text: string; replaced: boolean } {
  if (!claimsOutreachSend(text) || turnHasRealOutreachSend(steps)) return { text, replaced: false };
  return { text: UNBACKED_OUTREACH_NOTICE, replaced: true };
}

/**
 * [2026-10-17 09:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — the same live turn (21:36) also said "Đã gửi tin nhắn thành công qua Zalo … Tin nhắn gửi đi lúc [17/10 - 16:09]",
 * "Đã lập lịch nhắc tự động vào 19h00" and (next turn) "em đã tìm kiếm trong danh bạ … không tìm thấy" — a made-up time, a reminder nobody created, a search nobody ran.
 * Three more claims, each backed only by its OWN tool in the turn.
 */
const SENT_OK = /(?<!\p{L})(?:[đĐ]ã\s+gửi\s+(?:tin\s+nhắn\s+)?thành\s+công|[đĐ]ã\s+gửi\s+xong)/u;
const SCHEDULED = /(?<!\p{L})(?:[đĐ]ã|[vV]ừa)\s+(?:lập|đặt|tạo|hẹn)\s+lịch\s+(?:nhắc|hẹn|gửi)/u;
// [2026-10-17 10:05 PM Johnny Chu - Chu Hoàng Anh] lượt 21:48/21:49: "em đang tìm kiếm trong hệ thống…" + "không tìm thấy contact nào" - cũng là kết quả tra cứu bịa
const SEARCHED = /(?<!\p{L})(?:(?:[đĐ]ã|[vV]ừa|[đĐ]ang)\s+tìm(?:\s+kiếm)?\s+(?:trong\s+)?(?:danh\s+bạ|hệ\s+thống)|không\s+(?:tìm\s+)?thấy\s+(?:danh\s+bạ|contact|người\s+nào))/u;

export const UNBACKED_SCHEDULE_NOTICE =
  "Em xin đính chính: em CHƯA đặt lịch nhắc nào cả — tin vừa rồi của em là sai, anh đừng dựa vào nó. Anh nhắn lại giờ cần nhắc, em đặt xong sẽ báo mã lịch để anh kiểm tra.";
export const UNBACKED_SEARCH_NOTICE =
  "Em xin đính chính: em CHƯA tra danh bạ lần nào trong tin vừa rồi — kết quả em nói là không có thật. Anh nhắn lại tên người cần tìm, em tra rồi báo đúng kết quả.";

function toolRan(steps: readonly ToolStep[] | undefined, match: (name: string) => boolean): boolean {
  return (steps ?? []).some((s) => (s.toolResults ?? []).some((r) => typeof r.toolName === "string" && match(r.toolName)));
}

/** all the "spoken proof" nets for owner outreach, strongest correction first */
/** `preLookupRan`: the cell itself ran find_recipient before the model turn (agent-loop `traSanCuaLuot`) - that IS a real lookup, so a spoken "đã tìm trong danh bạ" is backed */
export function guardUnbackedOutreachClaims(text: string, steps: readonly ToolStep[] | undefined, opts: { preLookupRan?: boolean } = {}): { text: string; replaced: boolean } {
  const sent = guardUnbackedOutreachClaim(text, steps);
  if (sent.replaced) return sent;
  const t = plain(text);
  if (SENT_OK.test(t) && !turnHasRealOutreachSend(steps)) return { text: UNBACKED_OUTREACH_NOTICE, replaced: true };
  if (SCHEDULED.test(t) && !turnHasRealOutreachSend(steps) && !toolRan(steps, (n) => n === "schedule_task" || /schedul|remind/i.test(n))) {
    return { text: UNBACKED_SCHEDULE_NOTICE, replaced: true };
  }
  if (SEARCHED.test(t) && !opts.preLookupRan && !toolRan(steps, (n) => n === "find_recipient")) return { text: UNBACKED_SEARCH_NOTICE, replaced: true };
  return { text, replaced: false };
}
