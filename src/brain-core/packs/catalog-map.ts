/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// @axis twin-agent-axis@1 pack catalog_map
// [2026-10-09 03:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-F2/F2b — gói `catalog_map` (projection-pack@1.2, doc 25 §1.6): nhóm hàng, không món

/**
 * Bản đồ NHÓM hàng của shop (≤ 200 nhóm, ≤ 32 KB): tên, cha, số món, tồn, khoảng giá, facet để hỏi, câu hỏi gợi sẵn.
 * Audience base (khách cũng đọc), mode `stock` khi kéo - như `catalog`. Vào prompt CHỈ khi câu có ý định sản phẩm, và chỉ
 * tóm tắt cấp 1 ≤ 1500 byte; chi tiết một nhóm ở resource `bizcity://product/group/{id}` (bản cell).
 * Lượt KHÁCH lọc theo phạm vi danh mục của Guru (`scope.product_cat_ids`, D95-20): id đã chọn + con cháu theo `parent`;
 * rỗng ⇒ mọi nhóm. Lượt chủ/nhân sự ⇒ mọi nhóm. Mọi hàm ở đây THUẦN.
 */

export type BizCityCatalogMapGroup = {
  id: number;
  name: string;
  parent: number;
  count: number;
  in_stock: number;
  price_min: number;
  price_max: number;
  facets: Record<string, string[]>;
  ask_first: string[];
  strategic_count: number;
};

export const CATALOG_MAP_MAX_GROUPS = 200;
export const CATALOG_MAP_NAME_MAX = 80;
export const CATALOG_MAP_QUESTION_MAX = 120;
export const CATALOG_MAP_MAX_FACETS = 6;
export const CATALOG_MAP_MAX_FACET_VALUES = 8;
export const CATALOG_MAP_SUMMARY_MAX_BYTES = 1500;

type O = Record<string, unknown>;
const str = (v: unknown, max: number): string => (typeof v === "string" ? v : v == null ? "" : String(v)).replace(/\s+/g, " ").trim().slice(0, max);
const int = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
};
const money = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** Một nhóm từ exporter ⇒ hình cố định, chuỗi đã cắt; id sai / thiếu tên ⇒ null. Không bao giờ ném. */
export function bizcityCleanCatalogMapGroup(o: O): BizCityCatalogMapGroup | null {
  const id = Number(o.id);
  const name = str(o.name, CATALOG_MAP_NAME_MAX);
  if (!Number.isInteger(id) || id <= 0 || !name) return null;
  const facets: Record<string, string[]> = {};
  const rawFacets = o.facets && typeof o.facets === "object" && !Array.isArray(o.facets) ? (o.facets as O) : {};
  for (const [k, vals] of Object.entries(rawFacets)) {
    if (Object.keys(facets).length >= CATALOG_MAP_MAX_FACETS) break;
    const key = str(k, 40);
    if (!key || !Array.isArray(vals)) continue;
    const list: string[] = [];
    for (const v of vals) {
      const t = str(v, 40);
      if (t && !list.includes(t)) list.push(t);
      if (list.length >= CATALOG_MAP_MAX_FACET_VALUES) break;
    }
    if (list.length) facets[key] = list;
  }
  const ask: string[] = [];
  for (const q of Array.isArray(o.ask_first) ? o.ask_first : []) {
    const t = str(q, CATALOG_MAP_QUESTION_MAX);
    if (t && !ask.includes(t)) ask.push(t);
    if (ask.length >= 3) break;
  }
  const lo = money(o.price_min);
  const hi = money(o.price_max);
  return {
    id,
    name,
    parent: int(o.parent) === id ? 0 : int(o.parent),
    count: int(o.count),
    in_stock: int(o.in_stock),
    price_min: lo && hi ? Math.min(lo, hi) : lo,
    price_max: lo && hi ? Math.max(lo, hi) : hi,
    facets,
    ask_first: ask,
    strategic_count: int(o.strategic_count),
  };
}

/**
 * D95-20: nhóm của lượt KHÁCH theo phạm vi của Guru. `productCatIds` rỗng ⇒ mọi nhóm; không thì id đã chọn + mọi con cháu
 * (theo `parent`), giữ thứ tự đầu vào. Id không có trong gói thì không thêm gì.
 */
export function bizcityCatalogMapForTurn<T extends { id: number; parent: number }>(groups: readonly T[], productCatIds: readonly number[] | undefined): T[] {
  const chosen = new Set((productCatIds ?? []).filter((n) => Number.isInteger(n) && n > 0));
  if (chosen.size === 0) return [...groups];
  const keep = new Set<number>();
  for (const g of groups) if (chosen.has(g.id)) keep.add(g.id);
  let grew = true;
  while (grew) {
    grew = false;
    for (const g of groups) {
      if (!keep.has(g.id) && keep.has(g.parent)) {
        keep.add(g.id);
        grew = true;
      }
    }
  }
  return groups.filter((g) => keep.has(g.id));
}

const bytes = (s: string): number => Buffer.byteLength(s, "utf8");

function priceRange(g: BizCityCatalogMapGroup): string {
  const k = (n: number) => (n >= 1000 ? `${Math.round(n / 1000).toLocaleString("vi-VN")}k` : String(n));
  if (!g.price_min && !g.price_max) return "";
  return g.price_min === g.price_max || !g.price_max ? ` · ~${k(g.price_min || g.price_max)}` : ` · ${k(g.price_min)}–${k(g.price_max)}`;
}

/**
 * Tóm tắt CẤP 1 (≤ 1500 byte): mỗi nhóm gốc (cha 0 hoặc cha không có trong tập) một dòng "tên (#id) · số món · khoảng giá ·
 * nhóm con"; hết chỗ ⇒ "(còn N nhóm…)". Rỗng ⇒ "".
 */
export function bizcityCatalogMapSummary(groups: readonly BizCityCatalogMapGroup[], maxBytes = CATALOG_MAP_SUMMARY_MAX_BYTES): string {
  if (groups.length === 0) return "";
  const ids = new Set(groups.map((g) => g.id));
  const roots = groups.filter((g) => g.parent === 0 || !ids.has(g.parent));
  const head = "Nhóm hàng của shop (dữ liệu gói, chỉ nhóm — giá/tồn từng món phải tìm bằng công cụ tìm sản phẩm với group_id):";
  const lines = [head];
  let used = bytes(head);
  let shown = 0;
  for (const r of roots) {
    const kids = groups.filter((g) => g.parent === r.id);
    let line = `- ${r.name} (#${r.id}) · ${r.count} món${priceRange(r)}`;
    if (kids.length) {
      const names: string[] = [];
      for (const k of kids) {
        const next = `${line}: ${[...names, `${k.name} (#${k.id})`].join(", ")}`;
        if (bytes(next) > 220) break;
        names.push(`${k.name} (#${k.id})`);
      }
      if (names.length) line += `: ${names.join(", ")}${names.length < kids.length ? `, +${kids.length - names.length}` : ""}`;
      else line += ` · ${kids.length} nhóm con`;
    }
    const more = `\n(còn ${roots.length - shown} nhóm nữa)`;
    if (used + 1 + bytes(line) + bytes(more) > maxBytes) break;
    lines.push(line);
    used += 1 + bytes(line);
    shown++;
  }
  if (shown < roots.length) lines.push(`(còn ${roots.length - shown} nhóm nữa)`);
  return lines.join("\n");
}

/** Chi tiết một nhóm cho resource `bizcity://product/group/{id}`: nhóm + các con trực tiếp (id, tên, số món); không thấy ⇒ null */
export function bizcityCatalogMapGroupDetail(groups: readonly BizCityCatalogMapGroup[], id: number): (BizCityCatalogMapGroup & { children: { id: number; name: string; count: number }[] }) | null {
  const g = groups.find((x) => x.id === id);
  if (!g) return null;
  return { ...g, children: groups.filter((x) => x.parent === id).map((x) => ({ id: x.id, name: x.name, count: x.count })) };
}

const CUE_RE = /(^|[^\p{L}])(mua|tìm|giá|bán|tư vấn|đặt hàng|còn hàng|còn không|loại nào|nên dùng|gợi ý|bao nhiêu tiền)($|[^\p{L}])/u;
const CO_KHONG_RE = /(^|[^\p{L}])có([^\p{L}].*)?[^\p{L}](không|ko|k)($|[^\p{L}])/u;
const ASCII_CUE_RE = /(^|[^a-z])(mua|tim|gia|ban|tu van|dat hang|con hang|loai nao)($|[^a-z])/;
const STOP = new Set(["cho", "các", "của", "loại", "hàng", "và", "the", "cac", "cua", "loai", "hang", "va"]);

function stripMarks(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d");
}

/**
 * Câu có ý định SẢN PHẨM (nạp tóm tắt catalog_map hay không). Xét trên câu CÒN DẤU ("mua" ≠ "múa", "sữa" ≠ "sửa"): một từ gợi
 * (mua/tìm/có…không/giá/còn hàng/tư vấn…) VÀ một từ có nghĩa (≥ 3 ký tự) của tên nhóm. Câu gõ không dấu ⇒ so trên bản bỏ dấu.
 */
export function bizcityProductIntent(text: string, groupNames: readonly string[]): boolean {
  const t = String(text ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  if (!t || groupNames.length === 0) return false;
  const plain = stripMarks(t) === t;
  const cue = plain ? ASCII_CUE_RE.test(t) || /(^|[^a-z])co([^a-z].*)?[^a-z](khong|ko|k)($|[^a-z])/.test(t) : CUE_RE.test(t) || CO_KHONG_RE.test(t);
  if (!cue) return false;
  const words = new Set<string>();
  for (const n of groupNames) {
    for (const w of String(n).toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
      const k = plain ? stripMarks(w) : w;
      if ([...k].length >= 3 && !STOP.has(k)) words.add(k);
    }
  }
  for (const w of words) {
    const re = new RegExp(`(^|[^\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}])`, "u");
    if (re.test(t)) return true;
  }
  return false;
}
