/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// @axis twin-agent-axis@1 memory ladder
// [2026-10-08 12:04 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-2 — thang tóm tắt L0→L4 cho mỗi lượt (doc 20 D94-31): client › kênh › nhóm › chat › người,
// có ngân sách ký tự; hết ngân sách thì bỏ từ tầng thấp lên (người trước, rồi chat, nhóm, kênh; client giữ tới cùng).
import { bizcityGetSummary, type MemoryScope } from "../conversation/memory-ladder-store.js";
import { getThreadSummary } from "../conversation/thread-store.js";

export type BizcityLadderInput = {
  accountId: string;
  threadId: string;
  isGroup: boolean;
  /** khoá tầng người (bizcityPersonKeyOf); rỗng ⇒ không có L4 */
  personKey?: string;
  budgetChars: number;
  /** cho lượt lịch / thử khô: không có chat ⇒ chỉ L0 + L1 (+ L4 người nhận) */
  noThread?: boolean;
};

export type BizcityLadderLevel = { scope: MemoryScope; label: string; text: string; asOf: string };
export type BizcityLadder = { text: string; chars: number; levels: Record<MemoryScope, boolean>; dropped: MemoryScope[] };

const LABEL: Record<MemoryScope, string> = {
  client: "Về cửa hàng (client) này",
  channel: "Về kênh này (số / trang đang trả lời)",
  group: "Về nhóm chat này",
  thread: "Tóm tắt phần hội thoại trước (đã ra khỏi lịch sử gần đây)",
  person: "Về người đang nhắn",
};

/** Thứ tự bỏ khi vượt ngân sách: thấp trước. `client` không bao giờ bị bỏ (≤ 600 ký tự). */
const DROP_ORDER: MemoryScope[] = ["person", "thread", "group", "channel"];

function render(levels: BizcityLadderLevel[]): string {
  return levels.map((l) => `${LABEL[l.scope]}${l.asOf ? ` (tính đến ${l.asOf.slice(0, 10)})` : ""}:\n${l.text}`).join("\n\n");
}

/** Thuần: cắt theo ngân sách, trả thang + tầng đã bỏ */
export function bizcityFitLadder(levels: BizcityLadderLevel[], budgetChars: number): BizcityLadder {
  const present = levels.filter((l) => l.text.trim() !== "");
  const kept = [...present];
  const dropped: MemoryScope[] = [];
  let text = render(kept);
  for (const scope of DROP_ORDER) {
    if ([...text].length <= budgetChars) break;
    const i = kept.findIndex((l) => l.scope === scope);
    if (i < 0) continue;
    kept.splice(i, 1);
    dropped.push(scope);
    text = render(kept);
  }
  const levelsOn = { client: false, channel: false, group: false, thread: false, person: false } as Record<MemoryScope, boolean>;
  for (const l of kept) levelsOn[l.scope] = true;
  return { text, chars: [...text].length, levels: levelsOn, dropped };
}

/**
 * Đọc các tầng của lượt rồi ghép. L3 (chat 1-1) và L2 (nhóm) cùng lấy từ `threads.summary` (cơ chế tóm tắt cuộn có sẵn) -
 * nhóm có thêm bản cuộn gọn ở `memory_summaries(group)` khi đã có (D94-32). Mọi lỗi đọc ⇒ bỏ tầng đó, không giết lượt.
 */
export async function bizcityBuildMemoryLadder(i: BizcityLadderInput): Promise<BizcityLadder> {
  const levels: BizcityLadderLevel[] = [];
  const safe = async <T>(f: () => Promise<T>): Promise<T | null> => f().catch(() => null);
  const client = await safe(() => bizcityGetSummary(i.accountId, "client", ""));
  if (client?.summary) levels.push({ scope: "client", label: LABEL.client, text: client.summary, asOf: client.asOf });
  const channel = await safe(() => bizcityGetSummary(i.accountId, "channel", i.accountId));
  if (channel?.summary) levels.push({ scope: "channel", label: LABEL.channel, text: channel.summary, asOf: channel.asOf });
  if (!i.noThread && i.threadId) {
    const live = await safe(() => getThreadSummary(i.accountId, i.threadId));
    if (i.isGroup) {
      const compact = live?.summary ? null : await safe(() => bizcityGetSummary(i.accountId, "group", i.threadId));
      const text = live?.summary || compact?.summary || "";
      if (text) levels.push({ scope: "group", label: LABEL.group, text, asOf: compact?.asOf ?? "" });
    } else {
      const compact = live?.summary ? null : await safe(() => bizcityGetSummary(i.accountId, "thread", i.threadId));
      const text = live?.summary || compact?.summary || "";
      if (text) levels.push({ scope: "thread", label: LABEL.thread, text, asOf: compact?.asOf ?? "" });
    }
  }
  if (i.personKey) {
    const person = await safe(() => bizcityGetSummary(i.accountId, "person", i.personKey!));
    if (person?.summary) levels.push({ scope: "person", label: LABEL.person, text: person.summary, asOf: person.asOf });
  }
  return bizcityFitLadder(levels, i.budgetChars);
}
