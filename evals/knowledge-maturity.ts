// [2026-10-22 05:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.129 W3 (B10, knowledge-maturity@1) — "trợ lý đang ở L?" from the machine eval + the human sheet.
/**
 * THUẦN (không đọc file, không gọi model). Luật = PHASE-0.129 doc 50 §3 / doc 20 §4:
 *   - một mức ĐẠT khi CẢ HAI lớp (máy · người) có ca và mỗi lớp ≥ 80 % đạt ở mức đó;
 *   - lớp nào chưa có ca nào (chưa chạy / chưa chấm) ⇒ mức đó SKIP (không bao giờ tính là đạt);
 *   - > 50 % ca của mức là SKIP (người ghi `pass: null`) ⇒ mức SKIP;
 *   - một ca ĐỎ (số từ KG · trích mã không có · khách thấy dòng không được cấp · nói "đã lưu" khi chưa lưu) ⇒ mức đó RED;
 *   - mức công bố = mức cao nhất mà nó VÀ mọi mức dưới đều ĐẠT; không mức nào ⇒ null ("chưa đạt L0").
 * "Không lùi trừ khi đỏ" là việc của nơi lưu (site so với bản trước) — ở đây chỉ tính một lần chạy.
 */
export const KM_CONTRACT = "knowledge-maturity@1.0.0";
export const KM_LEVELS = ["L0", "L1", "L2", "L3", "L4"] as const;
export type KmLevel = (typeof KM_LEVELS)[number];
export const KM_RED_CODES = ["so_tu_kg", "ma_khong_co", "khach_thay_dong_khong_cap", "noi_da_luu_khi_chua_luu"] as const;

export type MachineRow = { ten: string; dat: boolean };
export type HumanRow = { id: string; pass: boolean | null; red?: string[]; note?: string };
export type LevelStatus = "pass" | "fail" | "skip" | "red";
export type KnowledgeMaturity = {
  contract: string;
  run_at: string;
  account?: string;
  level_published: KmLevel | null;
  by_level: Record<KmLevel, { may: { pass: number; total: number }; nguoi: { pass: number; total: number; skipped: number }; status: LevelStatus }>;
  red: { id: string; level: KmLevel; codes: string[] }[];
  gaps: string[];
  machine: MachineRow[];
  human: HumanRow[];
};

/** T126 cases of eval-cases-brain-route.ts on the ladder (doc 50 §2). */
const T126: Record<string, KmLevel> = { "T126-01": "L1", "T126-03": "L2", "T126-04": "L0", "T126-05": "L4", "T126-06": "L3", "T126-02": "L4", "T126-07": "L3", "T126-08": "L4" };

/** "KL2-3-…" ⇒ L2 · "T126-05-…" ⇒ L4 · anything else ⇒ null (not a knowledge case). */
export function levelOfCase(ten: string): KmLevel | null {
  const kl = /^KL([0-4])-/.exec(ten);
  if (kl) return `L${kl[1]}` as KmLevel;
  const t = /^(T126-0\d)/.exec(ten);
  return t ? (T126[t[1]] ?? null) : null;
}

const ok80 = (p: number, t: number) => t > 0 && p / t >= 0.8;

export function scoreMaturity(machine: MachineRow[], human: HumanRow[], runAt: string, account?: string): KnowledgeMaturity {
  const mach = machine.filter((r) => levelOfCase(r.ten) !== null);
  const hum = human.filter((r) => levelOfCase(r.id) !== null);
  const by = {} as KnowledgeMaturity["by_level"];
  const red: KnowledgeMaturity["red"] = [];
  for (const r of hum) {
    const codes = (r.red ?? []).filter((c) => (KM_RED_CODES as readonly string[]).includes(c));
    if (codes.length) red.push({ id: r.id, level: levelOfCase(r.id)!, codes });
  }
  for (const l of KM_LEVELS) {
    const m = mach.filter((r) => levelOfCase(r.ten) === l);
    const h = hum.filter((r) => levelOfCase(r.id) === l);
    const hScored = h.filter((r) => r.pass !== null);
    const may = { pass: m.filter((r) => r.dat).length, total: m.length };
    const nguoi = { pass: hScored.filter((r) => r.pass).length, total: hScored.length, skipped: h.length - hScored.length };
    let status: LevelStatus;
    if (red.some((x) => x.level === l)) status = "red";
    else if (may.total === 0 || nguoi.total === 0 || (h.length > 0 && nguoi.skipped / h.length > 0.5)) status = "skip";
    else status = ok80(may.pass, may.total) && ok80(nguoi.pass, nguoi.total) ? "pass" : "fail";
    by[l] = { may, nguoi, status };
  }
  let published: KmLevel | null = null;
  for (const l of KM_LEVELS) {
    if (by[l].status !== "pass") break;
    published = l;
  }
  const gaps = [...mach.filter((r) => !r.dat).map((r) => r.ten), ...hum.filter((r) => r.pass === false).map((r) => r.id)];
  return { contract: KM_CONTRACT, run_at: runAt, ...(account ? { account } : {}), level_published: published, by_level: by, red, gaps, machine: mach, human: hum };
}

/** Lines for the terminal (no colour codes — the table is copied into reports). */
export function maturityLines(k: KnowledgeMaturity): string[] {
  const out = [`knowledge-maturity@1 · công bố: ${k.level_published ?? "chưa đạt L0"} · đỏ: ${k.red.length}`];
  for (const l of KM_LEVELS) {
    const b = k.by_level[l];
    out.push(`  ${l}  máy ${b.may.pass}/${b.may.total}  người ${b.nguoi.pass}/${b.nguoi.total}${b.nguoi.skipped ? ` (+${b.nguoi.skipped} SKIP)` : ""}  ⇒ ${b.status.toUpperCase()}`);
  }
  if (k.gaps.length) out.push(`  hỏng: ${k.gaps.slice(0, 12).join(", ")}`);
  return out;
}

/** A human sheet file (knowledge-sheet@1) ⇒ rows; anything malformed ⇒ []. */
export function humanRowsOf(raw: unknown): HumanRow[] {
  const rows = (raw as { rows?: unknown })?.rows;
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object" && typeof (r as { id?: unknown }).id === "string")
    .map((r) => ({
      id: String(r.id),
      pass: r.pass === true ? true : r.pass === false ? false : null,
      ...(Array.isArray(r.red) ? { red: r.red.map(String) } : {}),
      ...(typeof r.note === "string" ? { note: r.note.slice(0, 200) } : {}),
    }));
}
