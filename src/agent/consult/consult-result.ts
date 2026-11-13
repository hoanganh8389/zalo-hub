/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 03:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G1 — đọc `consult-result@1` (doc 25 §1.2, fixture consult/consult.product.json)
import { z } from "zod";

/**
 * Hình kết quả chung của MỌI tool tìm phía client (miền `product` đợt này; `service_slot`, `scenario`, `knowledge`, `staff` sau).
 * Parser khoan dung từng món: khoá lạ bị bỏ (zod strip), trường sai kiểu rơi về mặc định, món thiếu `ref` bị bỏ cả dòng.
 * `advice` / `pitch` / `compliance` là DỮ LIỆU - consult-block bọc `wrapUntrustedContent` trước khi vào prompt.
 * Không đúng hợp đồng (không phải object, `contract` khác `consult-result@1.x`, không có mảng `items`) ⇒ null.
 */

export const CONSULT_RESULT_CONTRACT_RE = /^consult-result@1(\.\d+){0,2}$/;
export const CONSULT_MAX_ITEMS = 5;
export const CONSULT_MAX_ASK_NEXT = 3;

export const CONSULT_DOMAINS = ["product", "service_slot", "scenario", "knowledge", "staff"] as const;
export type BizCityConsultDomain = (typeof CONSULT_DOMAINS)[number];
export const CONSULT_BASES = ["advice", "attrs", "scenario", "text"] as const;
export type BizCityConsultBasis = (typeof CONSULT_BASES)[number];

const str = (max: number) => z.string().catch("").transform((s) => s.slice(0, max));
const strList = (maxItems: number, maxChars: number) =>
  z
    .array(z.unknown())
    .catch([])
    .transform((a) => a.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.slice(0, maxChars)).slice(0, maxItems));
const httpsOrEmpty = z
  .string()
  .catch("")
  .transform((s) => (/^https?:\/\//i.test(s.trim()) ? s.trim().slice(0, 500) : ""));
const numOrNull = z.union([z.number(), z.null()]).catch(null).transform((n) => (n === null || Number.isFinite(n) ? n : null));

const FactsSchema = z
  .object({
    price: numOrNull.optional(),
    regular_price: numOrNull.optional(),
    currency: str(8).optional(),
    stock: str(20).optional(),
    group: str(120).optional(),
    attrs: z
      .record(z.string(), z.unknown())
      .catch({})
      .transform((r) => Object.fromEntries(Object.entries(r).filter(([k, v]) => k.trim() !== "" && typeof v === "string").slice(0, 12).map(([k, v]) => [k.slice(0, 60), String(v).slice(0, 120)])))
      .optional(),
    short: str(200).optional(),
  })
  .catch({});

const AdviceSchema = z
  .object({
    tier: str(20).optional(),
    audience: strList(5, 40).optional(),
    goals: strList(6, 40).optional(),
    avoid_for: strList(6, 40).optional(),
    pitch: str(300).optional(),
    pair_with: z.array(z.unknown()).catch([]).transform((a) => a.filter((x): x is number => Number.isInteger(x) && (x as number) > 0).slice(0, 3)).optional(),
  })
  .nullable()
  .catch(null);

const MatchSchema = z
  .object({
    score: z.number().catch(0).transform((n) => Math.max(0, Math.min(100, Math.round(n)))),
    basis: z.enum(CONSULT_BASES).catch("text"),
    reasons: strList(8, 80),
    gaps: strList(8, 40),
    excluded_by: strList(6, 60),
  })
  .catch({ score: 0, basis: "text", reasons: [], gaps: [], excluded_by: [] });

const ItemSchema = z.object({
  ref: z.string().regex(/^[a-z_]{1,20}:[A-Za-z0-9_.-]{1,64}$/),
  title: str(200).default(""),
  facts: FactsSchema.default({}),
  media: z
    .object({ image_url: httpsOrEmpty.optional(), gallery: z.array(z.unknown()).catch([]).transform((a) => a.filter((x): x is string => typeof x === "string" && /^https?:\/\//i.test(x)).slice(0, 4)).optional() })
    .catch({})
    .default({}),
  link: httpsOrEmpty.default(""),
  advice: AdviceSchema.default(null),
  match: MatchSchema.default({ score: 0, basis: "text", reasons: [], gaps: [], excluded_by: [] }),
  next_tool: z
    .string()
    .catch("none")
    .transform((s) => (/^(order|booking|brief|contact_staff|none|run_scenario:[a-z0-9][a-z0-9_-]{0,79})$/.test(s) ? s : "none"))
    .default("none"),
  compliance: str(200).default(""),
});

export type BizCityConsultItem = z.infer<typeof ItemSchema>;

export type BizCityConsultResult = {
  contract: string;
  domain: BizCityConsultDomain;
  items: BizCityConsultItem[];
  ask_next: string[];
  as_of: string;
  truncated: boolean;
};

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** `json` = object hoặc chuỗi JSON. Món hỏng bị bỏ riêng lẻ; ≤ 5 món, sắp theo điểm giảm dần (ổn định theo thứ tự site). */
export function parseConsultResult(json: unknown): BizCityConsultResult | null {
  let raw: unknown = json;
  if (typeof json === "string") {
    try {
      raw = JSON.parse(json);
    } catch {
      return null;
    }
  }
  const o = obj(raw);
  if (!o || !Array.isArray(o.items)) return null;
  const contract = typeof o.contract === "string" ? o.contract : "";
  if (!CONSULT_RESULT_CONTRACT_RE.test(contract)) return null;
  const domain = (CONSULT_DOMAINS as readonly string[]).includes(String(o.domain)) ? (o.domain as BizCityConsultDomain) : null;
  if (!domain) return null;
  const items: BizCityConsultItem[] = [];
  for (const it of o.items) {
    const r = ItemSchema.safeParse(it);
    if (r.success && !items.some((x) => x.ref === r.data.ref)) items.push(r.data);
  }
  items.sort((a, b) => b.match.score - a.match.score);
  const ask = Array.isArray(o.ask_next) ? o.ask_next.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim().slice(0, 120)) : [];
  return {
    contract,
    domain,
    items: items.slice(0, CONSULT_MAX_ITEMS),
    ask_next: ask.slice(0, CONSULT_MAX_ASK_NEXT),
    as_of: typeof o.as_of === "string" ? o.as_of.slice(0, 40) : "",
    truncated: o.truncated === true || items.length > CONSULT_MAX_ITEMS,
  };
}
