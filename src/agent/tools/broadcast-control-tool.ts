// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-28 06:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B7 — chủ nhắn "dừng / tiếp / huỷ BC-…" trên số của mình ⇒ lần chạy ĐANG CHẠY của chiến dịch đó đổi cờ điều khiển (21-WIRE §4).
import { tool } from "ai";
import { z } from "zod";
import type { ControlOp, ControlOutcome } from "../../broadcast/broadcast-runner.js";
import type { BroadcastRun } from "../../broadcast/broadcast-run-store.js";
import type { ToolContext } from "./tool-catalog-types.js";
import { ketQuaLoi } from "./tool-failure-result.js";

/**
 * Tool chỉ-chủ (`ownerGate: "owner_dm"`): mô hình gọi khi chủ nhắn "dừng BC-2f81a0" / "tiếp BC-…" / "huỷ BC-…" (mã nằm trong tin báo
 * của cell). Không regex định tuyến ở cell: mô hình đọc mô tả này. Chỉ đụng lần chạy của CHÍNH số và tenant của lượt.
 * broadcast-runner kéo deliver-to-thread ⇒ account-manager ⇒ catalog tool: nạp bằng import() lúc chạy (import tĩnh = vòng, TOOL_KEYS chưa khởi tạo).
 * Cờ điều khiển được runner đọc trước mỗi lần gửi ⇒ dừng sau tối đa một lần gửi đang bay.
 */

export const BROADCAST_REF_RE = /^BC-[0-9a-f]{6,32}$/;

export type BroadcastControlDeps = {
  listOpen: (tenantId: number, broadcastRef: string) => Promise<BroadcastRun[]>;
  control: (runRef: string, op: ControlOp) => Promise<ControlOutcome>;
  /** op=list: các lần gửi CHƯA xong của số này (không cần nhớ mã) */
  listOpenOfAccount?: (tenantId: number, accountId: string) => Promise<BroadcastRun[]>;
};

const STATE_WORD: Record<string, string> = { queued: "đang xếp hàng", running: "đang gửi", paused: "đang tạm dừng" };

const OP_WORD: Record<"pause" | "resume" | "cancel", string> = { pause: "tạm dừng", resume: "gửi tiếp", cancel: "huỷ phần còn lại của" };

/** Lõi thuần (test đọc thẳng): trả câu thật cho chủ, KHÔNG UID, KHÔNG nội dung tin */
export async function runBroadcastControlCommand(
  scope: { tenantId: number; accountId: string },
  input: { broadcast_ref?: string; op: "list" | "pause" | "resume" | "cancel" },
  deps: BroadcastControlDeps,
): Promise<{ ok: boolean; message: string; runs?: number }> {
  if (input.op === "list") {
    // [2026-10-28 07:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B7 - chủ không nhớ mã: liệt kê các lần gửi chưa xong của CHÍNH số này (mã · tên · đếm · trạng thái), không UID
    const open = deps.listOpenOfAccount ? (await deps.listOpenOfAccount(scope.tenantId, scope.accountId)).filter((r) => r.accountId === scope.accountId && r.tenantId === scope.tenantId) : [];
    if (open.length === 0) return { ok: true, runs: 0, message: "Hiện không có lần gửi thông báo nào đang chạy hoặc đang tạm dừng trên số này." };
    const lines = open.slice(0, 10).map((r) => `- ${r.broadcastRef} "${r.title.slice(0, 60)}" · ${STATE_WORD[r.state] ?? r.state} · đã gửi ${r.counts.ok}/${r.counts.total}${r.counts.failed ? ` · lỗi ${r.counts.failed}` : ""}`);
    return { ok: true, runs: open.length, message: ["Có " + open.length + " lần gửi chưa xong trên số này:", ...lines, "Nói rõ mã BC-… và dừng / tiếp / huỷ để điều khiển."].join("\n") };
  }
  if (!input.broadcast_ref?.trim()) return { ok: false, message: `Thiếu mã chiến dịch BC-xxxxxx. Nếu chủ không nhớ mã, gọi op=list để liệt kê các lần gửi đang chạy.` };
  const raw = input.broadcast_ref.trim();
  const ref = `BC-${raw.slice(3).toLowerCase()}`;
  if (!/^bc-/i.test(raw) || !BROADCAST_REF_RE.test(ref)) {
    return { ok: false, message: `Mã "${raw.slice(0, 40)}" không đúng dạng BC-xxxxxx. Nhờ chủ đọc lại mã trong tin báo "Bắt đầu gửi…".` };
  }
  // cùng số + cùng tenant: chiến dịch của số khác không bao giờ bị đụng, kể cả khi chủ gõ đúng mã
  const open = (await deps.listOpen(scope.tenantId, ref)).filter((r) => r.accountId === scope.accountId);
  const targets = input.op === "resume" ? open.filter((r) => r.state === "paused") : open;
  if (targets.length === 0) {
    if (input.op === "resume" && open.length > 0) return { ok: false, message: `${ref} đang chạy, không có lần nào đang tạm dừng để gửi tiếp.` };
    return {
      ok: false,
      message: `Không có lần gửi nào của ${ref} đang chạy hoặc đang tạm dừng trên số này (đã xong, hoặc sai mã). Lịch hằng ngày / hằng tháng vẫn tự chạy lần sau; muốn tắt hẳn lịch thì vào trang Lịch thông báo.`,
    };
  }
  let done = 0;
  const lines: string[] = [];
  for (const run of targets) {
    const r = await deps.control(run.runRef, input.op);
    if (!r.ok) {
      lines.push(r.message);
      continue;
    }
    done++;
    lines.push(`đã gửi ${r.run.counts.ok}/${r.run.counts.total}`);
  }
  if (done === 0) return { ok: false, message: `Không ${OP_WORD[input.op]} được ${ref}: ${lines.join("; ")}.` };
  const tail =
    input.op === "pause" ? ` Sẽ dừng sau tối đa một lần gửi đang bay; phần chưa gửi giữ nguyên, nhắn "tiếp ${ref}" để gửi nốt.`
    : input.op === "resume" ? " Đang gửi tiếp phần chưa gửi."
    : " Người đã nhận rồi không thu hồi được; phần chưa gửi đánh dấu bỏ qua.";
  return { ok: true, runs: done, message: `Đã ${OP_WORD[input.op]} ${ref} (${lines.join("; ")}).${tail}` };
}

export function createBroadcastControlTool(ctx: ToolContext, deps: Partial<BroadcastControlDeps> = {}) {
  return tool({
    description:
      "CHỈ CHỦ TÀI KHOẢN, chỉ trong chat riêng. Điều khiển một lần GỬI THÔNG BÁO HÀNG LOẠT đang chạy trên số này theo mã chiến dịch `BC-…` " +
      "(op=list khi chủ hỏi \"đang gửi gì\" / không nhớ mã: liệt kê các lần gửi chưa xong, không cần mã) " +
      "(mã nằm trong tin cell báo \"Bắt đầu gửi…\"): op=pause khi chủ nói dừng / tạm dừng / ngừng gửi, op=resume khi chủ nói tiếp / gửi tiếp, " +
      "op=cancel khi chủ nói huỷ / bỏ phần còn lại. Chỉ dừng / tiếp / huỷ khi chủ nêu rõ mã BC-… (hoặc sau khi op=list cho thấy đúng MỘT lần và chủ xác nhận); chủ không nhớ mã ⇒ op=list rồi hỏi lại, KHÔNG đoán. " +
      "Trả về câu thật: có lần chạy nào đang chạy / đang dừng không. Tin đã gửi thì không thu hồi được - nói đúng như vậy.",
    inputSchema: z.object({
      broadcast_ref: z.string().min(9).max(40).optional().describe("Mã chiến dịch dạng BC-2f81a0 (chủ đọc từ tin báo) - bắt buộc với pause / resume / cancel"),
      op: z.enum(["list", "pause", "resume", "cancel"]).describe("list = liệt kê các lần gửi chưa xong · pause = dừng · resume = gửi tiếp · cancel = huỷ phần còn lại"),
    }),
    execute: async (input) => {
      const r = await runBroadcastControlCommand(
        { tenantId: ctx.account.tenantId, accountId: ctx.account.id },
        input,
        {
          listOpen: deps.listOpen ?? (async (tenantId, ref) => (await import("../../broadcast/broadcast-run-store.js")).listOpenRunsOf(tenantId, ref)),
          listOpenOfAccount: deps.listOpenOfAccount ?? (async (tenantId, accountId) => (await import("../../broadcast/broadcast-run-store.js")).listOpenRunsOfAccount(tenantId, accountId)),
          control: deps.control ?? (async (runRef, op) => (await import("../../broadcast/broadcast-runner.js")).controlBroadcastRun(runRef, op)),
        },
      );
      return r.ok ? { ok: true, note: r.message } : ketQuaLoi(r.message);
    },
  });
}
