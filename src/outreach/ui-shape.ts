// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-17 01:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-C1 — hình dạng danh bạ / sổ gửi thay cho GIAO DIỆN (D120-15): UID 4 ký tự cuối, không số điện thoại.
import type { DirectoryRow } from "./directory-store.js";
import type { OutreachDraft } from "./outreach-store.js";

/** "9876543210123" → "•••0123" */
export function maskUid(uid: string): string {
  const s = uid.replace(/[^0-9A-Za-z]/g, "");
  return s.length > 4 ? `•••${s.slice(-4)}` : s;
}

/** Số điện thoại → "…123" (3 số cuối); quá ngắn ⇒ rỗng */
export function maskPhone(phone: string): string {
  const d = phone.replace(/\D+/g, "");
  return d.length >= 4 ? `…${d.slice(-3)}` : "";
}

export type DirectoryUiRow = { name: string; kind: "friend" | "group"; hasMessaged: boolean; uid: string; members: number };

/**
 * Danh bạ cho giao diện: tên · loại · đã từng nhắn / chưa · UID 4 ký tự cuối. Đúng 5 trường - thêm trường nào cũng phải qua test
 * (test khẳng định danh sách khoá), để số điện thoại / ảnh không lọt vào đây về sau.
 * `hideNames` = số của tenant bị ẩn nội dung trên dashboard (DASHBOARD_TENANT_REDACT) - tên khách là dữ liệu riêng của tenant.
 */
export function directoryForUi(rows: DirectoryRow[], messaged: ReadonlySet<string>, hideNames: boolean, hiddenName: string): DirectoryUiRow[] {
  return rows.map((r) => ({
    name: hideNames ? hiddenName : r.displayName,
    kind: r.kind,
    hasMessaged: messaged.has(r.uid),
    uid: maskUid(r.uid),
    members: r.memberCount,
  }));
}

export type LogUiItem = {
  code: string;
  status: string;
  requestedBy: string;
  recipients: { name: string; uid: string; kind: "friend" | "group"; body: string }[];
  body: string;
  signature: string;
  attachment: string;
  sendAt: string;
  results: { name: string; uid: string; status: string; reason: string; at: string }[];
  errorCode: string;
  createdAt: string;
  decidedAt: string;
};

/** Sổ gửi thay cho admin trace "gửi có đúng không". `hideContent` ẩn tên + nội dung (số của tenant, xem qua Bot Studio). */
export function logForUi(drafts: OutreachDraft[], hideContent: boolean, hiddenName: string, hiddenBody: string): LogUiItem[] {
  const nm = (s: string) => (hideContent ? hiddenName : s);
  const bd = (s: string) => (hideContent || !s ? (s ? hiddenBody : "") : s);
  return drafts.map((d) => ({
    code: d.code,
    status: d.status,
    requestedBy: maskUid(d.ownerThreadId),
    recipients: d.recipients.map((r) => ({ name: nm(r.name), uid: maskUid(r.threadId), kind: r.threadType === 1 ? "group" : "friend", body: bd(r.body ?? "") })),
    body: bd(d.body),
    signature: d.signature,
    attachment: hideContent && d.attachment ? hiddenBody : (d.attachment?.fileName ?? ""),
    sendAt: d.sendAt,
    results: d.results.map((x) => ({ name: nm(x.name), uid: maskUid(x.threadId), status: x.status, reason: x.reason ?? "", at: x.at })),
    errorCode: d.errorCode,
    createdAt: d.createdAt,
    decidedAt: d.decidedAt,
  }));
}
