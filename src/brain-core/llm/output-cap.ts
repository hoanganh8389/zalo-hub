/**
 * A1.4 (C-1): `maxOutputTokens = min(LLM_MAX_OUTPUT_TOKENS, platform.purposes[p].max_tokens, snapshot.max_tokens_cap)`.
 * Nguồn null/undefined/≤0/không phải số = không giới hạn ở nguồn đó. Không nguồn nào có giá trị ⇒ undefined (để SDK mặc định).
 */
export function outputCap(...limits: (number | null | undefined)[]): number | undefined {
  const ok = limits.filter((n): n is number => typeof n === "number" && Number.isFinite(n) && n > 0);
  return ok.length > 0 ? Math.floor(Math.min(...ok)) : undefined;
}
