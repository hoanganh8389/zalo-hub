/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-11 09:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P10 (Q99-2, doc 50 §2.7) — tin tiến trình cho lượt Zalo dài của chủ/nhân sự: tin đầu sau 6 s, cách nhau ≥ 4 s, tối đa 3 tin, rồi tin kết quả.

/**
 * Zalo cannot edit a sent message, so "continuous" = a few short messages with a rhythm. Labels are FIXED per tool,
 * never the model's own narration (KHOI_KE_TIEN_TRINH keeps that hidden). Same events the web gets (`tool_started` /
 * `tool_done`, agent-loop S89-S2). A turn under 6 s sends nothing; no progress after the reply started going out.
 * The mockup `PHASE-0.99-notebook-research-mockup.html` (`planMessages`) holds the same rhythm.
 */

export const PROGRESS_FIRST_MS = 6_000;
export const PROGRESS_GAP_MS = 4_000;
export const PROGRESS_MAX_MESSAGES = 3;
export const PROGRESS_LONG_STEP_MS = 15_000;

/** Fixed Vietnamese label of a tool (LLM key or MCP name); unknown ⇒ "Xử lý" */
export function progressLabel(tool: string): string {
  const t = tool.toLowerCase();
  if (t.includes("notebook") || t.startsWith("knowledge")) return "Tra sổ";
  if (t.includes("automation") || t.includes("scenario")) return "Chạy kịch bản";
  if (t.includes("web_search")) return "Tìm trên web";
  if (t.includes("web_fetch") || t.includes("fetch_url")) return "Đọc trang web";
  if (t.includes("harness")) return "Giao nghiên cứu sâu";
  if (t.includes("deep_analysis") || t.startsWith("analysis")) return "Giao phân tích sâu";
  if (t.includes("image")) return "Vẽ ảnh";
  if (t.includes("sales") || t.includes("report")) return "Tra số liệu bán hàng";
  if (t.includes("order")) return "Tra đơn hàng";
  if (t.includes("stock") || t.includes("inventory")) return "Tra tồn kho";
  if (t.includes("customer") || t.includes("crm")) return "Tra khách hàng";
  if (t.includes("booking") || t.includes("schedule") || t.includes("reminder")) return "Đặt lịch";
  return "Xử lý";
}

const CIRCLED = "①②③④⑤⑥⑦⑧⑨⑩";
const circ = (i: number) => CIRCLED[i] ?? `${i + 1}.`;

type Step = { tool: string; label: string; status: "running" | "done" | "error"; t0: number; ms: number; reported: boolean; longFlagged: boolean };

/** Pure rhythm: feed events with a clock value, ask `tick(now)` for the next message (or null). */
export class TurnProgressPlanner {
  private readonly steps: Step[] = [];
  private sent = 0;
  private lastAt = -Infinity;
  private closed = false;

  constructor(private readonly startAt: number) {}

  started(tool: string, now: number): void {
    if (this.closed) return;
    this.steps.push({ tool, label: progressLabel(tool), status: "running", t0: now, ms: 0, reported: false, longFlagged: false });
  }

  done(tool: string, ok: boolean, now: number): void {
    const s = this.steps.find((x) => x.tool === tool && x.status === "running");
    if (!s) return;
    s.status = ok ? "done" : "error";
    s.ms = Math.max(0, now - s.t0);
  }

  /** The reply started going out (or the turn ended): never send progress after this */
  close(): void {
    this.closed = true;
  }

  get messagesSent(): number {
    return this.sent;
  }

  tick(now: number): string | null {
    if (this.closed || this.sent >= PROGRESS_MAX_MESSAGES) return null;
    if (now - this.startAt < PROGRESS_FIRST_MS || now - this.lastAt < PROGRESS_GAP_MS) return null;
    const fresh = this.steps.filter((s) => s.status !== "running" && !s.reported);
    const running = this.steps.filter((s) => s.status === "running");
    const long = running.filter((s) => !s.longFlagged && now - s.t0 >= PROGRESS_LONG_STEP_MS);
    const first = this.sent === 0;
    // [2026-10-11 11:24 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P10 (real turns 2026-10-11 23:17 / 23:19) — a message that only says "xong" arrives
    // right before the reply and is noise: speak only while a step is still running.
    if (running.length === 0) return null;
    if (!first && fresh.length === 0 && long.length === 0) return null;
    const idx = (s: Step) => this.steps.indexOf(s);
    const secs = (ms: number) => `${Math.max(1, Math.round(ms / 1000))}s`;
    const lines = [
      ...fresh.map((s) => `${circ(idx(s))} ${s.label} — ${s.status === "done" ? "xong" : "lỗi"} (${secs(s.ms)})`),
      ...running.map((s) => (now - s.t0 >= PROGRESS_LONG_STEP_MS ? `${circ(idx(s))} ${s.label} — vẫn đang chạy (${secs(now - s.t0)})` : `${circ(idx(s))} ${s.label} — đang chạy…`)),
    ];
    for (const s of fresh) s.reported = true;
    for (const s of long) s.longFlagged = true;
    this.sent++;
    this.lastAt = now;
    return `${first ? "🔎 Đang xử lý…\n" : ""}${lines.join("\n")}`;
  }
}

export type TurnProgressHandle = {
  /** agent-loop `onTwinEvent` (only tool_started / tool_done are used) */
  onEvent: (e: { event: string; data: Record<string, unknown> }) => void;
  /** stop for good (reply started, turn ended) */
  stop: () => void;
};

/**
 * Runtime: a 1 s timer asks the planner and sends through `send` (fire-and-forget; a failed send is just dropped).
 * `busy()` true ⇒ the thread is already sending something, skip this tick.
 */
export function startTurnProgress(o: { send: (text: string) => Promise<unknown>; busy?: () => boolean; now?: () => number; intervalMs?: number }): TurnProgressHandle {
  const now = o.now ?? Date.now;
  const plan = new TurnProgressPlanner(now());
  const timer = setInterval(() => {
    try {
      if (o.busy?.()) return;
      const text = plan.tick(now());
      if (text) void o.send(text).catch(() => {});
    } catch {
      /* progress is a courtesy, never a failure of the turn */
    }
  }, o.intervalMs ?? 1_000);
  timer.unref?.();
  return {
    onEvent: (e) => {
      try {
        const tool = typeof e.data?.tool === "string" ? e.data.tool : "";
        if (!tool) return;
        if (e.event === "tool_started") plan.started(tool, now());
        else if (e.event === "tool_done") plan.done(tool, e.data.ok !== false, now());
      } catch {
        /* never throws into the agent loop */
      }
    },
    stop: () => {
      plan.close();
      clearInterval(timer);
    },
  };
}
