import { getDb } from "../db/index.js";
import { xoaMoTaAnhTheoDuongDan } from "./image-description-store.js";
import { xoaMediaCuaThread } from "./media-store.js";
import { createLogger } from "../shared/logger.js";

/**
 * Xóa sạch ngữ cảnh của MỘT cuộc trò chuyện: bot quên hẳn, như chưa từng nói
 * chuyện với người này.
 *
 * VÌ SAO PHẢI GOM VÀO MỘT CHỖ: DB này KHÔNG có khóa ngoại nào nên không có
 * cascade - mỗi bảng phải xóa tay. Rải lệnh xóa ra nhiều nơi là kiểu bỏ sót
 * không ai phát hiện.
 *
 * GIỮ LẠI có chủ đích: dòng `threads` (tên + công tắc), `scheduled_jobs` (lời
 * đã hứa), `contacts` (theo account), `agent_turns` (sổ chi tiêu token, không
 * chứa chữ nào của hội thoại), `memories` (chỉ xóa khi tick `xoaTriNho`).
 *
 * Phần DB chạy trong MỘT giao dịch; file trên đĩa xóa SAU khi DB đã cam kết.
 */

const log = createLogger("wipe-thread");

export type TuyChonXoa = {
  /** Xóa luôn fact bền đã học TRONG thread này (`memories.learned_in_thread_id`). */
  xoaTriNho?: boolean;
};

export type KetQuaXoaNguCanh = {
  tinNhan: number;
  /** Số step trace đã xóa. Dòng đếm token (`agent_turns`) GIỮ NGUYÊN */
  buocAgent: number;
  anh: number;
  moTaAnh: number;
  triNho: number;
  soDemChuDong: number;
  /** Epoch mới sau khi tăng - khóa phiên gửi router đổi theo số này */
  epochMoi: number;
};

export async function xoaNguCanhThread(
  accountId: string,
  threadId: string,
  tuyChon: TuyChonXoa = {},
): Promise<KetQuaXoaNguCanh> {
  const ketQua = await getDb().withTx(async (tx): Promise<Omit<KetQuaXoaNguCanh, "anh" | "moTaAnh">> => {
    // MySQL không cho subquery trên bảng đang DELETE, nhưng đây là bảng KHÁC
    // (agent_turns) nên IN (SELECT …) hợp lệ ở cả hai dialect.
    const buocAgent = (
      await tx.run(
        "DELETE FROM agent_steps WHERE turn_id IN (SELECT id FROM agent_turns WHERE account_id = ? AND thread_id = ?)",
        [accountId, threadId],
      )
    ).changes;
    const tinNhan = (await tx.run("DELETE FROM messages WHERE account_id = ? AND thread_id = ?", [accountId, threadId]))
      .changes;
    const soDemChuDong = (
      await tx.run("DELETE FROM proactive_send_counters WHERE account_id = ? AND thread_id = ?", [accountId, threadId])
    ).changes;
    const triNho = tuyChon.xoaTriNho
      ? (await tx.run("DELETE FROM memories WHERE account_id = ? AND learned_in_thread_id = ?", [accountId, threadId]))
          .changes
      : 0;

    // Dọn summary và tăng epoch trong CÙNG một câu lệnh - quên tăng epoch thì
    // router vẫn giữ tiền tố đã cache của cuộc trò chuyện vừa xóa.
    await tx.run(
      `UPDATE threads SET summary = '', summary_covers_to_message_id = 0, message_count = 0, context_epoch = context_epoch + 1
       WHERE account_id = ? AND thread_id = ?`,
      [accountId, threadId],
    );
    const row = await tx.get<{ context_epoch?: number }>(
      "SELECT context_epoch FROM threads WHERE account_id = ? AND thread_id = ?",
      [accountId, threadId],
    );

    return { tinNhan, buocAgent, triNho, soDemChuDong, epochMoi: Number(row?.context_epoch ?? 0) };
  });

  // Ngoài giao dịch, và CỐ Ý chạy sau: file mất mà DB còn dòng chỉ là ảnh hỏng,
  // còn DB xóa rồi mà file còn thì dọn rác định kỳ sẽ lo (media có TTL sẵn).
  const duongDanAnh = xoaMediaCuaThread(accountId, threadId);
  const moTaAnh = await xoaMoTaAnhTheoDuongDan(duongDanAnh);

  const day = { ...ketQua, anh: duongDanAnh.length, moTaAnh };
  log.info({ accountId, threadId, ...day, xoaTriNho: Boolean(tuyChon.xoaTriNho) }, "Đã xóa ngữ cảnh thread");
  return day;
}
