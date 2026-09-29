/**
 * A4.1 (C-7) - mốc thời gian của một lượt, tính bằng ms kể từ `t_recv` (tin ĐẦU của batch tới cell).
 * t_recv → t_batch_close (debounce xong) → t_ctx_ready (Guru/context/knowledge sẵn) → t_first_token (model ra chữ đầu)
 * → t_first_send (phần đầu đã gửi Zalo) → t_done (lượt xong, đã gửi hết). Mốc không có ⇒ không có khoá.
 * `mark` chỉ ghi lần ĐẦU (first token là lần đầu, không phải lần cuối) và không bao giờ lùi so với mốc trước.
 */

export const SPAN_NAMES = ["t_recv", "t_batch_close", "t_ctx_ready", "t_first_token", "t_first_send", "t_done"] as const;
export type SpanName = (typeof SPAN_NAMES)[number];

export type Spans = {
  mark(name: SpanName, atMs?: number): void;
  has(name: SpanName): boolean;
  toJSON(): Partial<Record<SpanName, number>>;
};

export function startSpans(recvAtMs: number, now: () => number = Date.now): Spans {
  const at = new Map<SpanName, number>([["t_recv", 0]]);
  return {
    mark(name, atMs) {
      if (at.has(name)) return;
      const t = Math.max(0, Math.round((atMs ?? now()) - recvAtMs));
      // Không lùi: mốc sau không nhỏ hơn mốc lớn nhất đã ghi trước nó theo thứ tự chuẩn
      const idx = SPAN_NAMES.indexOf(name);
      let floor = 0;
      for (let i = 0; i < idx; i++) floor = Math.max(floor, at.get(SPAN_NAMES[i]!) ?? 0);
      at.set(name, Math.max(t, floor));
    },
    has: (name) => at.has(name),
    toJSON() {
      const out: Partial<Record<SpanName, number>> = {};
      for (const n of SPAN_NAMES) if (at.has(n)) out[n] = at.get(n)!;
      return out;
    },
  };
}

/** Lúc tin tới cell, gắn theo object tin (router ghi, message-turn-processor đọc). WeakMap: tin bị GC thì tự mất. */
const receivedAt = new WeakMap<object, number>();

export function markReceived(msg: object, atMs = Date.now()): void {
  if (!receivedAt.has(msg)) receivedAt.set(msg, atMs);
}

export function receivedAtOf(msg: object | undefined): number | undefined {
  return msg ? receivedAt.get(msg) : undefined;
}
