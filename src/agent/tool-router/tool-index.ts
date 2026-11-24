/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-18 09:50 PM Johnny Chu - Chu Hoàng Anh] TOOL-ROUTER v1 (docs/framework/TOOL-ROUTER.md) — chỉ mục tool + xếp hạng ứng viên. Thuần hàm.

/**
 * Một nguồn: registry executor (`contracts/executors/*.json`: nhãn, rủi ro, xác nhận, `intents`) ghép với tool THẬT của lượt (mô tả của tool).
 * Không danh sách tay, không regex riêng từng tool: tool mới = một khai báo `intents` (hoặc không gì cả - tự rút từ nhãn + mô tả).
 *
 * Xếp hạng (không gọi model, < 1 ms cho 200 tool):
 *   - từ khoá khai báo có trong câu        +3 × số chữ của cụm
 *   - câu mẫu: số cặp hai chữ (bigram) trùng câu người dùng  +2 mỗi cặp (tối đa 8)
 *   - chữ nội dung của nhãn / mô tả tool trùng câu            +0.5 mỗi chữ (tối đa 2)
 * Ngưỡng ứng viên: ≥ 3 điểm. Trả tối đa K (mặc định 6) ứng viên điểm cao nhất.
 */
import { customerMayUse, type Executor, type ExecutorGroup, type ExecutorRequire, type ExecutorRisk } from "../../executors/executor-registry.js";

export type ToolEntry = {
  key: string;
  label: string;
  description: string;
  /** rủi ro cao nhất trong các executor dùng tool này (tool `*_draft` luôn R1: chỉ soạn nháp) */
  risk: ExecutorRisk;
  /** có executor nào yêu cầu người duyệt */
  confirm: boolean;
  keywords: string[];
  examples: string[][];
  descWords: Set<string>;
  /** chữ riêng trong tên tool (create_excel_file ⇒ ["excel"]) — tách các tool anh em cùng executor */
  keyWords: string[];
  declared: boolean;
  /** [2026-10-18 10:32 PM Johnny Chu - Chu Hoàng Anh] TOOL-ROUTER v1.1 — MỌI executor của tool cho phép khách (R-EXEC-10 `customerMayUse`) */
  customerOk: boolean;
  /** mọi executor R2 của tool chỉ trả lời TRONG chính cuộc trò chuyện (standing `in_thread_reply`, scope `thread`): thẻ sản phẩm, QR đơn, sticker… */
  inThread: boolean;
  /** [2026-10-19 03:06 PM Johnny Chu - Chu Hoàng Anh] doc 122 R-REGISTRY-V2 — nhóm việc của executor đầu tiên (null = tool chưa có executor) */
  group: ExecutorGroup | null;
  /** hợp các điều kiện tiên quyết của mọi executor dùng tool này — chưa thoả thì không là ứng viên */
  requires: ExecutorRequire[];
  /** tool anh em: cùng một executor (create_excel_file ↔ create_csv_file) — vòng C của bộ tool (doc 122 §4.3) */
  siblings: string[];
};

export const fold = (s: string): string =>
  s.normalize("NFD").replace(/\p{M}+/gu, "").replace(/đ/g, "d").replace(/Đ/g, "d").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** chữ không mang nghĩa việc (đại từ, hư từ, lịch sự) */
const STOP = new Set(
  "a ạ à anh chi chị em minh mình toi tôi ban bạn cho cua của va và la là thi thì nay này do đó voi với nhe nhé nha di đi giup giúp hay hoac hoặc cac các mot một nhung những de để khi neu nếu roi rồi duoc được co có khong không cung cũng ra vao vào len lên xuong xuống o ở tu từ den đến theo bang bằng nhu như thanh thành dang đang se sẽ da đã vua vừa luon luôn ngay nua nữa lai lại the thế nao nào gi gì sao ve về hon hơn qua the tool cong cu".split(" ").map(fold),
);
const words = (s: string): string[] => fold(s).split(" ").filter((w) => w.length >= 2 && !STOP.has(w));
const bigrams = (ws: readonly string[]): string[] => ws.slice(1).map((w, i) => `${ws[i]} ${w}`);
const KEY_GENERIC = new Set(["create", "file", "get", "set", "send", "run", "list", "read", "tool", "document", "the", "and", "for", "add", "update", "delete", "search", "save", "make"]);
const RISK_ORDER: Record<ExecutorRisk, number> = { R0: 0, R1: 1, R2: 2, R3: 3 };

export type ToolLike = { description?: string };

export function buildToolIndex(tools: Readonly<Record<string, ToolLike | undefined>>, executors: readonly Executor[], labels: Readonly<Record<string, string>> = {}): ToolEntry[] {
  const out: ToolEntry[] = [];
  for (const [key, t] of Object.entries(tools)) {
    if (!t) continue;
    // [2026-10-21 12:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 ACI (doc 96 F-6) — a site tool joins its executor through `site_tools` (journal_find ⇒ group notebook)
    const ex = executors.filter((e) => e.cell_tools.includes(key) || (e.site_tools ?? []).includes(key));
    let risk: ExecutorRisk = ex.length ? ex.map((e) => e.risk).sort((a, b) => RISK_ORDER[b] - RISK_ORDER[a])[0]! : "R1";
    if (/_draft$/.test(key)) risk = "R1";
    const confirm = ex.some((e) => e.confirm === "always");
    const kw = ex.flatMap((e) => e.intents?.keywords ?? []).map(fold).filter(Boolean);
    const exs = ex.flatMap((e) => e.intents?.examples ?? []).map((x) => words(x));
    const label = labels[key] ?? ex[0]?.label ?? key;
    const description = (t.description ?? "").replace(/\s+/g, " ").trim();
    out.push({
      key,
      label,
      description,
      risk,
      confirm,
      keywords: [...new Set(kw)],
      examples: exs,
      descWords: new Set([...words(label), ...words(description.slice(0, 400))]),
      keyWords: key.split("_").filter((w) => w.length >= 3 && !KEY_GENERIC.has(w)),
      declared: kw.length + exs.length > 0,
      customerOk: ex.length > 0 && ex.every((e) => customerMayUse(e)),
      group: ex.find((e) => e.group)?.group ?? null,
      requires: [...new Set(ex.flatMap((e) => e.requires ?? []))],
      siblings: [...new Set(ex.flatMap((e) => e.cell_tools))].filter((k) => k !== key),
      inThread: ex.length > 0 && ex.filter((e) => e.risk === "R2").every((e) => e.scope === "thread" && e.standing === "in_thread_reply"),
    });
  }
  return out;
}

export type Ranked = { key: string; score: number };

export function scoreTool(text: string, e: ToolEntry): number {
  const t = ` ${fold(text)} `;
  const tw = words(text);
  const tb = new Set(bigrams(tw));
  let s = 0;
  for (const k of e.keywords) if (t.includes(` ${k} `)) s += 3 * k.split(" ").length;
  let bi = 0;
  for (const ex of e.examples) bi = Math.max(bi, bigrams(ex).filter((b) => tb.has(b)).length);
  s += 2 * Math.min(bi, 4);
  s += Math.min(2, 0.5 * tw.filter((w) => e.descWords.has(w)).length);
  // [2026-10-18 11:29 PM Johnny Chu - Chu Hoàng Anh] v1.3 — tool ANH EM cùng một executor có chung câu mẫu (create_excel_file / create_csv_file hoà 23 = 23, log 12792):
  // chữ riêng trong TÊN tool có trong câu (excel, csv, word, html…) ⇒ +3, chỉ khi câu đã khớp tool theo cách khác (không tự kéo ứng viên)
  if (s > 0) for (const w of e.keyWords) if (t.includes(` ${w} `)) s += 3;
  return s;
}

export function rankTools(text: string, index: readonly ToolEntry[], k = 6, min = 3): Ranked[] {
  return index
    .map((e) => ({ key: e.key, score: scoreTool(text, e) }))
    .filter((r) => r.score >= min)
    .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key))
    .slice(0, k);
}
