/**
 * Gọi 1 Actor Apify và lấy thẳng dữ liệu dataset - dùng endpoint ĐỒNG BỘ
 * `run-sync-get-dataset-items`, không tự poll trạng thái run (Apify lo phần
 * đó phía họ, trả về khi actor chạy xong hoặc quá timeout).
 *
 * https://docs.apify.com/api/v2#/reference/actor-tasks/run-actor-synchronously-and-get-dataset-items
 */

const TIMEOUT_MS = 120_000;
/** Trần Apify cho endpoint đồng bộ trước khi nó tự trả timeout - đặt của mình
 * NGẮN HƠN một chút để lỗi đến từ Apify (có thông điệp rõ), không phải AbortError trơn */
const APIFY_TIMEOUT_S = 110;

export async function runApifyActor(
  actorId: string,
  input: Record<string, unknown>,
  apiToken: string,
  fetchFn: typeof fetch = fetch,
): Promise<unknown[]> {
  const url = `https://api.apify.com/v2/acts/${encodeURIComponent(actorId)}/run-sync-get-dataset-items?token=${encodeURIComponent(
    apiToken,
  )}&timeout=${APIFY_TIMEOUT_S}`;
  const res = await fetchFn(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Apify actor "${actorId}" trả HTTP ${res.status}: ${body.slice(0, 300)}`);
  }
  const data = (await res.json()) as unknown;
  return Array.isArray(data) ? data : [];
}
