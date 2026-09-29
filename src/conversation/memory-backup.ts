import { ThreadType } from "zca-js";
import { saveMemoryFact } from "./memory-store.js";
import { regenerateThreadSummaryFromScratch, type SummaryGenerator } from "./thread-summarizer.js";
import {
  getThreadSummary,
  getThreadType,
  insertPlaceholderThreadWithSummary,
  listThreadsForAccount,
  setThreadSummary,
} from "./thread-store.js";

// KHÔNG chèn ngày/giờ vào tag: chạy lại "Sao lưu" nhiều lần với summary chưa
// đổi phải cho ra ĐÚNG cùng content, để `saveMemoryFact` tự nhận trùng.
const TAG_RE = "[Sao lưu từ tóm tắt thread] ";
const TAG_SAU = "[Sao lưu sâu - toàn bộ lịch sử] ";

export type CheapBackupResult = {
  promoted: number;
  unchanged: number;
  skippedGroups: number;
  skippedEmpty: number;
};

/**
 * Nút "Sao lưu" 1-click trên dashboard (theo account) - RẺ, không gọi LLM.
 * Chỉ thăng cấp chat 1-1 (`ThreadType.User`): `thread_id` của DM CHÍNH LÀ UID
 * người đối diện, nên `subject_id = threadId` là khóa đúng cho bảng `memories`.
 */
export async function backupAccountMemory(accountId: string): Promise<CheapBackupResult> {
  const result: CheapBackupResult = { promoted: 0, unchanged: 0, skippedGroups: 0, skippedEmpty: 0 };

  for (const t of await listThreadsForAccount(accountId)) {
    if (t.threadType !== ThreadType.User) {
      result.skippedGroups++;
      continue;
    }
    const { summary } = await getThreadSummary(accountId, t.threadId);
    if (!summary) {
      result.skippedEmpty++;
      continue;
    }
    const ghi = await saveMemoryFact({
      accountId,
      subjectId: t.threadId,
      content: TAG_RE + summary,
      learnedInThreadId: t.threadId,
      learnedInGroup: false,
    });
    if (ghi.ghi) result.promoted++;
    else result.unchanged++;
  }

  return result;
}

export type DeepBackupResult =
  | { ok: true; savedTo: "memory" | "thread-summary"; summary: string }
  | { ok: false; error: string };

/**
 * Nút "Backup sâu" (theo 1 thread) - ĐẮT, 1 lượt gọi LLM. Chat 1-1 ghi vào
 * `memories`; nhóm ghi ĐÈ TẠI CHỖ `threads.summary`.
 */
export async function backupThreadDeep(
  accountId: string,
  threadId: string,
  threadType: number,
  generate?: SummaryGenerator,
): Promise<DeepBackupResult> {
  try {
    const result = await regenerateThreadSummaryFromScratch(accountId, threadId, generate);
    if (!result) return { ok: false, error: "Chưa đủ tin nhắn để tóm tắt" };

    if (threadType === ThreadType.User) {
      await saveMemoryFact({
        accountId,
        subjectId: threadId,
        content: TAG_SAU + result.summary,
        learnedInThreadId: threadId,
        learnedInGroup: false,
      });
      return { ok: true, savedTo: "memory", summary: result.summary };
    }

    await setThreadSummary(accountId, threadId, result.summary, result.coversTo);
    return { ok: true, savedTo: "thread-summary", summary: result.summary };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export type ExportedGroupSummary = {
  threadId: string;
  threadType: number;
  displayName: string;
  summary: string;
};

/** Phần "nhóm" của Export - trí nhớ nhóm nằm ở `threads.summary`, xuất RIÊNG ở đây */
export async function exportAccountGroups(accountId: string): Promise<ExportedGroupSummary[]> {
  const out: ExportedGroupSummary[] = [];
  for (const t of await listThreadsForAccount(accountId)) {
    if (t.threadType === ThreadType.User) continue;
    const { summary } = await getThreadSummary(accountId, t.threadId);
    if (summary !== "") out.push({ threadId: t.threadId, threadType: t.threadType, displayName: t.displayName, summary });
  }
  return out;
}

/**
 * Phần "nhóm" của Import - đối xứng với `exportAccountGroups`. Chưa có thread
 * thì tạo dòng giữ chỗ; đã có thì GỘP summary thay vì ghi đè.
 */
export async function importAccountGroups(
  accountId: string,
  groups: ExportedGroupSummary[],
): Promise<{ created: number; merged: number }> {
  let created = 0;
  let merged = 0;

  for (const g of groups) {
    const existingType = await getThreadType(accountId, g.threadId);
    if (existingType === undefined) {
      await insertPlaceholderThreadWithSummary(accountId, g.threadId, g.threadType, g.displayName, g.summary);
      created++;
      continue;
    }

    const { summary: current, coversTo } = await getThreadSummary(accountId, g.threadId);
    const mergedSummary = current
      ? `[Bối cảnh từ file backup]\n${g.summary}\n\n[Tiếp tục ở đây]\n${current}`.trim()
      : g.summary;
    await setThreadSummary(accountId, g.threadId, mergedSummary, coversTo);
    merged++;
  }

  return { created, merged };
}
