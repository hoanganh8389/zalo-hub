/**
 * Lỗi "không được gọi model" của brain-core - KHÔNG phải lỗi provider: lượt tenant im lặng (không nhắn câu xin lỗi),
 * trace `ai_denied:<reason>`, tin vẫn về CRM (R-PF-7, failure boundary §0.2). `message-turn-processor` nhận diện qua
 * `brainDenyReason()`.
 */
export class BrainDeniedError extends Error {
  constructor(readonly reason: string, detail = "") {
    super(`ai_denied:${reason}${detail ? ` (${detail})` : ""}`);
    this.name = "BrainDeniedError";
  }
}

export function brainDenyReason(err: unknown): string | null {
  return err instanceof BrainDeniedError ? err.reason : null;
}
