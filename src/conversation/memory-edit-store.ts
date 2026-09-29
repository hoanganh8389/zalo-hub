import { getDb } from "../db/index.js";

/**
 * Sửa và xóa fact đã nhớ, khớp theo ĐOẠN CHỮ NGẮN thay vì id.
 *
 * Vì sao không dùng id: model không thấy id trong prompt - fact được nhét vào
 * dưới dạng gạch đầu dòng trần. Hermes gặp đúng bài toán này và chọn khớp chuỗi
 * con (`tools/memory_tool.py`, `replace`/`remove` nhận `old_text`):
 *
 *   - không khớp gì  -> trả về danh sách fact hiện có để model thử lại cho đúng
 *   - khớp nhiều fact KHÁC nhau -> từ chối, bắt model nói cụ thể hơn
 *   - khớp nhiều fact TRÙNG KHÍT -> làm trên cái đầu tiên, an toàn
 *
 * ĐIỂM KHÁC HERMES: bot này đọc tin trong nhóm, mà luật inject là BẤT ĐỐI XỨNG
 * (fact học ở chat riêng không bao giờ hiện trong nhóm). Nên tập fact được phép
 * khớp PHẢI hẹp đúng bằng tập model đang nhìn thấy - không siết là (1) người
 * trong nhóm sửa/XÓA được fact riêng, (2) câu báo "không khớp" RÒ fact riêng.
 */

export type KetQuaSuaFact =
  | { ok: true; noiDungCu: string; id: number }
  | { ok: false; loai: "khong_khop"; factHienCo: string[] }
  | { ok: false; loai: "khop_nhieu"; factKhop: string[] };

type Row = { id: number; content: string };

export type PhamViSuaFact = {
  accountId: string;
  subjectId: string;
  /** true = chỉ được đụng fact học trong nhóm (đang ở nhóm, subject là một người) */
  chiFactHocTrongNhom: boolean;
};

async function timFactKhop(
  pham: PhamViSuaFact,
  doanChu: string,
): Promise<{ chon: Row } | { loi: KetQuaSuaFact }> {
  const can = doanChu.trim().toLowerCase();
  const dangCo = pham.chiFactHocTrongNhom
    ? await getDb().all<Row>(
        "SELECT id, content FROM memories WHERE account_id = ? AND subject_id = ? AND learned_in_group = 1 ORDER BY id",
        [pham.accountId, pham.subjectId],
      )
    : await getDb().all<Row>("SELECT id, content FROM memories WHERE account_id = ? AND subject_id = ? ORDER BY id", [
        pham.accountId,
        pham.subjectId,
      ]);

  const khop = dangCo.filter((r) => r.content.toLowerCase().includes(can));

  if (khop.length === 0) {
    return { loi: { ok: false, loai: "khong_khop", factHienCo: dangCo.map((r) => r.content) } };
  }
  if (khop.length > 1) {
    const khacNhau = new Set(khop.map((r) => r.content));
    if (khacNhau.size > 1) {
      return { loi: { ok: false, loai: "khop_nhieu", factKhop: khop.map((r) => r.content) } };
    }
  }
  return { chon: khop[0]! };
}

/** Thay nội dung fact đang chứa `doanChu` bằng `noiDungMoi` */
export async function suaFactTheoDoanChu(
  pham: PhamViSuaFact,
  doanChu: string,
  noiDungMoi: string,
): Promise<KetQuaSuaFact> {
  const tim = await timFactKhop(pham, doanChu);
  if ("loi" in tim) return tim.loi;
  await getDb().run("UPDATE memories SET content = ? WHERE id = ?", [noiDungMoi, tim.chon.id]);
  return { ok: true, noiDungCu: tim.chon.content, id: Number(tim.chon.id) };
}

/** Xóa fact đang chứa `doanChu` */
export async function xoaFactTheoDoanChu(pham: PhamViSuaFact, doanChu: string): Promise<KetQuaSuaFact> {
  const tim = await timFactKhop(pham, doanChu);
  if ("loi" in tim) return tim.loi;
  await getDb().run("DELETE FROM memories WHERE id = ?", [tim.chon.id]);
  return { ok: true, noiDungCu: tim.chon.content, id: Number(tim.chon.id) };
}
