// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-11-12 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-5/S001-6 (AF-12 d) — danh bạ tên → uid theo nhóm, để không bao giờ phải hỏi người dùng userId khi tag.
import type { Mention } from "zca-js";

/**
 * Danh bạ thành viên của từng nhóm, CHỈ trong bộ nhớ, khoá `${accountId}:${threadId}`
 * (cùng định dạng `threadKey` của `send-reply-in-parts.ts`).
 *
 * Nguồn (đều là dữ liệu server Zalo, không phải lời tự xưng trong chat):
 * người gửi tin nhóm (`senderId` + `senderName`), mention trong tin đến (uid + đoạn chữ),
 * và `getGroupInfo().currentMems[].dName` khi tool cần tra.
 *
 * Mất khi restart là chấp nhận được: tool `tag_member` tự nạp lại từ `getGroupInfo`.
 * Uid KHÔNG bao giờ đi vào prompt (R-CONTACT-ID) - chỉ tool và đường gửi dùng.
 */

export type GroupMember = { uid: string; name: string };

const MAX_THREADS = 400;
const MAX_MEMBERS_PER_THREAD = 500;
/** Nạp lại danh sách đầy đủ từ Zalo không quá một lần mỗi 10 phút / nhóm */
const FULL_LOAD_TTL_MS = 10 * 60 * 1000;

const danhBa = new Map<string, Map<string, string>>();
const lanNapDu = new Map<string, number>();

export function groupKey(accountId: string, threadId: string): string {
  return `${accountId}:${threadId}`;
}

/** Bỏ dấu, `đ` → `d`, chữ thường, gộp khoảng trắng, bỏ `@` đầu */
export function chuanHoaTen(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Phần tên trước " - " (vd "Trang Hana - Phiên Bản Số" ⇒ "Trang Hana"); không có thì chính nó */
export function tenGoc(s: string): string {
  const i = s.indexOf(" - ");
  return (i > 0 ? s.slice(0, i) : s).trim();
}

function soHopLe(uid: string): boolean {
  // "-1" là @all của Zalo; uid thật là chuỗi số dài
  return /^\d{5,}$/.test(uid);
}

export function noteGroupMembers(key: string, members: GroupMember[]): void {
  let m = danhBa.get(key);
  if (!m) {
    if (danhBa.size >= MAX_THREADS) {
      const cuNhat = danhBa.keys().next().value;
      if (cuNhat !== undefined) {
        danhBa.delete(cuNhat);
        lanNapDu.delete(cuNhat);
      }
    }
    m = new Map();
    danhBa.set(key, m);
  } else {
    // đẩy nhóm vừa dùng xuống cuối (LRU theo thứ tự chèn của Map)
    danhBa.delete(key);
    danhBa.set(key, m);
  }
  for (const { uid, name } of members) {
    const ten = name.replace(/^@+/, "").trim();
    if (!soHopLe(uid) || !ten) continue;
    m.delete(uid);
    m.set(uid, ten);
    if (m.size > MAX_MEMBERS_PER_THREAD) {
      const cu = m.keys().next().value;
      if (cu !== undefined) m.delete(cu);
    }
  }
}

export function membersOf(key: string): GroupMember[] {
  const m = danhBa.get(key);
  return m ? [...m].map(([uid, name]) => ({ uid, name })) : [];
}

/**
 * Người khớp tên. Thứ tự: khớp trọn (không dấu) ⇒ khớp tên gốc trước " - " ⇒ tên hỏi là
 * tiền tố theo từ của tên trong nhóm. Dừng ở tầng đầu tiên có kết quả.
 */
export function findMembersByName(key: string, name: string): GroupMember[] {
  return matchMembersByName(membersOf(key), name);
}

// [2026-11-13 08:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 (group admin giữ 10 tool, chủ chốt 2026-11-13) — cùng luật khớp tên cho một danh sách bất kỳ (vd danh sách chờ duyệt)
export function matchMembersByName(ds: readonly GroupMember[], name: string): GroupMember[] {
  const q = chuanHoaTen(name);
  if (!q) return [];
  const qGoc = chuanHoaTen(tenGoc(name.replace(/^@+/, "")));
  const tang1 = ds.filter((x) => chuanHoaTen(x.name) === q);
  if (tang1.length > 0) return tang1;
  const tang2 = ds.filter((x) => {
    const g = chuanHoaTen(tenGoc(x.name));
    return g === q || g === qGoc || chuanHoaTen(x.name) === qGoc;
  });
  if (tang2.length > 0) return tang2;
  return ds.filter((x) => {
    const n = chuanHoaTen(x.name);
    return n.startsWith(`${q} `) || n.startsWith(`${qGoc} `);
  });
}

export function needsFullLoad(key: string, now = Date.now()): boolean {
  const t = lanNapDu.get(key);
  return t === undefined || now - t > FULL_LOAD_TTL_MS;
}

export function markFullLoad(key: string, now = Date.now()): void {
  lanNapDu.set(key, now);
}

/** `getGroupInfo` của zca-js ⇒ thành viên có tên (`currentMems[].id/dName`) */
export function membersFromGroupInfo(info: unknown, threadId: string): GroupMember[] {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const i = info as any;
  const group = i?.gridInfoMap?.[threadId] ?? i;
  const mems: unknown = group?.currentMems;
  if (!Array.isArray(mems)) return [];
  const out: GroupMember[] = [];
  for (const m of mems as { id?: unknown; dName?: unknown; zaloName?: unknown }[]) {
    const uid = String(m?.id ?? "");
    const name = String(m?.dName ?? m?.zaloName ?? "").trim();
    if (uid && name) out.push({ uid, name });
  }
  return out;
}

/**
 * Mention thật cho mọi "@Tên" trong `text` khớp một thành viên đã biết của nhóm.
 * Khớp theo tên đầy đủ hoặc tên gốc trước " - "; tên gốc trùng giữa hai người thì bỏ
 * (không đoán). Sau chữ khớp phải là ranh giới (không phải chữ / số). Bỏ vị trí đã có
 * trong `existing` (vd tag lại ở đầu đoạn) để không gắn hai lần.
 */
export function mentionsFromText(text: string, members: GroupMember[], existing: Mention[] = []): Mention[] {
  if (!text.includes("@") || members.length === 0) return [];
  const thuongText = text.toLowerCase();
  if (thuongText.length !== text.length) return [];

  const demGoc = new Map<string, number>();
  for (const m of members) {
    const g = tenGoc(m.name).toLowerCase();
    demGoc.set(g, (demGoc.get(g) ?? 0) + 1);
  }
  const ungVien: { chu: string; uid: string }[] = [];
  for (const m of members) {
    ungVien.push({ chu: `@${m.name}`.toLowerCase(), uid: m.uid });
    const g = tenGoc(m.name);
    if (g !== m.name && demGoc.get(g.toLowerCase()) === 1) ungVien.push({ chu: `@${g}`.toLowerCase(), uid: m.uid });
  }
  ungVien.sort((a, b) => b.chu.length - a.chu.length);

  const daCo = new Set(existing.map((e) => e.pos));
  const ketQua: Mention[] = [];
  let i = thuongText.indexOf("@");
  while (i >= 0) {
    if (!daCo.has(i)) {
      for (const u of ungVien) {
        if (!thuongText.startsWith(u.chu, i)) continue;
        const sau = text.charAt(i + u.chu.length);
        if (sau && /[\p{L}\p{N}]/u.test(sau)) continue;
        ketQua.push({ pos: i, uid: u.uid, len: u.chu.length });
        break;
      }
    }
    i = thuongText.indexOf("@", i + 1);
  }
  return ketQua;
}

export function resetGroupMemberDirectoryForTest(): void {
  danhBa.clear();
  lanNapDu.clear();
}
