/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
/**
 * [2026-10-18 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-N5 (doc 80 D120-37) — "ý định chờ chọn": cell hỏi chủ chọn người/file (trùng tên) rồi nhớ phần đã hiểu (nội dung, giờ, file) tới khi chủ trả lời.
 * Bộ nhớ tiến trình, hết hạn 10 phút theo thread chủ; cell restart ⇒ mất (chủ chỉ cần nhắn lại). Pure module (đồng hồ tiêm vào).
 */

const strip = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();

export type Store<T> = {
  set(key: string, value: T, now: number): void;
  get(key: string, now: number): T | undefined;
  clear(key: string): void;
};

export function createStore<T>(ttlMs: number): Store<T> {
  const m = new Map<string, { at: number; v: T }>();
  return {
    set: (key, value, now) => void m.set(key, { at: now, v: value }),
    get: (key, now) => {
      const e = m.get(key);
      if (!e) return undefined;
      if (now - e.at > ttlMs) {
        m.delete(key);
        return undefined;
      }
      return e.v;
    },
    clear: (key) => void m.delete(key),
  };
}

const WORD_NUM: Record<string, number> = { mot: 1, hai: 2, ba: 3, bon: 4, nam: 5, sau: 6, bay: 7, tam: 8 };

/**
 * Câu trả lời chọn: "1", "số 2", "1 và 3", "1,3", "cả hai", "tất cả", hoặc một phần tên DUY NHẤT. Trả về chỉ số 0-based, hoặc undefined = không phải câu chọn
 * (câu dài/khác nội dung KHÔNG bị coi là chọn, để lệnh mới của chủ không bị nuốt).
 */
export function parseChoice(text: string, optionNames: readonly string[]): number[] | undefined {
  const n = optionNames.length;
  if (n === 0) return undefined;
  // [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §12 A1 — chủ CHÉP NGUYÊN dòng lựa chọn ("1. hop-dong-thanh-toan-tour-phuong-nam.docx", ca thật 16:02)
  // hoặc gõ đúng tên dài: câu > 40 ký tự trước đây bị bỏ ⇒ lượt rơi về model và model bịa. Nhận khi phần tên khớp đúng MỘT lựa chọn (số đi kèm phải trùng lựa chọn đó).
  const core = (s: string): string => strip(s).replace(/\.(?:docx?|xlsx?|pdf|pptx?|txt|csv)$/, "").replace(/[^a-z0-9]+/g, " ").trim();
  const echo = /^\s*(?:số\s*)?(\d{1,2})\s*[.):-]\s*(.{3,})$/iu.exec(text.normalize("NFC")) ?? (core(text).length >= 12 ? ([text, "", text] as const) : null);
  if (echo) {
    const name = core(echo[2]!);
    const opts = optionNames.map(core);
    // câu chứa tên + nhiều chữ khác ("soạn lại hợp đồng <tên> sang đặt cọc …") là LỆNH MỚI, không phải câu chọn: chỉ cho thừa ≤ 12 ký tự
    const hit = opts.map((o, i) => (o && name && (o === name || (name.length >= 6 && (o.includes(name) || (name.includes(o) && name.length <= o.length + 12)))) ? i : -1)).filter((i) => i >= 0);
    const num = echo[1] ? Number(echo[1]) : 0;
    if (hit.length === 1 && (!num || num === hit[0]! + 1)) return hit;
    if (num >= 1 && num <= n && hit.includes(num - 1)) return [num - 1];
  }
  const t = strip(text).replace(/[^a-z0-9\s,+]/g, " ").replace(/\s+/g, " ").trim();
  if (!t || t.length > 40) return undefined;
  if (/^(?:ca hai|ca 2|ca ba|ca 3|ca bon|ca 4|tat ca|het|gui het|ca nhom nay|all)(?: nhe| di| luon)?$/.test(t)) return Array.from({ length: n }, (_, i) => i);
  const m = /^(?:so |nguoi |nhom |cai |chon |gui |chon so )?(\d+|mot|hai|ba|bon|nam|sau|bay|tam)(?:\s*(?:,|\+|va|and|voi)\s*(\d+|mot|hai|ba|bon|nam|sau|bay|tam))*(?: nhe| di| thoi| luon)?$/.exec(t);
  if (m) {
    const nums = [...t.matchAll(/\d+|\b(?:mot|hai|ba|bon|nam|sau|bay|tam)\b/g)].map((x) => (/^\d+$/.test(x[0]) ? Number(x[0]) : WORD_NUM[x[0]]!));
    const idx = [...new Set(nums)].filter((k) => k >= 1 && k <= n).map((k) => k - 1);
    return idx.length > 0 && idx.length === new Set(nums).size ? idx : undefined;
  }
  if (t.length >= 3) {
    const hits = optionNames.map((o, i) => (strip(o).includes(t) ? i : -1)).filter((i) => i >= 0);
    if (hits.length === 1) return hits;
  }
  return undefined;
}
