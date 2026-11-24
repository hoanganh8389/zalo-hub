/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 03:24 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-C6 — nhãn NHIET / CAM_XUC / Y_DINH đi cùng lượt tóm tắt L3 (doc 30 T-4/T-7), không gọi model lần hai
import type { HubMcpResult } from "../brain-core/mcp/hub-mcp-client.js";
import type { SiteToolScope } from "../brain-core/mcp/site-tools.js";
import { bizcityNormalizeTerm } from "../agent/tools/scenario-match.js";

/**
 * Chat 1-1 của KHÁCH: prompt tóm tắt L3 thêm 3 dòng cấu trúc ở cuối; `bizcityParseSignals` (thuần) tách chúng khỏi tóm tắt.
 * Nhãn đổi so với lần ghi trước (cache bộ nhớ theo người, 24 h) hoặc đã ≥ 24 h ⇒ `automation.run_scenario crm_signal` qua đường
 * HỆ THỐNG (principal owner agent của số, không qua model) với `contact` của khách. Restart mất cache ⇒ chỉ ghi thêm một lần.
 * Nhãn KHÔNG BAO GIỜ vào tin cho khách (persona S95-C8); nhóm không ghi; trần 20/ngày/khách do site giữ.
 */

export type BizCityNhiet = "nong" | "am" | "lanh";
export type BizCityCamXuc = "tich_cuc" | "trung_tinh" | "tieu_cuc" | "gian";
export type BizCitySignals = { nhiet?: { value: BizCityNhiet; score?: number }; cam_xuc?: { value: BizCityCamXuc }; y_dinh?: { value: string[] } };
export type BizCitySignalKind = keyof BizCitySignals;

export const SIGNAL_CACHE_TTL_MS = 24 * 60 * 60_000;
export const CRM_SIGNAL_SCENARIO = "crm_signal";

/** Ba dòng thêm vào prompt tóm tắt chat 1-1 của khách (cùng MỘT lần gọi model) */
export const SIGNAL_PROMPT_LINES = [
  "",
  "SAU phần tóm tắt, thêm ĐÚNG 3 dòng cuối theo mẫu (không giải thích, không thêm gì khác; đây là nhãn nội bộ, không bao giờ nói với khách):",
  "NHIET: nong|am|lanh (0-100)   — mức sẵn sàng mua; số trong ngoặc là điểm",
  "CAM_XUC: tich_cuc|trung_tinh|tieu_cuc|gian",
  "Y_DINH: tối đa 3 từ khoá ngắn, cách nhau bằng dấu phẩy (vd mua sữa, hỏi giá) — không có thì ghi -",
];

const NHIET: Record<string, BizCityNhiet> = { nong: "nong", am: "am", lanh: "lanh" };
const CAM_XUC: Record<string, BizCityCamXuc> = { tich_cuc: "tich_cuc", trung_tinh: "trung_tinh", tieu_cuc: "tieu_cuc", gian: "gian" };
const LINE_RE = /^\s*[-*•]?\s*(NHIET|NHIỆT|CAM_XUC|CẢM_XÚC|CAM XUC|Y_DINH|Ý_ĐỊNH|Y DINH)\s*:\s*(.*)$/i;

const key = (s: string): string => bizcityNormalizeTerm(s).replace(/[\s-]+/g, "_");

/** Tách 3 dòng nhãn khỏi văn bản tóm tắt. Dòng hỏng ⇒ bỏ nhãn đó (vẫn bỏ dòng khỏi tóm tắt). Không có ⇒ signals rỗng. THUẦN. */
export function bizcityParseSignals(text: string): { summary: string; signals: BizCitySignals } {
  const signals: BizCitySignals = {};
  const keep: string[] = [];
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const m = LINE_RE.exec(line);
    if (!m) {
      keep.push(line);
      continue;
    }
    const kind = key(m[1]!);
    const rest = m[2]!.trim();
    if (kind === "nhiet") {
      const mm = /^([^\s(]+)\s*(?:\(\s*(\d{1,3})\s*\))?/.exec(rest);
      const v = mm ? NHIET[key(mm[1]!)] : undefined;
      if (v) {
        const sc = mm?.[2] !== undefined ? Number(mm[2]) : NaN;
        signals.nhiet = Number.isInteger(sc) && sc >= 0 && sc <= 100 ? { value: v, score: sc } : { value: v };
      }
    } else if (kind === "cam_xuc") {
      const v = CAM_XUC[key(rest.split(/[\s(,;|]/)[0] ?? "")];
      if (v) signals.cam_xuc = { value: v };
    } else {
      const words = rest
        .split(/[,;|]/)
        .map((w) => w.replace(/[.\s]+$/g, "").trim().toLowerCase().slice(0, 30))
        .filter((w) => w !== "" && w !== "-" && key(w) !== "khong" && key(w) !== "khong_co");
      const uniq = [...new Set(words)].slice(0, 3);
      if (uniq.length) signals.y_dinh = { value: uniq };
    }
  }
  return { summary: keep.join("\n").trim(), signals };
}

/** Giá trị so sánh của một nhãn (điểm nhiệt KHÔNG tính là "đổi" - chỉ đổi mức) */
function valueOf(s: BizCitySignals, k: BizCitySignalKind): string {
  if (k === "y_dinh") return (s.y_dinh?.value ?? []).map(key).sort().join(",");
  return (s[k] as { value?: string } | undefined)?.value ?? "";
}

const cache = new Map<string, { value: string; at: number }>();

export function resetSignalCacheForTest(): void {
  cache.clear();
}

/**
 * Nhãn cần GHI bây giờ: đổi so với cache của người đó, hoặc lần ghi trước ≥ 24 h. Ghi xong gọi `bizcityMarkSignalRecorded`.
 * Không đổi trong 24 h ⇒ [] (không gọi site).
 */
export function bizcitySignalsToRecord(personKey: string, s: BizCitySignals, now = Date.now()): BizCitySignalKind[] {
  if (!personKey) return [];
  const out: BizCitySignalKind[] = [];
  for (const k of ["nhiet", "cam_xuc", "y_dinh"] as const) {
    const v = valueOf(s, k);
    if (!v) continue;
    const hit = cache.get(`${personKey}|${k}`);
    if (!hit || hit.value !== v || now - hit.at >= SIGNAL_CACHE_TTL_MS) out.push(k);
  }
  return out;
}

export function bizcityMarkSignalRecorded(personKey: string, s: BizCitySignals, k: BizCitySignalKind, now = Date.now()): void {
  cache.set(`${personKey}|${k}`, { value: valueOf(s, k), at: now });
  if (cache.size > 50_000) {
    for (const [ck, v] of cache) if (now - v.at >= SIGNAL_CACHE_TTL_MS) cache.delete(ck);
  }
}

/** args của `automation.run_scenario crm_signal` cho một nhãn (contact ở mức trên cùng) */
export function bizcityCrmSignalArgs(s: BizCitySignals, k: BizCitySignalKind, contact: Record<string, unknown>): Record<string, unknown> {
  const input: Record<string, unknown> = { kind: k, value: k === "y_dinh" ? (s.y_dinh?.value ?? []).join(", ") : valueOf(s, k) };
  if (k === "nhiet" && s.nhiet?.score !== undefined) input.score = s.nhiet.score;
  return { scenario: CRM_SIGNAL_SCENARIO, prompt: `crm_signal ${k}`, input, contact };
}

export type BizCitySignalSink = {
  personKey: string;
  scope: SiteToolScope;
  contact: Record<string, unknown>;
  call: (scope: SiteToolScope, name: string, args: Record<string, unknown>) => Promise<HubMcpResult>;
};

/** Ghi các nhãn đã đổi (mỗi nhãn một lời gọi). Lỗi một nhãn không chặn nhãn khác; chỉ nhãn site nhận mới vào cache. Không ném. */
export async function bizcityRecordSignals(s: BizCitySignals, sink: BizCitySignalSink, now = Date.now()): Promise<BizCitySignalKind[]> {
  const done: BizCitySignalKind[] = [];
  for (const k of bizcitySignalsToRecord(sink.personKey, s, now)) {
    const r = await sink.call(sink.scope, "automation.run_scenario", bizcityCrmSignalArgs(s, k, sink.contact)).catch(() => null);
    const ok = !!r && r.ok && r.result.isError !== true;
    if (ok) {
      bizcityMarkSignalRecorded(sink.personKey, s, k, now);
      done.push(k);
    }
  }
  return done;
}
