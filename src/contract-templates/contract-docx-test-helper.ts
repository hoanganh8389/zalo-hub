// [2026-10-17 11:17 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT1/CT2 — test helper (không vào bản build): dựng một hợp đồng .docx THẬT giống file trong ca gốc (đoạn bị tách nhiều run, bảng giá, đầu trang, dấu tab).
import { AlignmentType, Document, Header, Packer, Paragraph, Tab, Table, TableCell, TableRow, TextRun, WidthType } from "docx";
import type { TemplateField } from "./compose.js";

const p = (...runs: (string | TextRun)[]): Paragraph => new Paragraph({ children: runs.map((r) => (typeof r === "string" ? new TextRun(r) : r)) });
const cell = (t: string): TableCell => new TableCell({ children: [new Paragraph(t)] });
const row = (...c: string[]): TableRow => new TableRow({ children: c.map(cell) });

/** Hợp đồng mẫu "Phương Nam": tên khách xuất hiện ở 2 chỗ (thân + chữ ký), số hợp đồng ở đầu trang + thân (thân bị tách 3 run), có bảng giá, có điều khoản cố định */
export async function buildContractDocx(): Promise<Buffer> {
  const doc = new Document({
    sections: [
      {
        headers: { default: new Header({ children: [p("HĐDV-PN · Số: 16/2026/HĐDV-PN")] }) },
        children: [
          new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "HỢP ĐỒNG DỊCH VỤ DU LỊCH VÀ THANH TOÁN", bold: true })] }),
          p("Số: ", "16/2026/", new TextRun({ text: "HĐDV-PN", bold: true })),
          p("V/v: Tổ chức tour ngày 23/10/2026"),
          p("Hôm nay, ngày 16 tháng 10 năm 2026, tại Hà Nội, chúng tôi gồm:"),
          p("BÊN A: Công ty Du lịch Phương Nam"),
          p("BÊN B: ", new TextRun({ text: "Công ty TNHH Biển Xanh", bold: true })),
          p("Địa chỉ: 12 Lê Lợi, Hà Nội"),
          p("Mã số thuế: 0101234567"),
          p("Đại diện: Ông Trần Văn B"),
          p(new TextRun({ children: ["Điện thoại", new Tab(), "0912345678"] })),
          p("Điều 1: Bên A cam kết cung cấp dịch vụ đúng chương trình đã thoả thuận."),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [row("Hạng mục", "Số khách", "Đơn giá", "Thành tiền"), row("Tour Phú Quốc 3N2Đ", "30", "1.200.000", "36.000.000")],
          }),
          p("Tổng giá trị hợp đồng: 36.000.000 đồng (Bằng chữ: Ba mươi sáu triệu đồng chẵn)."),
          p("Điều 2: Hai bên thanh toán theo tiến độ, không phát sinh phụ phí ngoài hợp đồng."),
          p("ĐẠI DIỆN BÊN B"),
          p("Công ty TNHH Biển Xanh"),
        ],
      },
    ],
  });
  return Buffer.from(await Packer.toBuffer(doc));
}

/** Danh sách trường người dùng xác nhận khi lưu mẫu */
export const CONTRACT_FIELDS: TemplateField[] = [
  { key: "so_hd", label: "Số hợp đồng", sample: "16/2026/HĐDV-PN", kind: "text", required: true },
  { key: "ngay_ky", label: "Ngày ký", sample: "ngày 16 tháng 10 năm 2026", kind: "date", required: true },
  { key: "ngay_tour", label: "Ngày tổ chức tour", sample: "23/10/2026", kind: "date", required: true },
  { key: "ben_b", label: "Tên bên B", sample: "Công ty TNHH Biển Xanh", kind: "text", required: true },
  { key: "dia_chi", label: "Địa chỉ bên B", sample: "12 Lê Lợi, Hà Nội", kind: "text", required: true },
  { key: "mst", label: "Mã số thuế bên B", sample: "0101234567", kind: "text", required: true },
  { key: "dai_dien", label: "Người đại diện bên B", sample: "Ông Trần Văn B", kind: "text", required: true },
  { key: "dien_thoai", label: "Điện thoại bên B", sample: "0912345678", kind: "text", required: false },
  { key: "ten_tour", label: "Tên tour", sample: "Tour Phú Quốc 3N2Đ", kind: "text", required: true },
  { key: "so_khach", label: "Số khách", sample: "30", kind: "number", required: true },
  { key: "don_gia", label: "Đơn giá/khách", sample: "1.200.000", kind: "money", required: true },
  { key: "tong", label: "Tổng giá trị", sample: "36.000.000", kind: "money", required: true },
  { key: "tong_chu", label: "Tổng bằng chữ", sample: "Ba mươi sáu triệu đồng chẵn", kind: "money_words", required: true, of: "tong" },
];

/** Khách mới: công ty khác, tour khác, số tiền khác */
export const NEW_CUSTOMER_VALUES: Record<string, string> = {
  so_hd: "17/2026/HĐDV-PN",
  ngay_ky: "05/11/2026",
  ngay_tour: "20/11/2026",
  ben_b: "Công ty CP Lữ hành Sao Mai",
  dia_chi: "45 Trần Phú, Đà Nẵng",
  mst: "0401987654",
  dai_dien: "Bà Lê Thị C",
  dien_thoai: "0987654321",
  ten_tour: "Tour Đà Nẵng - Hội An 4N3Đ",
  so_khach: "45",
  don_gia: "2.500.000",
  tong: "112.500.000",
};
