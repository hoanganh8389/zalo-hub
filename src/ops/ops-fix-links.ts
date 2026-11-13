/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-22 11:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U5 — new file. ops/job: from a stop code to the sentence an admin reads and the ONE page that fixes
// it (mockup PHASE-0.128-multi-subagent-mockup.html §B). Links are dashboard routes; the setting itself is written only by its owner page. PURE.

export type FixLink = { label: string; href: string };
export type StopExplain = { code: string; title: string; why: string; links: FixLink[]; retry: boolean };

const QUEST_TUNING = "/tuning/quest";
const LLM_CONFIG = "/ops?view=config";

/** one explanation per stop code (unknown code ⇒ a plain line, still retryable) */
export function explainStop(code: string, o: { tenantId: number; spent?: number; budget?: number } = { tenantId: 0 }): StopExplain {
  const n = (x: number | undefined) => (typeof x === "number" ? x.toLocaleString("vi-VN") : "—");
  const registry = { label: "Xem Registry của tenant", href: `/ops?view=registry&tenant=${o.tenantId}` };
  switch (code) {
    case "budget_exceeded":
      return { code, title: "Hết ngân sách token của việc", why: `Đã dùng ${n(o.spent)} / ${n(o.budget)} token trước khi bước này chạy.`, links: [{ label: "Ngân sách token của một việc", href: `${QUEST_TUNING}#QUEST_TOKEN_BUDGET` }, { label: "Model theo vai (Augmented LLM)", href: LLM_CONFIG }], retry: true };
    case "deadline":
      return { code, title: "Quá hạn giờ của việc", why: "Bước chưa kịp chạy trước hạn giờ của việc.", links: [{ label: "Hạn giờ của một việc", href: `${QUEST_TUNING}#QUEST_DEADLINE_S` }], retry: true };
    case "context_insufficient":
      return { code, title: "Bước thiếu kết quả của bước trước", why: "Ngữ cảnh đưa vào bước thấp hơn mức tối thiểu, nên bước không chạy mù.", links: [], retry: true };
    case "tenant_circuit_open":
    case "step_error":
      return { code, title: "Lượt model của bước lỗi", why: "Nhà cung cấp model lỗi hoặc cầu dao của tenant đang mở.", links: [{ label: "Model theo vai (Augmented LLM)", href: LLM_CONFIG }], retry: true };
    case "rate_limited":
      return { code, title: "Nhà cung cấp báo quá tải", why: "Quá nhiều lượt cùng lúc.", links: [{ label: "Bước chạy song song", href: `${QUEST_TUNING}#QUEST_PARALLEL` }], retry: true };
    case "evidence_rejected":
    case "review_unsure":
      return { code, title: "Cổng kiểm chưa đạt", why: "Kết quả không qua cổng kiểm sau các vòng sửa.", links: [registry], retry: true };
    case "steps_unmet":
      return { code, title: "Không ghép được kết quả cuối", why: "Còn bước chưa đạt nên bước ghép không chạy.", links: [], retry: true };
    case "owner_timeout":
      return { code, title: "Chủ chưa trả lời câu hỏi", why: "Hết giờ chờ chủ và đề xuất không an toàn để tự áp.", links: [{ label: "Giờ chờ chủ", href: LLM_CONFIG }], retry: true };
    case "money_needs_owner":
      return { code, title: "Bước có tiền cần chủ duyệt", why: "Việc tiền không bao giờ tự chạy.", links: [], retry: false };
    case "runner_stuck":
      return { code, title: "Vòng chạy kẹt ở một bước", why: "Bước được chọn hai lần liền với cùng trạng thái.", links: [], retry: true };
    default:
      return { code, title: code || "Dừng", why: "", links: [registry], retry: true };
  }
}
