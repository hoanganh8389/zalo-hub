/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 01:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.136 S136-S3b (D136-29, chủ "ok code phía cell đi" + chọn "giữ chế độ theo thread") — "xem như khách / đứng vai chăm sóc khách":
// the ROUTER model says it (intent.view, never a regex), the THREAD keeps it. From the next message of that 1-1 chat the number's Guru (Đối ngoại) answers instead of the
// Quản gia, until the router says "self" (thôi / quay lại) or the chat is idle VIEW_TTL_MS. The message that sets the mode is still answered by the Quản gia (the Guru of a
// turn is picked before the router runs). Memory only: a restart forgets the mode (= back to the Quản gia, the safe side).

export type TurnView = "as_customer";
/** what the router may say: put the chat in customer view, or take it out */
export type RouterView = TurnView | "self";

export const VIEW_TTL_MS = 30 * 60_000;
const MAX_THREADS = 500;

const views = new Map<string, { view: TurnView; until: number }>();
const keyOf = (accountId: string, threadId: string) => `${accountId}:${threadId}`;

/** the view of this chat now, sliding: a turn in the mode keeps it for another VIEW_TTL_MS. Expired ⇒ dropped, null. */
export function threadViewOf(accountId: string, threadId: string, now = Date.now()): TurnView | null {
  const k = keyOf(accountId, threadId);
  const v = views.get(k);
  if (!v) return null;
  if (v.until <= now) {
    views.delete(k);
    return null;
  }
  v.until = now + VIEW_TTL_MS;
  return v.view;
}

/** the router's word for this chat: "as_customer" sets the mode, "self" clears it; returns the mode after */
export function noteRouterView(accountId: string, threadId: string, said: RouterView | undefined, now = Date.now()): TurnView | null {
  const k = keyOf(accountId, threadId);
  if (said === "self") {
    views.delete(k);
    return null;
  }
  if (said === "as_customer") {
    views.delete(k);
    views.set(k, { view: said, until: now + VIEW_TTL_MS });
    // the oldest chats leave first (a Map keeps insertion order)
    while (views.size > MAX_THREADS) views.delete(views.keys().next().value as string);
    return said;
  }
  return threadViewOf(accountId, threadId, now);
}

/** test seam */
export function resetThreadViews(): void {
  views.clear();
}
