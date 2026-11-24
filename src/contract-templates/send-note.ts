/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-17 11:36 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT3 — new file: sau khi GỬI THẬT một hợp đồng do cell soạn, ghi một dòng vào notebook của chủ.

import { botTimeZone } from "../config/runtime-tuning-settings.js";
import { captureOwnerRemember } from "../agent/owner-capture.js";
import type { TurnAxis } from "../agent/turn-axis.js";
import { loadStoredDocument } from "../conversation/media-store.js";
import { contractCardLines, readGeneratedMeta, sha256 } from "./generated-meta.js";

/**
 * PHASE-0.120 doc 70 §3 B7. Chỉ khi (1) nháp có file đính kèm, (2) file đó là hợp đồng do cell soạn (khớp SHA256 của byte file), (3) ít nhất một người nhận ĐÃ nhận
 * thật (`sent`): ghi "Đã gửi hợp đồng «mẫu» cho A, B lúc … — Bên B, số hợp đồng, tổng tiền…" vào sổ ghi chú ngày của chủ. Không bao giờ ném lỗi (ghi sổ hỏng không được
 * làm hỏng báo cáo gửi cho chủ), không ghi gì khi chủ tắt ghi nhớ hoặc số chưa nối máy chủ lưu sổ.
 */
export type SentResult = { name: string; status: string };
export type NoteDeps = {
  load: (relPath: string) => Buffer | null;
  remember: (text: string, title: string) => Promise<unknown>;
  now: () => Date;
};

export async function noteContractSent(
  accountId: string,
  attachment: { relPath: string; fileName: string } | null,
  results: readonly SentResult[],
  axis: Pick<TurnAxis, "tenantId" | "accountId" | "userHash" | "traceId" | "role" | "anchorMsgId" | "capture" | "rememberCalls"> | undefined,
  deps: Partial<NoteDeps> = {},
): Promise<"noted" | "skipped"> {
  try {
    if (!attachment) return "skipped";
    const sentTo = results.filter((r) => r.status === "sent").map((r) => r.name);
    if (sentTo.length === 0) return "skipped";
    const bytes = (deps.load ?? loadStoredDocument)(attachment.relPath);
    const meta = bytes ? readGeneratedMeta(accountId, sha256(bytes)) : null;
    if (!meta) return "skipped";
    const at = new Intl.DateTimeFormat("vi-VN", { timeZone: botTimeZone(), dateStyle: "short", timeStyle: "short" }).format((deps.now ?? (() => new Date()))());
    const text = `Đã gửi hợp đồng cho ${sentTo.join(", ")} lúc ${at}. ${contractCardLines(meta).join(" · ")}`;
    const title = `Đã gửi hợp đồng: ${meta.party || meta.template}`;
    if (deps.remember) {
      await deps.remember(text, title);
      return "noted";
    }
    if (!axis || !axis.userHash || !axis.capture.remember) return "skipped";
    const r = await captureOwnerRemember(
      { tenantId: axis.tenantId, accountId: axis.accountId, userHash: axis.userHash, traceId: axis.traceId, role: axis.role },
      { msgId: axis.anchorMsgId, index: axis.rememberCalls++, text, title },
    );
    return r === "queued" ? "noted" : "skipped";
  } catch {
    return "skipped";
  }
}
