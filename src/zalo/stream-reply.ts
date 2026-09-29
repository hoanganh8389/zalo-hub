import { createLogger } from "../shared/logger.js";
import { deliverChatReply, type KetQuaGiao } from "./deliver-chat-reply.js";
import type { MentionTarget, ReplyTarget } from "./send-reply-in-parts.js";

const log = createLogger("stream-reply");

/**
 * PHASE-0.81 S81-X4 / DL-17 (R-BC-6) - gửi từng đoạn khi model còn đang viết.
 *
 * Nhận chữ theo từng mảnh (`onDelta`) của STEP hiện tại; khi có một khúc kết thúc bằng xuống dòng đôi (hết đoạn) và dài
 * ≥ `minChars`, khúc đó đi ngay qua `deliverChatReply` - CÙNG một sender, cùng bộ làm sạch, cùng `bot_reply` + history
 * (one sender). Cuối lượt `finish(textCuoi)` chỉ gửi phần CHƯA gửi. Step kết thúc bằng gọi tool ⇒ phần đã gửi của step đó
 * là "câu dẫn" (DL-17 chấp nhận), phần chưa gửi bị bỏ (như trước đây: chữ của step gọi tool không tới khách).
 * Một khúc bị chặn (rò prompt) hoặc gửi hỏng ⇒ ngừng gửi sớm; `finish` không gửi thêm.
 * Các lần gửi nối tiếp nhau (một chuỗi Promise) để thứ tự trên Zalo đúng thứ tự model viết.
 */
export type StreamReply = {
  onDelta(text: string): void;
  /** Hết một step; `coGoiTool` = step đó gọi tool (chữ còn lại của nó không gửi) */
  onStepEnd(coGoiTool: boolean): void;
  /** Đã có ít nhất một khúc tới Zalo */
  daPhatRa(): boolean;
  finish(textCuoi: string, replyKind?: Parameters<typeof deliverChatReply>[5]): Promise<KetQuaGiao>;
};

export function createStreamReply(i: {
  target: ReplyTarget;
  accountId: string;
  threadId: string;
  mentionTarget?: () => MentionTarget | undefined;
  minChars: number;
  onFirstSend?: () => void;
  /** Điểm tiêm cho test */
  deliver?: typeof deliverChatReply;
}): StreamReply {
  const giao = i.deliver ?? deliverChatReply;
  let buf = "";
  /** Chữ của step hiện tại đã gửi đi (để `finish` biết phần còn lại) */
  let daGuiStep = "";
  let tatCaDaGui: string[] = [];
  let soPhan = 0;
  let hong = false;
  let chuoi: Promise<void> = Promise.resolve();

  const gui = (khuc: string) => {
    chuoi = chuoi.then(async () => {
      if (hong || !khuc.trim()) return;
      const dau = soPhan === 0;
      const r = await giao(i.target, i.accountId, i.threadId, khuc, dau ? i.mentionTarget?.() : undefined, "agent", { partOffset: soPhan });
      soPhan += r.soPhan ?? 0;
      if (r.daGui) {
        tatCaDaGui.push(r.daGui);
        if (dau) i.onFirstSend?.();
      }
      if (r.hong) hong = true;
    }).catch((err: unknown) => {
      hong = true;
      log.warn({ err: err instanceof Error ? err.message : String(err) }, "Gửi khúc sớm lỗi - ngừng gửi từng đoạn");
    });
  };

  const xa = () => {
    if (hong) return;
    const cuoi = buf.lastIndexOf("\n\n");
    if (cuoi < 0) return;
    const khuc = buf.slice(0, cuoi);
    if (khuc.trim().length < i.minChars) return;
    buf = buf.slice(cuoi + 2);
    daGuiStep += `${khuc}\n\n`;
    gui(khuc);
  };

  return {
    onDelta(text) {
      if (!text) return;
      buf += text;
      xa();
    },
    onStepEnd(coGoiTool) {
      if (coGoiTool) {
        buf = "";
        daGuiStep = "";
      }
    },
    daPhatRa: () => tatCaDaGui.length > 0 || soPhan > 0,
    async finish(textCuoi, replyKind = "agent") {
      await chuoi;
      const daGuiTruoc = tatCaDaGui.join("\n");
      if (hong) return { daGui: daGuiTruoc, hong: true, soPhan };
      const full = textCuoi.trim();
      const tien = daGuiStep.trim();
      // Phần còn lại = textCuoi trừ tiền tố đã gửi của step cuối. Không khớp tiền tố (lượt chốt, câu dự phòng, model
      // viết lại) ⇒ gửi nguyên textCuoi - trừ khi chưa gửi gì của step này thì cũng là gửi nguyên.
      const conLai = tien && full.startsWith(tien) ? full.slice(tien.length).trim() : full;
      if (!conLai) return { daGui: daGuiTruoc, hong: false, soPhan };
      const r = await giao(i.target, i.accountId, i.threadId, conLai, soPhan === 0 ? i.mentionTarget?.() : undefined, replyKind, { partOffset: soPhan });
      if (soPhan === 0 && r.daGui) i.onFirstSend?.();
      soPhan += r.soPhan ?? 0;
      return { daGui: [daGuiTruoc, r.daGui].filter(Boolean).join("\n"), hong: r.hong, soPhan };
    },
  };
}
