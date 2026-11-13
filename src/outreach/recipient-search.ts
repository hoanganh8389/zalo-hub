// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-17 10:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B1/B12 — tra người nhận (không dấu) + phân loại "đã từng nhắn / chưa" (D120-16).
import { randomBytes } from "node:crypto";
import { listThreads, type ThreadRow } from "../conversation/thread-store.js";
import { getDb } from "../db/index.js";
import { findDirectoryByPhone } from "./directory-store.js";
import { listDirectory, type DirectoryRow } from "./directory-store.js";
import { hasInboundFrom } from "./outreach-store.js";

/**
 * Ứng viên trả cho model. KHÔNG có UID: model chỉ cầm `ref` (mã ngắn, sống 10 phút, gắn với số + chủ) - D120-4, D120-15.
 *   reachable = true  ⇒ cuộc trò chuyện có ít nhất một tin TỪ PHÍA HỌ ⇒ gửi được.
 *   reachable = false ⇒ chưa từng nhắn (chỉ có trong danh bạ, hoặc chỉ có tin bot gửi đi) ⇒ KHÔNG gửi, báo chủ (D120-16).
 */
export type RecipientCandidate = {
  ref: string;
  name: string;
  kind: "person" | "group";
  reachable: boolean;
  lastAt: string | null;
  memberCount?: number;
  /** vắng = khớp đủ tên; "name" = chỉ khớp MỘT PHẦN tên (gần giống); "phone" = khớp số điện thoại chủ đưa (số không bao giờ được in ra) */
  approx?: "name" | "phone";
  /** người này do ZALO tra ra theo số (không nằm trong danh bạ / hội thoại của số) */
  viaZalo?: boolean;
};

type RefEntry = { accountId: string; ownerThreadId: string; threadId: string; threadType: 0 | 1; name: string; reachable: boolean; expiresAt: number };

const REF_TTL_MS = 10 * 60_000;
const REF_MAX = 2000;
const refs = new Map<string, RefEntry>();

function pruneRefs(now: number): void {
  for (const [k, v] of refs) if (v.expiresAt <= now) refs.delete(k);
  while (refs.size > REF_MAX) {
    const first = refs.keys().next().value;
    if (first === undefined) break;
    refs.delete(first);
  }
}

function issueRef(e: Omit<RefEntry, "expiresAt">, now: number): string {
  pruneRefs(now);
  let ref = "";
  do ref = `r${randomBytes(3).toString("hex")}`;
  while (refs.has(ref));
  refs.set(ref, { ...e, expiresAt: now + REF_TTL_MS });
  return ref;
}

/** Giải `ref` về cuộc trò chuyện thật - CHỈ cho đúng số + đúng chủ đã tra ra nó (ref của số khác / người khác ⇒ null) */
export function resolveRef(ref: string, accountId: string, ownerThreadId: string, now: number = Date.now()): Omit<RefEntry, "expiresAt"> | null {
  const e = refs.get(ref.trim());
  if (!e || e.expiresAt <= now || e.accountId !== accountId || e.ownerThreadId !== ownerThreadId) return null;
  const { expiresAt: _x, ...rest } = e;
  return rest;
}

/** Chỉ cho test */
export function resetRecipientRefs(): void {
  refs.clear();
}

/** "Nguyễn Thị Lan" → "nguyen thi lan" */
export const foldVi = (s: string): string =>
  s.normalize("NFD").replace(/\p{M}+/gu, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Điểm khớp: 3 = trùng hẳn, 2 = mọi từ của câu tra đều là từ trong tên, 1 = chứa chuỗi, 0 = không khớp */
export function matchScore(query: string, name: string): number {
  const q = foldVi(query);
  const n = foldVi(name);
  if (!q || !n) return 0;
  if (q === n) return 3;
  const words = new Set(n.split(" "));
  if (q.split(" ").every((w) => words.has(w))) return 2;
  if (n.includes(q)) return 1;
  // [2026-10-18 07:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — ca thật 19:12: "Trang Hana" không ra "Tranghana Nutritionist" (tên Zalo viết liền); so thêm bản BỎ DẤU CÁCH (≥ 6 ký tự để "an", "lan" không khớp bừa)
  const qc = q.replace(/ /g, "");
  return qc.length >= 6 && n.replace(/ /g, "").includes(qc) ? 1 : 0;
}

/** Số từ (≥ 2 ký tự) của câu tra có mặt trong tên - dùng khi không khớp đủ tên mà vẫn muốn liệt kê người "gần giống" */
export function tokenOverlap(query: string, name: string): number {
  const words = new Set(foldVi(name).split(" "));
  return foldVi(query).split(" ").filter((w) => w.length >= 2 && words.has(w)).length;
}

type Pool = { threads: ThreadRow[]; directory: DirectoryRow[] };

/**
 * Tra trong (1) các cuộc trò chuyện đã có của số và (2) danh bạ đã đồng bộ. Cùng một UID xuất hiện ở cả hai ⇒ một ứng viên
 * (thread thắng vì có lịch sử). Bỏ chính chat của chủ và mọi thread ngoài Zalo (web home).
 */
export async function findRecipients(
  p: {
    accountId: string;
    ownerThreadId: string;
    query: string;
    kind?: "person" | "group";
    limit?: number;
    /** true = khi không khớp đủ tên thì liệt kê cả người khớp MỘT PHẦN tên */
    loose?: boolean;
    /** chữ số điện thoại chủ đưa: chỉ để so với `contacts.phone_e164` của người ĐÃ từng nhắn (người đó đã tự khai số); không bao giờ trả ra */
    phoneDigits?: string;
    /** người Zalo tra ra theo số (chưa chắc đã từng nhắn / là bạn) - tool tra TRƯỚC rồi truyền vào; chỉ có tác dụng khi `loose` */
    zaloHit?: { uid: string; name: string };
  },
  now: number = Date.now(),
  pool?: Pool,
): Promise<RecipientCandidate[]> {
  const src: Pool = pool ?? {
    threads: await listThreads({ accountId: p.accountId, limit: 1000 }),
    directory: await listDirectory(p.accountId),
  };
  type Hit = { threadId: string; threadType: 0 | 1; name: string; lastAt: string | null; memberCount?: number; score: number; inThreads: boolean; approx?: "name" | "phone"; viaZalo?: boolean };
  const qTokens = Math.max(1, foldVi(p.query).split(" ").filter((w) => w.length >= 2).length);
  /** điểm 0 + chế độ loose ⇒ điểm gần giống (< 1, luôn xếp sau mọi khớp đủ tên) */
  const scoreOf = (name: string): { score: number; approx?: "name" } => {
    const sc = matchScore(p.query, name);
    if (sc > 0 || !p.loose) return { score: sc };
    const ov = tokenOverlap(p.query, name);
    return ov > 0 ? { score: (0.9 * ov) / qTokens, approx: "name" } : { score: 0 };
  };
  const hits = new Map<string, Hit>();
  for (const t of src.threads) {
    if (t.threadId === p.ownerThreadId || !/^\d{3,32}$/.test(t.threadId)) continue;
    const kind = t.threadType === 1 ? "group" : "person";
    if (p.kind && p.kind !== kind) continue;
    const { score, approx } = scoreOf(t.displayName);
    if (score === 0) continue;
    hits.set(t.threadId, { threadId: t.threadId, threadType: t.threadType === 1 ? 1 : 0, name: t.displayName, lastAt: t.lastMessageAt, score, inThreads: true, ...(approx ? { approx } : {}) });
  }
  for (const d of src.directory) {
    if (hits.has(d.uid) || d.uid === p.ownerThreadId) continue;
    const kind = d.kind === "group" ? "group" : "person";
    if (p.kind && p.kind !== kind) continue;
    const { score, approx } = scoreOf(d.displayName);
    if (score === 0) continue;
    hits.set(d.uid, { threadId: d.uid, threadType: d.kind === "group" ? 1 : 0, name: d.displayName, lastAt: null, memberCount: d.memberCount, score, inThreads: false, ...(approx ? { approx } : {}) });
  }
  // Số điện thoại chủ đưa (vòng 4): khớp (1) số bạn bè Zalo trả về lúc đồng bộ danh bạ - lưu ẨN, (2) số CONTACT TỰ KHAI (phone_e164) của người
  // đã từng nhắn, (3) người Zalo tra ra theo số (`zaloHit`, do tool tra trước). Chỉ uid + tên đi ra khỏi hàm này - không bao giờ trả số.
  const last9 = (p.phoneDigits ?? "").replace(/\D/g, "").slice(-9);
  if (p.loose && last9.length === 9 && p.kind !== "group") {
    for (const f of await findDirectoryByPhone(p.accountId, last9)) {
      if (f.uid === p.ownerThreadId) continue;
      const th = src.threads.find((t) => t.threadId === f.uid);
      hits.set(f.uid, { threadId: f.uid, threadType: 0, name: th?.displayName || f.displayName, lastAt: th?.lastMessageAt ?? null, score: 2.6, inThreads: !!th, approx: "phone" });
    }
    if (p.zaloHit && p.zaloHit.uid !== p.ownerThreadId && !hits.has(p.zaloHit.uid)) {
      const th = src.threads.find((t) => t.threadId === p.zaloHit!.uid);
      hits.set(p.zaloHit.uid, { threadId: p.zaloHit.uid, threadType: 0, name: th?.displayName || p.zaloHit.name, lastAt: th?.lastMessageAt ?? null, score: 2.4, inThreads: !!th, approx: "phone", viaZalo: true });
    }
    const rows = await getDb().all<{ user_id: string; display_name: string }>(
      "SELECT user_id, display_name FROM contacts WHERE account_id = ? AND phone_e164 LIKE ? LIMIT 5",
      [p.accountId, `%${last9}`],
    );
    for (const r of rows) {
      if (r.user_id === p.ownerThreadId || !/^\d{3,32}$/.test(r.user_id)) continue;
      const th = src.threads.find((t) => t.threadId === r.user_id);
      hits.set(r.user_id, { threadId: r.user_id, threadType: 0, name: th?.displayName || r.display_name, lastAt: th?.lastMessageAt ?? null, score: 2.5, inThreads: !!th, approx: "phone" });
    }
  }
  const ranked = [...hits.values()]
    .sort((a, b) => b.score - a.score || (b.lastAt ?? "").localeCompare(a.lastAt ?? ""))
    // [2026-10-18 02:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 80 D120-38 — trần 10 → 30: "các nhóm Lớp học …" có thể có > 5 nhóm; mặc định vẫn 5 (người gọi phải xin nhiều hơn)
    .slice(0, Math.max(1, Math.min(30, p.limit ?? 5)));
  const out: RecipientCandidate[] = [];
  for (const h of ranked) {
    const reachable = h.inThreads ? await hasInboundFrom(p.accountId, h.threadId) : false;
    const ref = issueRef({ accountId: p.accountId, ownerThreadId: p.ownerThreadId, threadId: h.threadId, threadType: h.threadType, name: h.name, reachable }, now);
    out.push({ ref, name: h.name, kind: h.threadType === 1 ? "group" : "person", reachable, lastAt: h.lastAt, ...(h.memberCount ? { memberCount: h.memberCount } : {}), ...(h.approx ? { approx: h.approx } : {}), ...(h.viaZalo ? { viaZalo: true } : {}) });
  }
  return out;
}

/**
 * Tách số điện thoại ra khỏi câu tra (chủ hay gõ "Trang Hana 0973878338"). Cell KHÔNG tìm theo số điện thoại - danh bạ cố ý không lưu số
 * (D120-19) - nên số chỉ bị bỏ khỏi từ khoá, còn phần TÊN vẫn tra bình thường. Trước đây cả chuỗi (kèm số) bị dùng làm từ khoá nên
 * không khớp tên nào, và model còn nói như thể đã tìm theo số.
 */
export function tachSoDienThoai(query: string): { name: string; hadPhone: boolean; phoneDigits: string } {
  const PHONE = /(?:\+?84|0)?[\s.-]?\d(?:[\s.-]?\d){7,10}/g;
  const name = query.replace(PHONE, " ").replace(/\s+/g, " ").trim();
  const phoneDigits = (query.match(PHONE) ?? []).map((m) => m.replace(/\D/g, "")).join("");
  return { name, hadPhone: name !== query.replace(/\s+/g, " ").trim(), phoneDigits };
}
