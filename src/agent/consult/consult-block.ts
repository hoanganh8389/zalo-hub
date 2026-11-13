/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 03:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G2 — khối "đã chọn" model đọc thay cho JSON thô của consult-result (≤ 3 KB)
import { wrapUntrustedContent } from "../tools/wrap-untrusted-content.js";
import type { BizCityConsultItem, BizCityConsultResult } from "./consult-result.js";
import type { BizCityConsultPick } from "./consult-pick.js";

/**
 * Kết quả tool tìm (hiện: `commerce.search_products`) đưa cho model là KHỐI ĐÃ CHỌN, không phải JSON thô:
 *   - món đề nghị (≤ 3) với dữ kiện site (tên, giá, tồn, điểm, lý do mã, việc tiếp) - dữ kiện là của site, chữ cell;
 *   - `advice` / `pitch` / `compliance` của chủ shop gom vào MỘT khối dữ liệu ngoài (`wrapUntrustedContent`);
 *   - số món bị loại vì chống chỉ định (không nêu tên), câu hỏi phân biệt `ask_next`;
 *   - dưới ngưỡng ⇒ dặn hỏi một câu, không gợi ý.
 * Trần 3 KB (byte UTF-8): vượt ⇒ bỏ `pitch`, rồi cắt khối dữ liệu.
 */

export const CONSULT_BLOCK_MAX_BYTES = 3072;

const bytes = (s: string): number => Buffer.byteLength(s, "utf8");

function money(n: number | null | undefined, currency: string | undefined): string {
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return "giá liên hệ";
  const c = (currency || "VND").toUpperCase();
  return c === "VND" ? `${n.toLocaleString("vi-VN")}đ` : `${n} ${c}`;
}

function stockVi(s: string | undefined): string {
  return s === "instock" ? "còn hàng" : s === "low" ? "sắp hết" : s === "out" ? "hết hàng" : "chưa rõ tồn";
}

function factLine(i: number, it: BizCityConsultItem, withLink = false): string {
  const f = it.facts ?? {};
  const why = it.match.reasons.length ? ` · lý do (mã site): ${it.match.reasons.join(", ")}` : "";
  const gaps = it.match.gaps.length ? ` · còn thiếu: ${it.match.gaps.join(", ")}` : "";
  const media = it.media?.image_url ? " · có ảnh" : "";
  // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-L30 — a channel that cannot send a card (Messenger today) gets the link in the fact line: the answer text is the card
  const link = withLink && it.link ? ` · link: ${it.link}` : "";
  return `${i + 1}. [${it.ref}] ${it.title} · ${money(f.price ?? null, f.currency)} · ${stockVi(f.stock)} · điểm ${it.match.score} (${it.match.basis})${why}${gaps}${media}${link} · việc tiếp: ${it.next_tool}`;
}

function adviceData(picks: readonly BizCityConsultItem[], withPitch: boolean): string {
  const rows = picks
    .map((it) => {
      const a = it.advice;
      const row: Record<string, unknown> = { ref: it.ref };
      if (it.facts?.short) row.short = it.facts.short;
      if (a?.audience?.length) row.audience = a.audience;
      if (a?.goals?.length) row.goals = a.goals;
      if (a?.avoid_for?.length) row.avoid_for = a.avoid_for;
      if (withPitch && a?.pitch) row.pitch = a.pitch;
      if (it.compliance) row.compliance = it.compliance;
      return Object.keys(row).length > 1 ? JSON.stringify(row) : "";
    })
    .filter(Boolean);
  return rows.join("\n");
}

/**
 * [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.95 D95-16 v1.1 (ca thật: "dưới 200k có không" ⇒ món 234k bị giấu im lặng) — không món nào đạt ngưỡng mà khách
 * có ngân sách: món GẦN NHẤT chỉ trượt vì giá (không chống chỉ định, điểm ≥ ngưỡng − 10 = phần điểm ngân sách, giá ≤ 150 % ngân sách). THUẦN.
 */
export function bizcityConsultNearBudget<T extends BizCityConsultItem>(items: readonly T[], minScore: number, budgetMax: number | undefined): T | null {
  if (!budgetMax || budgetMax <= 0) return null;
  const near = items
    .filter((x) => (x.match.excluded_by ?? []).length === 0)
    .filter((x) => typeof x.facts?.price === "number" && x.facts.price > budgetMax && x.facts.price * 100 <= budgetMax * 150)
    .filter((x) => x.match.score >= minScore - 10)
    .sort((a, b) => b.match.score - a.match.score || (a.facts!.price as number) - (b.facts!.price as number));
  return near[0] ?? null;
}

/**
 * [2026-10-11 Johnny Chu - Chu Hoàng Anh] D95-16 v1.1b (ca thật 13:45 "bé cần phát triển chiều cao, dưới 300k" ⇒ món canxi + D3 điểm 54 bị nói "chưa có") —
 * không món nào đạt ngưỡng và không có món gần ngân sách: món GẦN ĐẠT (không chống chỉ định, điểm ≥ ngưỡng − 20 và ≥ 40, trong ngân sách nếu có).
 * Bot giới thiệu thận trọng như một lựa chọn để khách cân nhắc, không gọi là "phù hợp". THUẦN.
 */
export function bizcityConsultNearFit<T extends BizCityConsultItem>(items: readonly T[], minScore: number, budgetMax: number | undefined): T | null {
  const floor = Math.max(40, minScore - 20);
  const near = items
    .filter((x) => (x.match.excluded_by ?? []).length === 0 && x.match.score >= floor && x.match.score < minScore)
    .filter((x) => !budgetMax || typeof x.facts?.price !== "number" || x.facts.price <= budgetMax)
    .sort((a, b) => b.match.score - a.match.score);
  return near[0] ?? null;
}

export function bizcityConsultBlock(result: Pick<BizCityConsultResult, "domain" | "as_of" | "items" | "truncated">, pick: BizCityConsultPick<BizCityConsultItem>, minScore: number, opts: { budgetMax?: number; near?: BizCityConsultItem | null; nearFit?: BizCityConsultItem | null; /** false = this channel has no product-card tool: the text carries name · price · stock · link */ cards?: boolean; /** [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-2: name of the card tool of this channel (default send_product_card) */ cardTool?: string } = {}): string {
  const cards = opts.cards !== false;
  const head = `Kết quả tư vấn (consult-result@1 · miền ${result.domain}${result.as_of ? ` · as_of ${result.as_of}` : ""}) — cell đã lọc theo ngưỡng ${minScore}/100:`;
  const lines: string[] = [head];
  if (pick.picks.length > 0) {
    if (pick.named.length > 0) {
      // [2026-10-11 12:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G2b (R-BCB-9 ngoại lệ gọi đúng tên)
      lines.push("Khách vừa gọi ĐÚNG TÊN món — bỏ bước hỏi, không áp ngưỡng điểm: nói thẳng shop có món này (tên, giá, tình trạng đúng như dữ kiện), " + (cards ? "gửi thẻ ngay (send_product_card)" : "ghi ngay trong câu trả lời: tên · giá · tình trạng · link (kênh này không gửi được thẻ)") + ", rồi đặt việc tiếp theo. KHÔNG hỏi thêm nhu cầu trước, KHÔNG kèm món khác.");
    }
    lines.push(`Món nên gợi ý (${pick.picks.length}, đúng thứ tự; KHÔNG gợi ý món ngoài danh sách này):`);
    pick.picks.forEach((it, i) => lines.push(factLine(i, it, !cards)));
    lines.push(cards ? `Thẻ sản phẩm (${opts.cardTool ?? "send_product_card"}) chỉ nhận đúng các ref trên: ${pick.picks.map((p) => p.ref).join(", ")}.` : "Kênh này KHÔNG có công cụ gửi thẻ: mỗi món gợi ý ghi MỘT dòng «tên · giá · tình trạng · link» đúng như dữ kiện trên (không bịa link, không gửi ảnh).");
    if (opts.budgetMax && opts.budgetMax > 0 && pick.picks.some((p) => typeof p.facts?.price === "number" && p.facts.price > opts.budgetMax!)) {
      lines.push(`Ngân sách khách nói: ${opts.budgetMax.toLocaleString("vi-VN")}đ. Món nào giá vượt thì nói rõ vượt bao nhiêu, không gọi là "trong tầm giá".`);
    }
  } else {
    const top = result.items.filter((x) => (x.match.excluded_by ?? []).length === 0).reduce((m, x) => Math.max(m, x.match.score), 0);
    if (opts.near && opts.budgetMax) {
      const over = (opts.near.facts!.price as number) - opts.budgetMax;
      lines.push(`Không món nào đạt ngưỡng TRONG ngân sách ${opts.budgetMax.toLocaleString("vi-VN")}đ. Món gần nhất (chỉ trượt vì giá, vượt ${over.toLocaleString("vi-VN")}đ):`);
      lines.push(factLine(0, opts.near, !cards));
      lines.push(`Nói thật: trong ${opts.budgetMax.toLocaleString("vi-VN")}đ shop chưa có món phù hợp; có món này giá cao hơn ${over.toLocaleString("vi-VN")}đ — hỏi khách có muốn xem không (${cards ? `được gửi thẻ ${opts.near.ref}` : `được ghi tên · giá · link của ${opts.near.ref}`} nếu khách đồng ý hoặc hỏi mức giá cao hơn). KHÔNG gọi là "phù hợp ngân sách".`);
    } else if (opts.nearFit) {
      lines.push(`Chưa món nào khớp ĐỦ ngưỡng ${minScore}. Món GẦN ĐẠT (điểm ${opts.nearFit.match.score}, không chống chỉ định với điều khách nói${opts.budgetMax ? ", trong ngân sách" : ""}):`);
      lines.push(factLine(0, opts.nearFit, !cards));
      lines.push(`Giới thiệu THẬN TRỌNG như một lựa chọn để khách cân nhắc: nói đúng điểm khớp có trong dữ kiện (độ tuổi, giá, công dụng ghi trên món), nói rõ điều chưa chắc, không khẳng định hiệu quả cho nhu cầu khách; hỏi khách có muốn xem không (${cards ? `được gửi thẻ ${opts.nearFit.ref}` : `được ghi tên · giá · link của ${opts.nearFit.ref}`} nếu khách đồng ý). Có lưu ý của món (compliance) thì nói kèm.`);
    } else {
      lines.push(`Chưa món nào đạt ngưỡng${result.items.length ? ` (cao nhất ${top})` : " (không có món nào trong phạm vi)"}: KHÔNG gợi ý món, KHÔNG gửi thẻ. Hỏi MỘT câu gộp (≤ 3 ý) từ câu hỏi phân biệt dưới; đã hỏi đủ vòng mà vẫn không khớp thì nói thật là shop chưa có món phù hợp và đề nghị nhân viên tư vấn thêm.`);
    }
  }
  if (pick.excluded.length > 0) lines.push(`Đã loại ${pick.excluded.length} món vì chống chỉ định với điều khách nói — không gợi ý, không nhắc tên các món đó.`);
  if (pick.askNext.length > 0) lines.push(`Câu hỏi phân biệt (site xếp, câu đầu loại được nhiều món nhất): ${pick.askNext.map((q) => `«${q}»`).join(" · ")}`);
  if (result.truncated) lines.push("(Site đã cắt bớt kết quả.)");
  const tail = "Nói lý do bằng CHÍNH chữ khách đã dùng, không chép lời quảng cáo; đặt việc tiếp theo ngay trong câu gợi ý (vd «Mình lên đơn hộp này nhé?»).";

  const build = (withPitch: boolean, cap?: number): string => {
    let data = adviceData(pick.picks, withPitch);
    if (cap !== undefined && bytes(data) > cap) {
      while (data.length > 0 && bytes(data) > cap) data = data.slice(0, Math.max(0, data.length - 40));
      data = data ? `${data}…` : "";
    }
    const wrapped = data ? wrapUntrustedContent(data, "Ghi chú tư vấn của chủ shop (advice)") : "";
    return [...lines, ...(wrapped ? [wrapped] : []), tail].join("\n");
  };
  let out = build(true);
  if (bytes(out) <= CONSULT_BLOCK_MAX_BYTES) return out;
  out = build(false);
  if (bytes(out) <= CONSULT_BLOCK_MAX_BYTES) return out;
  const room = CONSULT_BLOCK_MAX_BYTES - bytes(build(false, 0)) - 600;
  out = build(false, Math.max(0, room));
  if (bytes(out) <= CONSULT_BLOCK_MAX_BYTES) return out;
  // lưới cuối: bỏ hẳn khối dữ liệu
  const plain = [...lines, tail].join("\n");
  return bytes(plain) <= CONSULT_BLOCK_MAX_BYTES ? plain : Buffer.from(plain, "utf8").subarray(0, CONSULT_BLOCK_MAX_BYTES - 3).toString("utf8").replace(/�+$/, "") + "…";
}
