/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 03:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G2 — chọn ≤ 3 món từ consult-result@1 (fixture consult/consult.pick.json, cùng ca với PHP)
import type { BizCityConsultResult } from "./consult-result.js";
import { bizcityConsultNorm } from "./consult-score.js"; // [2026-10-11 12:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G2b (R-BCB-9 ngoại lệ gọi đúng tên)

/**
 * Bước ④ Khớp của luật bác sĩ (R-BCB-9), MỘT hàm cho mọi miền (không nhánh theo miền):
 *   1. bỏ món có `match.excluded_by` (chống chỉ định) - ghi ref vào `excluded`;
 *   2. giữ `match.score ≥ minScore` (ngưỡng của Guru, mặc định 60, kẹp 40–90);
 *   3. sắp điểm giảm dần, cùng điểm ⇒ ref tăng dần (ổn định, khớp PHP);
 *   4. còn ≥ 2 món mà món đầu hơn món nhì ≥ 15 điểm ⇒ chỉ món đầu; không thì ≤ 3.
 * Không còn món nào ⇒ `belowThreshold` (bot hỏi một câu từ `askNext`, không gợi ý). Hàng chiến lược KHÔNG được ưu tiên ở đây:
 * tier đã nằm trong điểm của site (≤ 5/100) - cell không cộng thêm.
 */

export const CONSULT_DEFAULT_MIN_SCORE = 60;
export const CONSULT_MIN_SCORE_FLOOR = 40;
export const CONSULT_MIN_SCORE_CEIL = 90;
export const CONSULT_MAX_PICKS = 3;
export const CONSULT_CLEAR_LEAD = 15;

/** Hình tối thiểu một món cần để chọn (BizCityConsultItem thoả) */
export type BizCityPickable = { ref: string; title?: string; match: { score: number; excluded_by?: readonly string[] } };

export type BizCityConsultPick<T extends BizCityPickable = BizCityPickable> = {
  picks: T[];
  belowThreshold: boolean;
  askNext: string[];
  excluded: string[];
  /** [2026-10-11 12:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G2b (R-BCB-9 ngoại lệ gọi đúng tên): ref của các món được chọn VÌ khách gọi đúng tên (không áp ngưỡng); [] = chọn theo điểm như thường */
  named: string[];
};

/**
 * [2026-10-11 12:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G2b (R-BCB-9 ngoại lệ gọi đúng tên) — "gọi đúng tên": khách nhắc ≥ 2 từ (≥ 2 ký tự, tối đa 6) và TÊN món chứa đủ các từ đó (không dấu, không phân biệt hoa thường),
 * khớp ĐÚNG 1 món. Một từ ("sữa") hoặc khớp ≥ 2 món ("sữa bột" ⇒ cả nhóm) là TÊN NHÓM / chưa rõ món nào ⇒ [] (đi đường điểm + ngưỡng + câu hỏi phân biệt như cũ).
 * Món bị chống chỉ định không bao giờ được tính. Hàm THUẦN.
 */
export function bizcityNamedMatches<T extends { title?: string; match: { excluded_by?: readonly string[] } }>(items: readonly T[], query: string | undefined): T[] {
  const words = bizcityConsultNorm(query ?? "").split(" ").filter((w) => w.length >= 2).slice(0, 6);
  if (words.length < 2) return [];
  const hit = items
    .filter((x) => (x.match.excluded_by ?? []).length === 0)
    .filter((x) => {
      const t = bizcityConsultNorm(x.title ?? "");
      return t !== "" && words.every((w) => t.includes(w));
    });
  return hit.length === 1 ? hit : [];
}

/** Ngưỡng của Guru kẹp 40–90; không phải số ⇒ 60 */
export function bizcityClampMinScore(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  if (!Number.isFinite(n)) return CONSULT_DEFAULT_MIN_SCORE;
  return Math.min(CONSULT_MIN_SCORE_CEIL, Math.max(CONSULT_MIN_SCORE_FLOOR, Math.round(n)));
}

export function bizcityPickConsult<T extends BizCityPickable>(
  result: { items: readonly T[]; ask_next?: readonly string[] } | Pick<BizCityConsultResult, "items" | "ask_next">,
  opts: { minScore?: number; query?: string } = {},
): BizCityConsultPick<T> {
  const min = opts.minScore === undefined ? CONSULT_DEFAULT_MIN_SCORE : bizcityClampMinScore(opts.minScore);
  const items = (result.items ?? []) as readonly T[];
  const excluded: string[] = [];
  const kept: T[] = [];
  for (const it of items) {
    if ((it.match?.excluded_by ?? []).length > 0) {
      excluded.push(it.ref);
      continue;
    }
    if ((it.match?.score ?? 0) >= min) kept.push(it);
  }
  // [2026-10-11 12:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G2b (R-BCB-9 ngoại lệ gọi đúng tên) — khách gọi đúng tên ⇒ gợi ý chính món đó, KHÔNG áp ngưỡng và không kèm món khác (chống chỉ định vẫn loại, ở trên)
  const named = bizcityNamedMatches(items, opts.query);
  if (named.length > 0) {
    const picks = [...named].sort((a, b) => b.match.score - a.match.score || (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
    return { picks, belowThreshold: false, askNext: [], excluded, named: picks.map((x) => x.ref) };
  }
  kept.sort((a, b) => b.match.score - a.match.score || (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
  const picks = kept.length >= 2 && kept[0]!.match.score - kept[1]!.match.score >= CONSULT_CLEAR_LEAD ? [kept[0]!] : kept.slice(0, CONSULT_MAX_PICKS);
  return { picks, belowThreshold: picks.length === 0, askNext: [...(result.ask_next ?? [])].slice(0, 3), excluded, named: [] };
}

/**
 * [2026-10-09 03:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G5 (móc) — điểm ghi VẾT TƯ VẤN (R-BCB-10). Gọi ngay sau mỗi lần cell chọn
 * từ một `consult-result` trong lượt (gợi ý được hay không khớp). [2026-10-09 03:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G5 — đã cài:
 * ghi `consult_traces` (migration 025, store `conversation/consult-trace-store.ts`) qua sink do `consult-turn.ts` gắn. Chỉ tên khoá nhu cầu, không giá trị; `personRef` đã băm.
 * Không bao giờ ném, không chặn lượt.
 */
export type BizCityConsultTraceEvent = {
  tenantId: number;
  accountId: string;
  /** băm 16 hex của người (ContactOutTrace.person_ref) - không UID thô */
  personRef: string;
  domain: string;
  /** khoá nhu cầu đã có trong lời gọi (`need` keys), không giá trị */
  needKeys: string[];
  // [2026-10-09 03:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G5 — + basis/excluded (thẻ Trace + vết), + groupRef (nhóm của lượt: cat:<group_id> hoặc tên nhóm của món đầu)
  candidates: { ref: string; score: number; basis?: string; excluded?: boolean }[];
  suggested: string[];
  excluded: string[];
  belowThreshold: boolean;
  askNext: string[];
  groupRef?: string;
};

/** [2026-10-09 03:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G5 — nơi ghi vết: mặc định không làm gì (test thuần không chạm DB); `consult-turn.ts` cài store `consult_traces` khi nạp */
let consultTraceSink: (event: BizCityConsultTraceEvent) => void = () => {};

export function bizcitySetConsultTraceSink(sink: ((event: BizCityConsultTraceEvent) => void) | null): void {
  consultTraceSink = sink ?? (() => {});
}

export function bizcityOnConsultPicked(event: BizCityConsultTraceEvent): void {
  try {
    consultTraceSink(event);
  } catch {
    /* vết tư vấn không bao giờ làm hỏng lượt */
  }
}
