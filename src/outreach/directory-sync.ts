// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-17 11:06 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B9 — đồng bộ danh bạ bạn bè + nhóm từ Zalo (chủ chốt Q120-6).
import type { API } from "zca-js";
import { getTuningForAccount } from "../config/runtime-tuning-settings.js";
import { createLogger } from "../shared/logger.js";
import { clearDirectory, directorySyncedAt, replaceDirectory, type DirectoryEntry } from "./directory-store.js";

const log = createLogger("outreach-directory");

/** Gọi danh sách lớn liên tục là tín hiệu bất thường với Zalo ⇒ tối đa một lần / số / ngày (trừ khi ép) */
export const DIRECTORY_MIN_INTERVAL_MS = 24 * 60 * 60 * 1000;
const GROUP_INFO_BATCH = 50;
const MAX_GROUPS = 1000; // [2026-10-25] PHASE-0.136 D136-17/18 — Premium quản lý tới 1000 nhóm: danh bạ phải thấy đủ (trước: 500)

/** Phần Zalo tách ra để test tiêm vào - CHỈ những gì cần, không lấy số điện thoại / ảnh (D120-19) */
export type DirectorySource = {
  friends: () => Promise<{ uid: string; name: string; phone?: string }[]>;
  groupIds: () => Promise<string[]>;
  groupInfo: (ids: string[]) => Promise<{ uid: string; name: string; members: number }[]>;
};

export function zaloDirectorySource(api: API): DirectorySource {
  return {
    friends: async () => {
      const list = await api.getAllFriends();
      return (Array.isArray(list) ? list : []).map((u) => ({ uid: String(u.userId ?? ""), name: String(u.displayName || u.zaloName || ""), phone: String(u.phoneNumber ?? "") }));
    },
    groupIds: async () => Object.keys((await api.getAllGroups())?.gridVerMap ?? {}),
    groupInfo: async (ids) => {
      const r = await api.getGroupInfo(ids);
      return Object.entries(r?.gridInfoMap ?? {}).map(([id, g]) => ({ uid: id, name: String(g?.name ?? ""), members: Number(g?.totalMember ?? 0) }));
    },
  };
}

export type SyncResult = { ok: true; friends: number; groups: number; at: string } | { ok: false; reason: string };

const inFlight = new Map<string, Promise<SyncResult>>();
/** Lần THỬ gần nhất (kể cả hỏng) - để danh bạ trống / phiên lỗi không làm mỗi lần tra lại gọi Zalo một lần */
const lastAttempt = new Map<string, number>();
export const DIRECTORY_RETRY_AFTER_FAIL_MS = 60 * 60 * 1000;

/** Đồng bộ ngay (một lượt mỗi số cùng lúc). Lỗi một nửa (bạn bè được, nhóm hỏng) vẫn giữ nửa đã được. */
export function syncDirectory(accountId: string, src: DirectorySource, now: Date = new Date()): Promise<SyncResult> {
  const running = inFlight.get(accountId);
  if (running) return running;
  const job = (async (): Promise<SyncResult> => {
    let friends = 0;
    let groups = 0;
    try {
      const fr = (await src.friends()).filter((f) => f.uid && f.name);
      friends = await replaceDirectory(accountId, "friend", fr.map((f): DirectoryEntry => ({ kind: "friend", uid: f.uid, displayName: f.name, memberCount: 0, phone: f.phone })), now);
    } catch (err) {
      log.warn({ accountId, err }, "Đồng bộ danh bạ: không lấy được bạn bè");
    }
    try {
      const ids = (await src.groupIds()).slice(0, MAX_GROUPS);
      const all: DirectoryEntry[] = [];
      for (let i = 0; i < ids.length; i += GROUP_INFO_BATCH) {
        for (const g of await src.groupInfo(ids.slice(i, i + GROUP_INFO_BATCH))) {
          if (g.uid && g.name) all.push({ kind: "group", uid: g.uid, displayName: g.name, memberCount: g.members });
        }
      }
      groups = await replaceDirectory(accountId, "group", all, now);
    } catch (err) {
      log.warn({ accountId, err }, "Đồng bộ danh bạ: không lấy được nhóm");
    }
    if (friends === 0 && groups === 0) return { ok: false, reason: "Zalo không trả danh bạ (phiên lỗi hoặc danh bạ trống) - giữ bản cũ." };
    log.info({ accountId, friends, groups }, "Đã đồng bộ danh bạ");
    return { ok: true, friends, groups, at: now.toISOString() };
  })().finally(() => inFlight.delete(accountId));
  inFlight.set(accountId, job);
  return job;
}

/**
 * Gọi trước khi tra người nhận: tắt giữ danh bạ ⇒ xoá; chưa đồng bộ hoặc quá 24 h ⇒ đồng bộ (không có phiên Zalo ⇒ bỏ qua).
 * Không bao giờ ném - tra người nhận vẫn chạy được trên các cuộc trò chuyện đã có.
 */
export async function ensureDirectoryFresh(accountId: string, api: API | null, now: Date = new Date(), src?: DirectorySource): Promise<void> {
  if (!getTuningForAccount(accountId, "OUTREACH_DIRECTORY_SYNC_ENABLED")) {
    await clearDirectory(accountId);
    return;
  }
  const last = await directorySyncedAt(accountId);
  if (last && now.getTime() - Date.parse(last) < DIRECTORY_MIN_INTERVAL_MS) return;
  const tried = lastAttempt.get(accountId);
  if (tried !== undefined && now.getTime() - tried < DIRECTORY_RETRY_AFTER_FAIL_MS) return;
  const source = src ?? (api ? zaloDirectorySource(api) : null);
  if (!source) return;
  lastAttempt.set(accountId, now.getTime());
  await syncDirectory(accountId, source, now);
}

/** Chỉ cho test */
export function resetDirectorySync(): void {
  inFlight.clear();
  lastAttempt.clear();
}
