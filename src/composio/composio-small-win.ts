/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-18 07:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.122 S122-B5 (doc 50 §2) — đăng nhập xong là small win: khi một kết nối Composio của CHỦ SỐ vừa chuyển sang ACTIVE,
// cell tự nhắn vào chat 1-1 của chủ một câu cố định + ≤ 3 câu gợi ý (từ `chat_suggestions` của manifest, site gửi kèm lệnh refresh). Không model, không link.
//
// Chỉ gửi tới số mà chủ (ownerAgent.principal.userHash) CHÍNH LÀ người vừa nối (row.ownerUserRef) — người khác trên cùng site không nhận tin về kết nối của ai.
// Một lần cho mỗi kết nối: khoá `sw:<connected_account_id>` trong sổ gửi đi (refresh hai lần, hai tab, khởi động lại giữa chừng ⇒ vẫn một tin).
import { COMPOSIO_TOOLKIT_LABEL, type ComposioToolkit } from "./composio-client.js";
import { sendToOwner } from "./composio-report.js";

/** Câu gợi ý mặc định khi site không gửi (site cũ, manifest chưa có `chat_suggestions`) */
const DEFAULT_SUGGESTIONS: Readonly<Partial<Record<ComposioToolkit, readonly string[]>>> = {
  gmail: ["Tóm tắt 5 email mới nhất của anh", "Tìm email của khách A tuần này", "Soạn trả lời email của khách A, chưa gửi"],
  googledrive: ["Tìm file hợp đồng trong Drive của anh", "Báo giá mới nhất trong Drive là file nào"],
  googlesheets: ["Thu khách A 5 triệu, ghi giúp anh", "Tóm tắt sổ thu chi tháng này"],
  facebook: ["Có bình luận nào mới trên Fanpage không", "Tóm tắt tin nhắn Messenger hôm nay"],
};

/** Gợi ý từ site: chuỗi ngắn, một dòng, không link, ≤ 3. THUẦN. */
export function cleanSuggestions(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((s): s is string => typeof s === "string")
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => s.length >= 4 && s.length <= 120 && !/https?:|www\.|[<>`]/i.test(s))
    .slice(0, 3);
}

/** Câu cố định gửi chủ. THUẦN. */
export function smallWinText(toolkit: ComposioToolkit, accountLabel: string, suggestions: readonly string[], note = ""): string {
  const name = COMPOSIO_TOOLKIT_LABEL[toolkit] ?? toolkit;
  const list = (suggestions.length ? suggestions : (DEFAULT_SUGGESTIONS[toolkit] ?? [])).slice(0, 3);
  const who = accountLabel.trim() ? ` (${accountLabel.trim().slice(0, 60)})` : "";
  return [
    `✅ Đã nối ${name} của Boss${who}. Từ giờ em làm được việc với ${name} khi Boss nhắn.`,
    ...(note.trim() ? [note.trim().slice(0, 240)] : []),
    ...(list.length ? ["Thử ngay, nhắn em một câu:", ...list.map((s, i) => `${i + 1}. "${s}"`)] : []),
    `Nối nhầm tài khoản thì nhắn "mở lại kết nối ${name}".`,
  ].join("\n");
}

/** `ownerUserRef`: chủ của kết nối riêng; kết nối của cửa hàng (Facebook) dùng người vừa bấm nối (caller) */
export type SmallWinRow = { connectedAccountId: string; toolkit: ComposioToolkit; ownerUserRef: string; label: string; note?: string };
export type SmallWinDeps = { send?: (tenantId: number, text: string, key: string, pick: (acc: { ownerAgent?: { principal?: { userHash?: string } | null } | null }) => boolean) => Promise<"sent" | string> };

/**
 * Gửi tin small win cho chủ số đã nối. Không bao giờ ném. Trả "sent" hoặc lý do không gửi:
 * no_person (không biết ai nối) · no_owner_account (người nối không phải chủ số nào) · lý do của sendToOwner.
 */
export async function bizcityComposioSmallWin(tenantId: number, row: SmallWinRow, suggestions: unknown, deps: SmallWinDeps = {}): Promise<"sent" | string> {
  const ref = row.ownerUserRef.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(ref)) return "no_person";
  const text = smallWinText(row.toolkit, row.label, cleanSuggestions(suggestions), row.note ?? "");
  const pick = (acc: { ownerAgent?: { principal?: { userHash?: string } | null } | null }): boolean => (acc.ownerAgent?.principal?.userHash ?? "").toLowerCase() === ref;
  try {
    return await (deps.send ?? ((t, x, k, p) => sendToOwner(t, x, k, p as never, "composio_small_win")))(tenantId, text, `sw:${row.connectedAccountId}`, pick);
  } catch {
    return "send_failed";
  }
}
