// @axis twin-agent-axis@1 surface channel

/**
 * PHASE-0.125 C3 (D125-19 "Quest Map = bàn làm việc": theo dõi tiến độ thời gian thực kiểu console log) — the live log of a background job.
 * Lines come from the runner's milestones (a step starts, the code gate, the review, the owner…) and from the step turn's own tool calls
 * (`onTwinEvent` tool_started / tool_done). RAM ring per job (≤ 40 lines): the Map shows the newest 20 inside quest-view@1.2 `log`; after a
 * restart the ring starts empty again (the steps' state still comes from the job rows — the log is a view, never a source of truth).
 * Words only (no prompt text, no tool output, no phone numbers).
 */
// [2026-10-21 08:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 C3 — new file.

export type QuestLogLine = { at: string; step: string | null; kind: "step" | "tool" | "gate" | "review" | "owner" | "info"; text: string };
export const QUEST_LOG_MAX = 40;
export const QUEST_LOG_VIEW = 20;
const rings = new Map<string, QuestLogLine[]>();

const TOOL_SAY: Record<string, string> = {
  search_scholar: "tìm bài báo khoa học",
  web_search: "tìm trên mạng",
  web_fetch: "đọc một trang web",
  read_document: "đọc tệp",
  create_word_document: "viết file Word",
  create_excel_file: "làm file Excel",
  create_pdf_file: "làm file PDF",
  create_presentation: "làm slide",
  create_image: "vẽ ảnh",
  connected_apps_draft: "soạn nháp đăng / gửi",
  journal_note: "ghi sổ",
  notebook_remember: "ghi vào sổ tay",
};
export const toolSay = (name: string): string => TOOL_SAY[name] ?? `dùng công cụ ${name.replace(/[^a-z0-9_.]/gi, "").slice(0, 40)}`;

export function questLog(jobId: string, line: Omit<QuestLogLine, "at"> & { at?: string }): void {
  const ring = rings.get(jobId) ?? [];
  ring.push({ at: line.at ?? new Date().toISOString(), step: line.step, kind: line.kind, text: line.text.replace(/(?<!\d)(?:\+?84|0)\d{8,10}(?!\d)/g, "***").slice(0, 200) });
  if (ring.length > QUEST_LOG_MAX) ring.splice(0, ring.length - QUEST_LOG_MAX);
  rings.set(jobId, ring);
}

/** the newest lines, oldest first (the Map shows them newest on top) */
export function questLogOf(jobId: string, n = QUEST_LOG_VIEW): QuestLogLine[] {
  return (rings.get(jobId) ?? []).slice(-n);
}

/** test seam / a finished job frees its ring */
export function dropQuestLog(jobId?: string): void {
  if (jobId) rings.delete(jobId);
  else rings.clear();
}
