/**
 * Bizcity Central Brain - the picture the cell just drew for a person, remembered so "đăng bài lên nhé" in a LATER turn still carries it (PHASE-0.116 S116-L6)
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-17 10:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6 — new file. Live case: the owner got the picture in one turn and said "đăng bài lên" two turns later; the tool result with the link is not in the model's history, so the post went out without the picture.
// In memory on purpose: a restart only loses a link that expires anyway (the cell keeps the file 7 days), and the owner can simply ask for the picture again.

export const RECENT_IMAGE_TTL_MS = 3 * 3600 * 1000;
const MAX_ENTRIES = 500;
const recent = new Map<string, { url: string; at: number }>();

/** one picture slot per person: tenant + the person's user hash (empty hash ⇒ no slot, never shared between people) */
export function recentImageKey(tenantId: number, userHash: string | undefined): string {
  return tenantId > 0 && userHash ? `${tenantId}:${userHash}` : "";
}

export function rememberRecentImage(key: string, url: string, now = Date.now()): void {
  if (key === "" || url === "") return;
  recent.delete(key);
  recent.set(key, { url, at: now });
  while (recent.size > MAX_ENTRIES) recent.delete(recent.keys().next().value as string);
}

export function recentImageLink(key: string, now = Date.now()): string {
  const r = key === "" ? undefined : recent.get(key);
  if (!r) return "";
  if (now - r.at > RECENT_IMAGE_TTL_MS) {
    recent.delete(key);
    return "";
  }
  return r.url;
}

/** one picture goes on ONE post: after it was used the slot is empty */
export function forgetRecentImage(key: string): void {
  recent.delete(key);
}
