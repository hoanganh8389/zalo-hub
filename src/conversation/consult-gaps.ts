/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G6 — báo cáo khoảng trống (doc 70 §4.2) + chỉ số trang Tư vấn (doc 70 §0) từ `consult_traces`.
// Gom 7 ngày: không khớp theo (nhóm, khoá nhu cầu) · câu khách phải tự nói lặp ≥ 3 · món bị từ chối ≥ 40 % (gợi ý ≥ 3 lần). Mỗi mục ≤ 5 dòng.
// Chạy trong nhịp rollup mỗi giờ (hub-sink → consult-proposals) và theo yêu cầu ở /api/consult/*. Không UID / person_ref ra ngoài.
import { bizcityListConsultTraces, type BizCityConsultTraceRow } from "./consult-trace-store.js";

export const CONSULT_GAP_DAYS = 7;
export const CONSULT_GAP_ROWS = 5;
export const CONSULT_REPEAT_MIN = 3;
export const CONSULT_DECLINE_RATE = 0.4;

export type BizCityNoMatchGap = { group_ref: string; need_keys: string[]; count: number };
export type BizCityMissingAskGap = { group_ref: string; ask: string; count: number };
export type BizCityDeclinedGap = { ref: string; suggested: number; chosen: number; declined_rate: number };
export type BizCityConsultGaps = { no_match: BizCityNoMatchGap[]; missing_ask: BizCityMissingAskGap[]; declined: BizCityDeclinedGap[] };

const top = <T extends { count: number }>(xs: T[], n: number) => xs.sort((a, b) => b.count - a.count || JSON.stringify(a).localeCompare(JSON.stringify(b))).slice(0, n);

/** THUẦN: vết ⇒ ba mục khoảng trống. `limit` = số dòng mỗi mục (mặc định 5; proposals xin nhiều hơn rồi tự lọc) */
export function bizcityConsultGapsOf(rows: readonly BizCityConsultTraceRow[], limit = CONSULT_GAP_ROWS): BizCityConsultGaps {
  const nm = new Map<string, BizCityNoMatchGap>();
  const ma = new Map<string, BizCityMissingAskGap>();
  const dec = new Map<string, { suggested: number; chosen: number }>();
  for (const r of rows) {
    if (r.outcome === "no_match") {
      const keys = [...r.need_keys].sort();
      const k = `${r.group_ref}|${keys.join(",")}`;
      const g = nm.get(k) ?? { group_ref: r.group_ref, need_keys: keys, count: 0 };
      g.count++;
      nm.set(k, g);
    }
    for (const ask of r.missing_ask) {
      const k = `${r.group_ref}|${ask}`;
      const g = ma.get(k) ?? { group_ref: r.group_ref, ask, count: 0 };
      g.count++;
      ma.set(k, g);
    }
    // phiên còn mở (chưa kết cục) chưa tính là từ chối
    if (!r.outcome) continue;
    for (const ref of r.suggested) {
      const d = dec.get(ref) ?? { suggested: 0, chosen: 0 };
      d.suggested++;
      if (r.chosen.includes(ref)) d.chosen++;
      dec.set(ref, d);
    }
  }
  const declined = [...dec.entries()]
    .map(([ref, d]) => ({ ref, suggested: d.suggested, chosen: d.chosen, declined_rate: Math.round((1 - d.chosen / d.suggested) * 1000) / 1000 }))
    .filter((d) => d.suggested >= CONSULT_REPEAT_MIN && d.declined_rate >= CONSULT_DECLINE_RATE)
    .sort((a, b) => b.suggested - a.suggested || b.declined_rate - a.declined_rate || a.ref.localeCompare(b.ref))
    .slice(0, limit);
  return {
    no_match: top([...nm.values()], limit),
    missing_ask: top([...ma.values()].filter((g) => g.count >= CONSULT_REPEAT_MIN), limit),
    declined,
  };
}

export type BizCityConsultKpi = { questions_before_first_suggestion: number; chosen_rate: number; no_match_rate: number; sessions: number; suggested_sessions: number };

/**
 * THUẦN: bốn chỉ số doc 70 §0 (trừ đề xuất/tuần - route đếm từ consult_proposals). Tỷ lệ là phân số 0..1 (3 số lẻ).
 * - câu hỏi trước gợi ý đầu = trung bình `questions_asked` (số tin hỏi khi chưa có gợi ý) trên phiên đã có gợi ý (đích ≤ 2);
 * - được chọn = phiên có `chosen` hoặc `ordered` / phiên có gợi ý (đích ≥ 50 %);
 * - không khớp = phiên `no_match` / mọi phiên (đích ≤ 5 %).
 */
export function bizcityConsultKpiOf(rows: readonly BizCityConsultTraceRow[]): BizCityConsultKpi {
  const sug = rows.filter((r) => r.suggested.length > 0);
  const chosen = sug.filter((r) => r.chosen.length > 0 || r.outcome === "ordered").length;
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  return {
    questions_before_first_suggestion: sug.length ? Math.round((sug.reduce((s, r) => s + r.questions_asked, 0) / sug.length) * 10) / 10 : 0,
    chosen_rate: sug.length ? r3(chosen / sug.length) : 0,
    no_match_rate: rows.length ? r3(rows.filter((r) => r.outcome === "no_match").length / rows.length) : 0,
    sessions: rows.length,
    suggested_sessions: sug.length,
  };
}

/** Vết của cửa sổ `days` ngày (tenant, tuỳ chọn một số) */
export async function bizcityConsultWindow(tenantId: number, days = CONSULT_GAP_DAYS, accountId?: string, now = Date.now()): Promise<BizCityConsultTraceRow[]> {
  return bizcityListConsultTraces(tenantId, new Date(now - days * 24 * 60 * 60_000).toISOString(), accountId);
}

/** Báo cáo khoảng trống của tenant (7 ngày) - nhịp rollup và route dùng chung */
export async function bizcityConsultGaps(tenantId: number, o: { days?: number; accountId?: string; limit?: number; now?: number } = {}): Promise<BizCityConsultGaps> {
  return bizcityConsultGapsOf(await bizcityConsultWindow(tenantId, o.days ?? CONSULT_GAP_DAYS, o.accountId, o.now), o.limit ?? CONSULT_GAP_ROWS);
}

// [2026-10-09 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G6 — một khối ngắn cho báo cáo khách buổi sáng (lượt job_due), không tốn thêm tin chủ động
/** Chỉ dẫn của báo cáo khách hằng ngày (mẫu tpl_cell_daily_customer_report_v1) - nhận theo câu đầu, bỏ dấu */
export function bizcityIsCustomerReportInstruction(instruction: string): boolean {
  const t = instruction.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase();
  return /tong hop khach hang/.test(t);
}

/** Khối "khoảng trống tư vấn" (THUẦN): ≤ 3 dòng, chỉ nhãn nhóm + tên khoá nhu cầu + số lần, không bao giờ người/UID; rỗng ⇒ "" */
export function bizcityConsultGapsBrief(gaps: BizCityConsultGaps, label: (groupRef: string) => string = (g) => g): string {
  const lines: string[] = [];
  const nm = gaps.no_match[0];
  if (nm) lines.push(`- ${nm.count} lượt khách tìm ở nhóm «${label(nm.group_ref)}» (${nm.need_keys.join(", ") || "nhu cầu chung"}) mà chưa có món phù hợp`);
  const ma = gaps.missing_ask[0];
  if (ma) lines.push(`- ${ma.count} lượt khách phải tự nói «${ma.ask}» ở nhóm «${label(ma.group_ref)}» — nên thêm vào câu hỏi của nhóm`);
  const dc = gaps.declined[0];
  if (dc) lines.push(`- ${dc.ref} được gợi ý ${dc.suggested} lần, khách chọn ${dc.chosen} — nên xem lại thông tin tư vấn của món`);
  if (!lines.length) return "";
  return ["Khoảng trống tư vấn 7 ngày (thêm một dòng ngắn vào cuối báo cáo, giữ nguyên số; đề xuất chi tiết đã nằm ở mục Đề xuất của trang quản trị):", ...lines].join("\n");
}
