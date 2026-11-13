/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-19 03:19 PM Johnny Chu - Chu Hoàng Anh] doc 122 §4.3 (W2) — `more_tools(group)`: lối ra khi bộ tool theo vòng thiếu công cụ cần dùng.
import { tool } from "ai";
import { z } from "zod";
import { EXECUTOR_GROUPS, GROUP_LABELS } from "../../executors/executor-registry.js";
import { OTHER_GROUP } from "./toolset.js";

export const MORE_TOOLS_DESCRIPTION =
  "Xin thêm công cụ của MỘT nhóm việc khi các công cụ đang có không làm được việc người dùng nhờ. Gọi xong, công cụ của nhóm đó dùng được từ BƯỚC KẾ TIẾP. " +
  `Nhóm: ${EXECUTOR_GROUPS.map((g) => `${g} (${GROUP_LABELS[g]})`).join("; ")}; ${OTHER_GROUP} (công cụ khác). Không gọi nếu đã có công cụ phù hợp.`;

export type MoreToolsDeps = {
  /** tool của nhóm, đã qua quyền + điều kiện tiên quyết (toolsOfGroup) */
  list: (group: string) => string[];
  label: (key: string) => string;
  /** thêm vào tập tool đang bật của lượt */
  add: (keys: string[]) => void;
  /**
   * [2026-10-24 12:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W3-1 (R-AGENTIC-CELL AC-19, doc 20 §3) — what this group CANNOT do for this number right now and why
   * (chưa kết nối / tắt / không quyền / suy giảm), so the assistant says it plainly instead of calling a tool that fails. Optional: absent = as before.
   */
  unavailable?: (group: string) => Promise<{ label: string; why: string; fix: string }[]>;
};

/** the owner-facing words of a registry state (registry-state.ts) */
export function unavailableWords(state: string, fix: string | null): { why: string; fix: string } {
  const why = state === "not_connected" ? "chưa kết nối" : state === "disabled" ? "đang tắt" : state === "no_permission" ? "chưa được cấp quyền" : state === "degraded" ? "đang tạm hỏng" : state;
  const where = fix === "panel:connect" ? "mở Bảng nhanh để kết nối" : fix?.startsWith("cell:/tools#") ? "bật ở trang Công cụ của số" : fix === "site:bot-studio:modes" ? "cấp quyền ở Bot Studio" : fix === "cell:env:COMPOSIO" ? "quản trị cell cần bật kết nối ứng dụng" : "báo quản trị";
  return { why, fix: where };
}

export function createMoreToolsTool(d: MoreToolsDeps) {
  return tool({
    description: MORE_TOOLS_DESCRIPTION,
    inputSchema: z.object({ group: z.enum([...EXECUTOR_GROUPS, OTHER_GROUP]).describe("Mã nhóm việc cần thêm công cụ") }),
    execute: async ({ group }) => {
      const keys = d.list(group);
      const off = d.unavailable ? (await d.unavailable(group).catch(() => [])).slice(0, 8) : [];
      const offNote = off.length ? { unavailable: off, note_unavailable: "Những việc này hiện KHÔNG làm được — nói rõ cho người dùng lý do và chỗ bật/kết nối, không giả vờ đã làm." } : {};
      if (keys.length === 0) return { ok: false as const, error: `Nhóm «${group}» không có công cụ nào dùng được ở lượt này.`, ...offNote };
      d.add(keys);
      return { ok: true as const, group, added: keys.map((k) => ({ tool: k, label: d.label(k) })), note: "Các công cụ này gọi được từ bước kế tiếp.", ...offNote };
    },
  });
}
