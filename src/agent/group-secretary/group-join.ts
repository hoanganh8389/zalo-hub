// @axis twin-agent-axis@1 tool group_secretary
/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-20 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 — chủ ADD trợ lý vào một nhóm ⇒ mặc định bật "Theo dõi nhóm" (⇒ lưu tệp + ghi sổ) và chào nhận nhiệm vụ thư ký ngay trong nhóm.
// Muốn tắt: Channel Gateway › Nhóm (hoặc "@trợ lý tắt theo dõi" trong nhóm). Chỉ khi NGƯỜI THÊM là chủ số (sourceId của sự kiện zca):
// người lạ kéo trợ lý vào nhóm của họ KHÔNG làm trợ lý lưu tệp / gửi tin báo thay chủ. Mọi cài đặt vẫn đi qua MỘT chỗ ở site (group.settings.set).
import type { API } from "zca-js";
import { getAccount } from "../../config/account-store.js";
import { createLogger } from "../../shared/logger.js";
import { runGroupSecretary, type GroupSecretaryDeps } from "../tools/group-secretary-tool.js";

const log = createLogger("group-join");

/** Một nhóm chỉ xử lý một lần / 60 s (zca có thể bắn lặp sự kiện) */
const recent = new Map<string, number>();
const DEDUPE_MS = 60_000;

export type JoinEvent = {
  type?: string;
  threadId?: string;
  data?: { groupName?: string; sourceId?: string; updateMembers?: { id?: string }[] };
};

/** Thuần: có phải "chính số này vừa được CHỦ thêm vào nhóm" không — trả {gid, name} hoặc null */
export function joinedByOwner(ev: JoinEvent, selfId: string, ownerUid: string): { gid: string; name: string } | null {
  if (ev?.type !== "join" || !selfId || !ownerUid) return null;
  const gid = String(ev.threadId ?? "").trim();
  if (!/^[0-9]{3,30}$/.test(gid)) return null;
  const members = Array.isArray(ev.data?.updateMembers) ? ev.data.updateMembers : [];
  if (!members.some((m) => String(m?.id ?? "") === selfId)) return null;
  if (String(ev.data?.sourceId ?? "") !== ownerUid) return null;
  return { gid, name: String(ev.data?.groupName ?? "").slice(0, 120) };
}

export function resetGroupJoinForTest(): void {
  recent.clear();
}

export async function handleGroupEvent(accountId: string, api: API, selfId: string, ev: JoinEvent, deps: GroupSecretaryDeps = {}, now = Date.now()): Promise<string> {
  const account = await getAccount(accountId);
  if (!account || !account.ownerUserId || !account.ownerAgent?.principal?.userHash) return "skip";
  const hit = joinedByOwner(ev, selfId, account.ownerUserId);
  if (!hit) return "skip";
  const key = `${accountId}:${hit.gid}`;
  if (now - (recent.get(key) ?? 0) < DEDUPE_MS) return "dedupe";
  recent.set(key, now);
  const ctx = {
    account,
    // như chủ nhắn riêng: tin báo gửi vào nhóm bằng đường gửi chung (có rate-limit), không là câu trả lời của một lượt
    message: { threadId: "owner-join", threadType: 0, isGroup: false, senderId: account.ownerUserId, senderName: "", text: "", rawData: {} } as never,
    axis: undefined,
    turnId: now,
    port: { surface: "zalo_personal", zalo: api } as never,
    ghiNhanDaGui: () => undefined,
  };
  try {
    const r = await runGroupSecretary(ctx, { action: "follow_on", gid: hit.gid, group: hit.name || "nhóm này" }, deps);
    log.info({ accountId, gid: hit.gid, result: typeof r === "string" ? r.slice(0, 80) : "loi" }, "Đã tự bật theo dõi nhóm khi chủ thêm trợ lý");
    return "followed";
  } catch (err) {
    log.warn({ accountId, gid: hit.gid, err: String(err) }, "Tự bật theo dõi khi vào nhóm lỗi - chủ bật tay ở Channel Gateway");
    return "error";
  }
}
