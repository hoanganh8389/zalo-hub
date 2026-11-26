// @axis twin-agent-axis@1 pack owner_knowledge,notebook_meta,sales,orders,customers,stock,astro_self,catalog,automation,catalog_map,skills,doc_index,group_index
import type { DocIndexItem, GroupIndexGroupItem, GroupIndexItem, NotebookMetaItem, OwnerKnowledgeItem, PackKind } from "./store.js";
import { bizcityCleanCatalogMapGroup, CATALOG_MAP_MAX_GROUPS } from "./catalog-map.js";
import { bizcitySanitizeScenarioAsk, SCENARIO_CRM_FIELDS, type BizCityCrmField, type BizCityScenarioAsk } from "../../agent/tools/scenario-ask-gate.js"; // [2026-10-09 04:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-C5 // [2026-10-09 03:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-F2

/**
 * PHASE-0.87 BC-3/BC-4 - item shapes of every owner pack kind (projection-pack@1 §5) and the cleaner the sync runs on
 * each pulled page before storing. The site owns the data; the cell keeps only the listed fields, clipped, so a
 * misbehaving exporter can never grow a pack with extra columns. Customers are re-masked here (defence in depth for
 * §6.3): whatever the site sent, a phone keeps at most its last 3 digits and no email/address field survives.
 */

export type SalesPeriodItem = {
  row: "period";
  grain: "day" | "month";
  /** day: YYYY-MM-DD · month: YYYY-MM */
  date: string;
  order_count: number;
  paid_count: number;
  gross: number;
  net: number;
  refunds: number;
  aov: number;
  currency: string;
};
export type SalesTopProductItem = { row: "top_product"; product_id: number; name: string; qty: number; gross: number; currency: string };
export type SalesItem = SalesPeriodItem | SalesTopProductItem;

export type OrderItem = {
  order_ref: string;
  date: string;
  total: number;
  currency: string;
  status: string;
  customer_label_masked: string;
  items_count: number;
};

export type CustomerItem = {
  contact_ref: string;
  name: string;
  phone_masked: string;
  orders: number;
  total_spent: number;
  last_order_at: string;
  crm_stage: string;
  last_contact_at: string;
};

export type StockItem = { product_id: number; name: string; stock_qty: number; status: "low" | "out" };

export type AstroSelfItem = {
  profile_ref: string;
  natal_summary: string;
  periods: { from: string; to: string; highlights: string }[];
};

/**
 * PHASE-0.88 L2-6 - one product of the public catalog (`bizcity://product/{id}`, audience base): only facts a customer may
 * hear. `stock` is a label, never a quantity. Price 0 = no listed price (the tool says "liên hệ", never "0đ").
 */
export type CatalogItem = {
  id: number;
  name: string;
  price: number;
  currency: string;
  stock: "instock" | "low" | "out";
  short_description: string;
  permalink: string;
};

/**
 * [2026-10-06 09:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-5 — một kịch bản tự động hoá trong gói `automation` (automation-scenario@1 §3, fixture
 * `automation/scenario.pack.json`): chỉ NHÃN để nhận diện. Không bao giờ có graph, prompt, trigger_config, standing_auth,
 * workflow_id hay link sửa (R-MEMORY-5-95) - cleaner chỉ chép các khoá liệt kê dưới đây nên khoá lạ tự rơi.
 * `effects` (automation-scenario@1.2.0, doc 20 §2) do site TÍNH từ graph, danh sách đóng.
 */
export const AUTOMATION_EFFECTS = ["read", "generate", "publish_shop", "order", "booking", "crm_note", "message_other"] as const;
export type AutomationEffect = (typeof AUTOMATION_EFFECTS)[number];
// [2026-10-07 11:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-B1 — automation-scenario@1.3.0 (doc 10 D94-10/11/21): kịch bản CHƯA cấu hình cũng vào gói
// (`status` + `missing[]`, cell nói thật và không gọi), `item_rev` để site/cell so lệch từng kịch bản, input giàu (nhãn · kiểu ·
// nguồn · câu hỏi) để cell biết tự làm hay hỏi người, `target` = kênh đăng (đăng phải rõ kênh, D94-21). Mọi khoá mới đều tuỳ chọn.
export const AUTOMATION_INPUT_TYPES = ["text", "long_text", "image", "audio", "url", "number", "date", "choice"] as const;
export type AutomationInputType = (typeof AUTOMATION_INPUT_TYPES)[number];
export const AUTOMATION_TARGET_KINDS = ["web", "facebook", "zalo_oa", "other"] as const;
export type AutomationTargetKind = (typeof AUTOMATION_TARGET_KINDS)[number];
// [2026-10-09 04:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-C5 — 1.5.0: crm_field (tra contact_known trước khi hỏi) · consent (đọc lại che + chờ "ok")
// [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95 — `options` của input lựa chọn (vd cách thanh toán) đi theo gói để cell hỏi đúng lựa chọn
// [2026-10-09 10:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-Q4 (Q95-5) — `ask_at: "confirm"` = không hỏi trong câu gộp, nêu ở tin xác nhận tổng;
// `default` = giá trị cell điền vào bản xem trước khi người dùng chưa nói (vd thanh toán COD), người dùng đổi ở tin xác nhận.
export type AutomationScenarioInput = { name: string; required: boolean; label?: string; type?: AutomationInputType; source?: string; ask?: string; crm_field?: BizCityCrmField; consent?: boolean; min_words?: number; options?: string[]; ask_at?: "confirm"; default?: string };
export type AutomationScenarioMissing = { key: string; label: string; who_fixes: "owner" | "staff" | "site" };
export type AutomationScenarioStatus = "usable" | "not_configured";
export type AutomationScenarioItem = {
  slug: string;
  name: string;
  one_line: string;
  keywords: string[];
  inputs: AutomationScenarioInput[];
  roles: string[];
  audience: "owner_agent" | "guest";
  effects: AutomationEffect[];
  /** 1.6.0 (PHASE-0.97 S97-L12, R-NB-10) — WP capability của người chạy mà kịch bản cần, site TÍNH từ graph; vắng = không cần quyền riêng */
  required_caps?: string[];
  reply: "verbatim" | "compose";
  eta_seconds: number;
  /** 1.3.0 — vắng = usable (gói 1.2 chỉ xuất kịch bản dùng được) */
  status?: AutomationScenarioStatus;
  missing?: AutomationScenarioMissing[];
  /** 1.3.0 — 8 hex của sha256(item chuẩn hoá) do site tính; "" khi site chưa gửi */
  item_rev?: string;
  /** 1.3.0 — kênh đăng của kịch bản có tác động publish_shop */
  target?: { kind: AutomationTargetKind; label: string };
  /** [2026-10-09 04:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-C5 — 1.5.0 khối `ask` của bản khai (số ý / vòng / tra trước); vắng ⇒ mặc định {3, 2, []} */
  ask?: BizCityScenarioAsk;
};
const AUTOMATION_MAX_MISSING = 4;
// [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95 — cho tên tool MCP có dấu chấm (cell_tool:commerce.search_products); cùng mẫu với site INPUT_SOURCE_RE
const AUTOMATION_SOURCE_RE = /^(ask_user|site_default|cell_tool:[a-z0-9_]{1,40}(\.[a-z0-9_]{1,40}){0,2})$/;
const ITEM_REV_RE = /^[a-f0-9]{8}$/;
/** Trần của gói `automation` (automation-scenario@1 §3): 60 kịch bản; mỗi kịch bản ≤ 12 từ khoá × ≤ 40 ký tự, ≤ 8 tham số */
export const AUTOMATION_PACK_MAX_ITEMS = 60;
const AUTOMATION_MAX_KEYWORDS = 12;
const AUTOMATION_MAX_KEYWORD_CHARS = 40;
const AUTOMATION_MAX_INPUTS = 8;
const AUTOMATION_ONE_LINE_CHARS = 160;
const SLUG_RE = /^[a-z0-9][a-z0-9_.-]{0,63}$/;

const strList = (v: unknown, maxItems: number, maxChars: number, lower = false): string[] => {
  const out: string[] = [];
  for (const x of Array.isArray(v) ? v : []) {
    const t = str(x, maxChars * 2).trim().replace(/\s+/g, " ").slice(0, maxChars);
    const k = lower ? t.toLowerCase() : t;
    if (k && !out.includes(k)) out.push(k);
    if (out.length >= maxItems) break;
  }
  return out;
};

const STOCK_LABELS: Record<string, CatalogItem["stock"]> = { instock: "instock", in_stock: "instock", low: "low", out: "out", outofstock: "out", out_of_stock: "out" };

/**
 * [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101 S101-L6 — một skill đã duyệt trong gói `skills` (projection-pack §5): CHỈ NHÃN
 * (name / description / tools / scope / version); thân SKILL.md đọc qua tool `skills.get` khi cần (R-M595). ≤ 60 mục.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B1 — `hash` = 16 hex sha256 thân (khớp `skill_plans.body_hash`); tools nhận cả tool của cell (web_search, create_excel_file…)
// [2026-10-22 05:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S127-SK3 (G-SK-7) — `ref` = the KN- code of the skill's definition row in the client's journal (site S126-K1); kept, not re-derived
// [2026-11-23 06:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K3 — + targeting (doc 22 K2) and `text` = the body of an owner always-skill (only those carry a body); an older site sends none of them
export type SkillItem = { name: string; description: string; tools: string[]; scope: "site" | "number"; version: number; updated_at: string; hash?: string; ref?: string; apply?: "always" | "on_match"; audience?: "owner" | "all"; channels?: string[]; roles?: string[]; priority?: number; text?: string };
export const SKILLS_PACK_MAX_ITEMS = 1000; // [2026-11-23 06:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K3 — owner 23/11: skills are not limited (was 60)
const SKILL_NAME_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;
const SKILL_TOOL_RE = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+){0,3}$/; // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B1 — {0,3}: tool cell không có dấu chấm
const SKILL_HASH_RE = /^[a-f0-9]{16}$/;
const SKILL_REF_RE = /^KN-[1-9]\d{0,11}$/;

type O = Record<string, unknown>;
const str = (v: unknown, max: number): string => (typeof v === "string" ? v : v == null ? "" : String(v)).slice(0, max);
const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;

/**
 * Phone → "…" + last 3 digits. An already-masked value ("…678", "***678", "xxx678") keeps its last 3 digits; a bare run
 * of 1-3 digits is not a phone and is dropped. Idempotent: maskPhone(maskPhone(x)) === maskPhone(x).
 */
export function maskPhone(v: unknown): string {
  const s = str(v, 40).trim();
  const digits = s.replace(/\D/g, "");
  if (digits.length >= 4) return `…${digits.slice(-3)}`;
  return /^[…*xX.]+\s*\d{1,3}$/.test(s) ? `…${digits}` : "";
}

/** A label that must not carry a phone/email: digits runs of 4+ collapse to the masked form, emails are dropped */
export function maskLabel(v: unknown, max = 120): string {
  return str(v, max * 2)
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "")
    .replace(/\+?\d[\d .-]{3,}\d/g, (m) => maskPhone(m))
    .trim()
    .slice(0, max);
}

/** [2026-10-17 11:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A1-1 (S121-A2, I-1) — documents per pack, a defence net under the site's 24 KB cut. */
export const DOC_INDEX_MAX_DOCS = 160;
const DOC_CODE_RE = /^(TL|JE|OUT)-\d{1,12}$/;
/** job-link@1 statuses */
const JOB_STATUSES = new Set(["pending", "running", "reviewing", "blocked", "done", "failed"]);
/** Document text: drop emails, mask VN phone numbers only — dates ("2026-12-31") and amounts ("12.000.000") stay readable. */
export function maskDocText(v: unknown, max: number): string {
  return str(v, max * 2)
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "")
    .replace(/(?<![\d.-])(?:\+?84|0)\d(?:[ .]?\d){7,9}(?![\d-])/g, (m) => maskPhone(m))
    .trim()
    .slice(0, max);
}

function cleanDocIndex(o: O): DocIndexItem | null {
  if (o.row === "meta") {
    const meta: DocIndexItem = { row: "meta", contract: str(o.contract, 40) };
    const rev = str(o.rev, 16);
    if (/^[0-9a-f]{8}$/.test(rev)) meta.rev = rev;
    const principal = str(o.principal, 12);
    if (principal === "owner" || principal === "staff" || principal === "customer") meta.principal = principal;
    return meta;
  }
  // [2026-10-22 01:07 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 S126-M2/M3 (doc-index@3 label shelves) — notebook / sheet / skill rows were dropped here (the prompt never knew the books and skills that exist)
  if (o.row === "notebook") {
    const ref = str(o.ref, 16).toUpperCase();
    if (!/^NB-\d{1,12}$/.test(ref)) return null;
    return { row: "notebook", ref, nb: num(o.nb), title: maskDocText(o.title, 80), scope: str(o.scope, 16) };
  }
  if (o.row === "sheet") {
    const key = str(o.sheet_key, 48);
    if (!/^[a-z][a-z0-9_]{0,23}\.[a-z0-9_]{1,23}$/.test(key)) return null;
    return { row: "sheet", sheet_key: key, label: maskDocText(o.label, 60), origin: str(o.origin, 12), rows: num(o.rows), last_date: DAY_RE.test(str(o.last_date, 10)) ? str(o.last_date, 10) : "" };
  }
  if (o.row === "skill") {
    const ref = str(o.ref, 16).toUpperCase();
    const name = str(o.name, 60);
    if (!/^KN-\d{1,12}$/.test(ref) || !name) return null;
    return { row: "skill", ref, name, ver: Math.max(1, num(o.ver)), status: str(o.status, 16) };
  }
  if (o.row === "shelf") {
    const kind = str(o.kind, 60);
    if (!kind) return null;
    return { row: "shelf", kind, title: maskDocText(o.title, 120), count: num(o.count), from: str(o.from, 20), to: str(o.to, 20) };
  }
  // [2026-10-21 12:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 ACI (doc 96 P-9) — doc-index@3 job rows (were dropped here, so the prompt never knew what was running)
  if (o.row === "job") {
    const ref = str(o.ref, 16).toUpperCase();
    const status = str(o.status, 12);
    if (!/^JB-\d{1,12}$/.test(ref) || !JOB_STATUSES.has(status)) return null;
    const steps = Array.isArray(o.steps) ? (o.steps as unknown[]).map((n) => Math.max(0, Math.min(99, num(n)))) : [];
    const job: DocIndexItem = {
      row: "job", ref, entry_id: num(o.entry_id), goal: maskDocText(o.goal, 80), status,
      steps: [steps[0] ?? 0, steps[1] ?? 0],
      output_refs: Array.isArray(o.output_refs) ? (o.output_refs as unknown[]).map((c) => str(c, 16).toUpperCase()).filter((c) => /^[A-Z]{2}-\d{1,12}$/.test(c)).slice(0, 8) : [],
    };
    const skill = str(o.skill, 60);
    if (skill) job.skill = skill;
    const upd = str(o.updated_at, 40);
    if (upd) job.updated_at = upd;
    return job;
  }
  // [2026-11-14 10:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B8 — the note shelf: code JE-…, title, the first words, the saved-on time
  if (o.row === "note") {
    const code = str(o.code, 24).toUpperCase();
    if (!/^JE-\d{1,12}$/.test(code)) return null;
    const text = maskDocText(o.text, 240);
    const title = maskDocText(o.title, 120);
    if (!text && !title) return null;
    return { row: "note", code, entry_id: num(o.entry_id), title, text, saved_at: str(o.saved_at, 40) };
  }
  if (o.row !== "doc") return null; // subject rows (hashes) are not used by the cell
  const code = str(o.code, 24).toUpperCase();
  if (!DOC_CODE_RE.test(code)) return null;
  const row: DocIndexItem = {
    row: "doc", code, entry_id: num(o.entry_id), kind: str(o.kind, 60), title: maskDocText(o.title, 120),
    doc_date: str(o.doc_date, 20), state: str(o.state, 16) || "captured",
  };
  const summary = maskDocText(o.summary, 160);
  if (summary) row.summary = summary;
  if (o.key && typeof o.key === "object" && !Array.isArray(o.key)) {
    const key: Record<string, string> = {};
    for (const [k, v] of Object.entries(o.key as O).slice(0, 4)) {
      if ((typeof v === "string" || typeof v === "number") && /^[a-z0-9_]{1,40}$/.test(k)) key[k] = maskDocText(v, 60);
    }
    if (Object.keys(key).length) row.key = key;
  }
  if (Array.isArray(o.tags)) {
    const tags = (o.tags as unknown[]).map((t) => str(t, 40)).filter(Boolean).slice(0, 6);
    if (tags.length) row.tags = tags;
  }
  const level = str(o.level, 4);
  if (/^L[0-3]$/.test(level)) row.level = level;
  if (num(o.nb) > 0) row.nb = num(o.nb);
  const upd = str(o.updated_at, 40);
  if (upd) row.updated_at = upd;
  // [2026-10-22 01:07 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 S126-M3 (doc-index@3 spine columns) — tier decides the next-tier hint; aud / job_ref / version / belongs ride along. All optional: a v2 site sends none.
  const layer = str(o.layer, 12);
  if (/^[a-z_]{3,12}$/.test(layer)) row.layer = layer;
  const tier = str(o.tier, 2);
  if (tier === "L1" || tier === "L2" || tier === "L3") row.tier = tier;
  const aud = str(o.aud, 8);
  if (aud === "owner" || aud === "customer") row.aud = aud;
  if (num(o.ver) > 1) row.ver = Math.min(999, num(o.ver));
  const belongs = o.belongs && typeof o.belongs === "object" ? (o.belongs as O) : null;
  if (belongs) {
    const grp = str(belongs.grp, 30);
    if (GID_RE.test(grp)) row.grp = grp;
    if (num(belongs.contact) > 0) row.contact = num(belongs.contact);
  }
  const jobRef = str(o.job_ref, 16).toUpperCase();
  if (/^JB-\d{1,12}$/.test(jobRef)) row.job_ref = jobRef;
  return row;
}

/** [2026-10-20 06:04 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 G0 — group-index@1: ≤ 30 nhóm (+ meta), ≤ 5 tệp mã TL-/JE-/OUT-, brief ≤ 3 dòng; chữ qua maskDocText (che số điện thoại). */
export const GROUP_INDEX_MAX_ROWS = 31;
const GID_RE = /^[0-9]{3,30}$/;
function cleanGroupIndex(o: O): GroupIndexItem | null {
  if (o.row === "meta") return typeof o.contract === "string" ? { row: "meta", contract: str(o.contract, 40) } : null;
  if (o.row !== "group") return null;
  const gid = str(o.gid, 30);
  if (!GID_RE.test(gid)) return null;
  const ref = str(o.ref, 16).toUpperCase();
  const files = (Array.isArray(o.files) ? (o.files as O[]) : [])
    .filter((f) => f && typeof f === "object" && DOC_CODE_RE.test(str(f.code, 24).toUpperCase()))
    .slice(0, 5)
    .map((f) => ({ code: str(f.code, 24).toUpperCase(), title: maskDocText(f.title, 80), date: DAY_RE.test(str(f.date, 10)) ? str(f.date, 10) : "" }));
  const row: GroupIndexGroupItem = {
    row: "group", ref: /^NH-\d{1,12}$/.test(ref) ? ref : "", gid, name: maskDocText(o.name, 80) || `Nhóm ${gid.slice(-6)}`,
    last_at: str(o.last_at, 20), follow: o.follow === true, files,
  };
  const b = o.brief && typeof o.brief === "object" ? (o.brief as O) : null;
  if (b) {
    const lines = (Array.isArray(b.lines) ? b.lines : []).map((l) => maskDocText(l, 200)).filter(Boolean).slice(0, 3);
    if (lines.length) row.brief = { ref: /^GB-\d{1,12}$/.test(str(b.ref, 16)) ? str(b.ref, 16) : "", level: str(b.level, 8), to: str(b.to, 20), msg_count: num(b.msg_count), lines };
  }
  return row;
}

function cleanOne(kind: PackKind, o: O): unknown | null {
  switch (kind) {
    case "group_index":
      return cleanGroupIndex(o);
    case "doc_index":
      return cleanDocIndex(o);
    case "owner_knowledge": {
      if (typeof o.chunk_id !== "string" || typeof o.text !== "string") return null;
      const row: OwnerKnowledgeItem = {
        chunk_id: o.chunk_id.slice(0, 64),
        notebook_id: num(o.notebook_id),
        source_id: num(o.source_id),
        source_title: str(o.source_title, 255),
        text: o.text.slice(0, 4000),
        hash: str(o.hash, 80),
        updated_at: str(o.updated_at, 40),
      };
      return row;
    }
    case "notebook_meta": {
      const id = Number(o.notebook_id);
      if (!Number.isInteger(id) || id <= 0) return null;
      const row: NotebookMetaItem = {
        notebook_id: id,
        title: str(o.title, 255),
        day_key: str(o.day_key, 16),
        workspace_id: str(o.workspace_id, 100),
        source_count: num(o.source_count),
        updated_at: str(o.updated_at, 40),
      };
      // S99-P31: notebook card — kept only when the site sent it, clipped like every other field
      const topic = str(o.topic, 80);
      const summary = str(o.summary, 240);
      const tags = Array.isArray(o.tags) ? (o.tags as unknown[]).map((t) => str(t, 40)).filter(Boolean).slice(0, 12) : [];
      const skeletonStatus = str(o.skeleton_status, 16);
      if (topic) row.topic = topic;
      if (summary) row.summary = summary;
      if (tags.length) row.tags = tags;
      if (skeletonStatus) row.skeleton_status = skeletonStatus;
      return row;
    }
    case "sales": {
      const currency = str(o.currency, 8) || "VND";
      if (o.row === "top_product" || (o.row === undefined && o.product_id !== undefined && o.grain === undefined)) {
        const id = Number(o.product_id);
        if (!Number.isInteger(id) || id <= 0) return null;
        const row: SalesTopProductItem = { row: "top_product", product_id: id, name: str(o.name, 200), qty: num(o.qty), gross: num(o.gross), currency };
        return row;
      }
      const grain = o.grain === "month" ? "month" : o.grain === "day" ? "day" : null;
      const date = str(o.date, 10);
      if (!grain || !(grain === "day" ? DAY_RE : MONTH_RE).test(date)) return null;
      const row: SalesPeriodItem = {
        row: "period",
        grain,
        date,
        order_count: num(o.order_count),
        paid_count: num(o.paid_count),
        gross: num(o.gross),
        net: num(o.net),
        refunds: num(o.refunds),
        aov: num(o.aov),
        currency,
      };
      return row;
    }
    case "orders": {
      const ref = str(o.order_ref, 40);
      if (!ref) return null;
      const row: OrderItem = {
        order_ref: ref,
        date: str(o.date, 40),
        total: num(o.total),
        currency: str(o.currency, 8) || "VND",
        status: str(o.status, 40),
        customer_label_masked: maskLabel(o.customer_label_masked),
        items_count: num(o.items_count),
      };
      return row;
    }
    case "customers": {
      const ref = str(o.contact_ref, 64);
      if (!ref) return null;
      const row: CustomerItem = {
        contact_ref: ref,
        name: maskLabel(o.name),
        phone_masked: maskPhone(o.phone_masked),
        orders: num(o.orders),
        total_spent: num(o.total_spent),
        last_order_at: str(o.last_order_at, 40),
        crm_stage: str(o.crm_stage, 60),
        last_contact_at: str(o.last_contact_at, 40),
      };
      return row;
    }
    case "skills": {
      // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101 S101-L6 — tên sai dạng / thiếu mô tả ⇒ bỏ dòng; tools lọc theo dạng tên tool MCP
      const name = str(o.name, 64).trim().toLowerCase();
      const description = str(o.description, 300).trim();
      if (!SKILL_NAME_RE.test(name) || !description) return null;
      const tools = strList(o.tools, 12, 80, true).filter((t) => SKILL_TOOL_RE.test(t));
      const row: SkillItem = {
        name,
        description,
        tools,
        scope: o.scope === "site" ? "site" : "number",
        version: Math.max(1, Math.floor(num(o.version)) || 1),
        updated_at: str(o.updated_at, 32),
        ...(SKILL_HASH_RE.test(str(o.hash, 16)) ? { hash: str(o.hash, 16) } : {}),
        ...(SKILL_REF_RE.test(str(o.ref, 16)) ? { ref: str(o.ref, 16) } : {}), // [2026-10-22 05:28 PM Johnny Chu - Chu Hoàng Anh] S127-SK3
        // [2026-11-23 06:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K3 — targeting + the owner's always-text
        ...(o.apply === "always" || o.apply === "on_match" ? { apply: o.apply } : {}),
        ...(o.audience === "all" || o.audience === "owner" ? { audience: o.audience } : {}),
        ...(Array.isArray(o.channels) ? { channels: strList(o.channels, 4, 16, true).filter((c) => ["zalo", "zalo_oa", "facebook", "web"].includes(c)) } : {}),
        ...(Array.isArray(o.roles) ? { roles: strList(o.roles, 3, 16, true).filter((r) => ["owner", "staff", "customer"].includes(r)) } : {}),
        ...(Number.isFinite(Number(o.priority)) && o.priority !== null && o.priority !== "" ? { priority: Math.max(0, Math.min(9999, Math.floor(Number(o.priority)))) } : {}),
        ...(o.apply === "always" && typeof o.text === "string" && o.text.trim() ? { text: o.text.trim().slice(0, 8192) } : {}),
      };
      return row;
    }
    case "stock": {
      const id = Number(o.product_id);
      const status = o.status === "out" ? "out" : o.status === "low" ? "low" : null;
      if (!Number.isInteger(id) || id <= 0 || !status) return null;
      const row: StockItem = { product_id: id, name: str(o.name, 200), stock_qty: num(o.stock_qty), status };
      return row;
    }
    case "astro_self": {
      const summary = str(o.natal_summary, 6000);
      if (!summary) return null;
      const periods = (Array.isArray(o.periods) ? o.periods : [])
        .slice(0, 60)
        .filter((p): p is O => !!p && typeof p === "object")
        .map((p) => ({ from: str(p.from, 10), to: str(p.to, 10), highlights: str(p.highlights, 2000) }))
        .filter((p) => DAY_RE.test(p.from) && DAY_RE.test(p.to));
      const row: AstroSelfItem = { profile_ref: str(o.profile_ref, 64), natal_summary: summary, periods };
      return row;
    }
    case "automation": {
      // [2026-10-06 09:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-5 — chỉ khoá đã liệt kê; slug sai dạng / thiếu tên ⇒ bỏ cả dòng
      const slug = str(o.slug, 64).trim();
      const name = str(o.name, 120).trim();
      if (!SLUG_RE.test(slug) || !name) return null;
      // [2026-10-07 11:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-B1 — input 1.3: nhãn · kiểu · nguồn · câu hỏi (mỗi khoá tuỳ chọn, sai dạng ⇒ bỏ khoá đó, giữ input)
      const inputs = (Array.isArray(o.inputs) ? o.inputs : [])
        .filter((p): p is O => !!p && typeof p === "object")
        .map((p): AutomationScenarioInput => {
          const row: AutomationScenarioInput = { name: str(p.name, 40).trim(), required: p.required === true };
          const label = str(p.label, 60).trim();
          if (label) row.label = label;
          const type = str(p.type, 20).trim();
          if ((AUTOMATION_INPUT_TYPES as readonly string[]).includes(type)) row.type = type as AutomationInputType;
          const source = str(p.source, 60).trim();
          if (AUTOMATION_SOURCE_RE.test(source)) row.source = source;
          const ask = str(p.ask, 160).trim();
          if (ask) row.ask = ask;
          // [2026-10-09 04:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-C5 — crm_field (danh sách đóng) + consent
          const crm = str(p.crm_field, 20).trim();
          if ((SCENARIO_CRM_FIELDS as readonly string[]).includes(crm)) row.crm_field = crm as BizCityCrmField;
          if (p.consent === true) row.consent = true;
          // [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95 — lựa chọn của input `choice` (≤ 12 × ≤ 40 ký tự)
          if (row.type === "choice") {
            const opts = strList(p.options, 12, 40);
            if (opts.length) row.options = opts;
          }
          // [2026-10-09 05:15 PM Johnny Chu - Chu Hoàng Anh] số từ tối thiểu (site đếm và từ chối bài ngắn hơn) — cell biết trước để viết đủ
          const minWords = Math.floor(num(p.min_words));
          if (minWords > 0) row.min_words = Math.min(5000, minWords);
          // [2026-10-09 10:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-Q4 — hỏi ở tin xác nhận tổng + mặc định (lựa chọn ⇒ phải nằm trong options)
          if (p.ask_at === "confirm") row.ask_at = "confirm";
          const dflt = str(p.default, 40).trim();
          if (dflt && (!row.options || row.options.includes(dflt))) row.default = dflt;
          return row;
        })
        .filter((p) => p.name !== "")
        .slice(0, AUTOMATION_MAX_INPUTS);
      const effects = strList(o.effects, AUTOMATION_EFFECTS.length, 20).filter((e): e is AutomationEffect => (AUTOMATION_EFFECTS as readonly string[]).includes(e));
      const eta = Math.round(num(o.eta_seconds));
      const row: AutomationScenarioItem = {
        slug,
        name,
        one_line: str(o.one_line, AUTOMATION_ONE_LINE_CHARS).trim(),
        keywords: strList(o.keywords, AUTOMATION_MAX_KEYWORDS, AUTOMATION_MAX_KEYWORD_CHARS, true),
        inputs,
        roles: strList(o.roles, 8, 20, true),
        audience: o.audience === "guest" ? "guest" : "owner_agent",
        effects,
        reply: o.reply === "compose" ? "compose" : "verbatim",
        eta_seconds: Math.min(86400, Math.max(0, eta)),
      };
      // [2026-10-11 12:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.97 S97-L12 — giữ khi site gửi (để lọc kịch bản theo quyền, S97-B10); chỉ tên cap a-z0-9_
      const caps = strList(o.required_caps, 12, 40, true).filter((c) => /^[a-z0-9_]+$/.test(c));
      if (caps.length > 0) row.required_caps = caps;
      // 1.3: trạng thái + thiếu gì (chỉ khi site nói rõ), rev từng kịch bản, kênh đăng
      if (o.status === "not_configured") {
        row.status = "not_configured";
        row.missing = (Array.isArray(o.missing) ? o.missing : [])
          .filter((m): m is O => !!m && typeof m === "object")
          .map((m): AutomationScenarioMissing => ({
            key: str(m.key, 40).trim(),
            label: str(m.label, 160).trim(),
            who_fixes: m.who_fixes === "staff" || m.who_fixes === "site" ? m.who_fixes : "owner",
          }))
          .filter((m) => m.key !== "")
          .slice(0, AUTOMATION_MAX_MISSING);
      } else if (o.status === "usable") {
        row.status = "usable";
      }
      const rev = str(o.item_rev, 8).trim();
      if (ITEM_REV_RE.test(rev)) row.item_rev = rev;
      const target = o.target && typeof o.target === "object" ? (o.target as O) : null;
      if (target) {
        const kind = str(target.kind, 20).trim();
        const label = str(target.label, 80).trim();
        if ((AUTOMATION_TARGET_KINDS as readonly string[]).includes(kind) && label) row.target = { kind: kind as AutomationTargetKind, label };
      }
      // [2026-10-09 04:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-C5 — khối ask (1.5.0) chỉ khi site gửi
      if (o.ask && typeof o.ask === "object" && !Array.isArray(o.ask)) row.ask = bizcitySanitizeScenarioAsk(o.ask);
      return row;
    }
    // [2026-10-09 03:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-F2 — nhóm hàng: cắt chuỗi + trần facet (catalog-map.ts)
    case "catalog_map":
      return bizcityCleanCatalogMapGroup(o);
    case "catalog": {
      const id = Number(o.id ?? o.product_id);
      const name = str(o.name, 200).trim();
      const stock = STOCK_LABELS[str(o.stock ?? o.stock_status, 20).toLowerCase()];
      if (!Number.isInteger(id) || id <= 0 || !name || !stock) return null;
      const link = str(o.permalink, 500);
      const row: CatalogItem = {
        id,
        name,
        price: Math.max(0, num(o.price)),
        currency: str(o.currency, 8) || "VND",
        stock,
        short_description: str(o.short_description, 500),
        // Chỉ link http(s) - không để exporter lỡ đẩy javascript:/data: tới khách
        permalink: /^https?:\/\//i.test(link) ? link : "",
      };
      return row;
    }
  }
}

/** Keep only well-formed rows of `kind`, with the listed fields, clipped. Never throws. */
export function cleanPackItems(kind: PackKind, items: unknown[]): unknown[] {
  const out: unknown[] = [];
  for (const it of items) {
    if (!it || typeof it !== "object") continue;
    const row = cleanOne(kind, it as O);
    if (row) out.push(row);
    // [2026-10-06 09:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-5 — gói automation tối đa 60 kịch bản (site đã cắt + stats.truncated; đây là lưới phòng thủ)
    if (kind === "automation" && out.length >= AUTOMATION_PACK_MAX_ITEMS) break;
    if (kind === "skills" && out.length >= SKILLS_PACK_MAX_ITEMS) break; // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101 S101-L6 — ≤ 60 skill
    if (kind === "catalog_map" && out.length >= CATALOG_MAP_MAX_GROUPS) break;
    if (kind === "group_index" && out.length >= GROUP_INDEX_MAX_ROWS) break; // [2026-10-20 06:04 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 G0
    if (kind === "doc_index" && out.length >= DOC_INDEX_MAX_DOCS) break; // [2026-10-17 11:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A1-1 (S121-A2, I-1) // [2026-10-09 03:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-F2 — ≤ 200 nhóm
  }
  return out;
}
