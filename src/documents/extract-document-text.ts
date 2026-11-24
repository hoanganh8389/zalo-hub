import crypto from "node:crypto";
import ExcelJS from "exceljs";
import mammoth from "mammoth";
import { cellText } from "./cell-text.js"; // [2026-10-17 12:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119 S119-B1
import { htmlToPlainText } from "./html-to-text.js"; // [2026-10-17 12:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119 S119-B1
// Type-only: entry point "legacy" dùng lúc CHẠY (`pdfjs-dist/legacy/build/pdf.mjs`,
// import động bên dưới) không tự export tên type, nhưng .d.ts của nó là
// `export * from "pdfjs-dist"` nên lấy type qua đường gốc vẫn đúng, không kéo
// runtime code (import type bị xoá lúc biên dịch).
import type { PDFPageProxy } from "pdfjs-dist";
import { describeImage, type VisionIdentity } from "../agent/vision-sidecar.js";
import { createLogger } from "../shared/logger.js";
import { withTempFile } from "../shared/temp-file-store.js";

const log = createLogger("extract-document-text");

/**
 * Trích chữ từ file người dùng GỬI ĐẾN (PDF/Word/Excel/PowerPoint) - khác hẳn
 * `src/documents/render-*.ts` (dựng file làm OUTPUT). Đây là bước TIỀN XỬ LÝ
 * INPUT, cùng vai trò với `stt-client.ts` cho tin nhắn thoại - không phải tool,
 * không cấu hình per-agent (chạy local, không gọi API ngoài).
 *
 * 4 thư viện chuyên biệt, không dùng `officeparser` (đọc được cả 4 định dạng
 * nhưng KÉO THEO `tesseract.js` như dependency BẮT BUỘC dù không bao giờ dùng
 * OCR - đã kiểm bằng `npm view officeparser dependencies`) và không dùng
 * `pdf-parse` (bản 2.x kéo `@napi-rs/canvas` chỉ để trích ẢNH, không cần cho
 * việc trích CHỮ). Toàn bộ pure JS/TS, không binary native - TRỪ MỘT NGOẠI LỆ
 * đã cân nhắc riêng: `@napi-rs/canvas` (dependencies) dùng để RENDER trang PDF
 * là ẢNH (không có lớp chữ) thành PNG rồi mô tả qua vision sidecar - có
 * prebuilt binary mọi platform (kiểm `npm view`), không cần Visual Studio
 * Build Tools như lo ngại ban đầu với `pdf-parse`.
 */

/** Cắt bớt để 1 file dài hàng trăm trang không phình context 1 lượt agent */
const MAX_EXTRACTED_CHARS = 20_000;

// [2026-10-17 12:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119 S119-B1: `max` truyền được - đọc nền lúc nhận file giữ mức 20 000 ký tự như cũ; tool `read_file` đọc lại CẢ file rồi tự phân trang
function capText(text: string, max: number = MAX_EXTRACTED_CHARS): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n\n[... đã cắt bớt, tài liệu dài hơn]`;
}

/** [2026-10-17 12:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119 S119-B1: trần khi đọc lại cả file cho `read_file` (đủ cho hợp đồng/bảng tính cỡ vừa, vẫn chặn file khổng lồ) */
export const MAX_FULL_READ_CHARS = 400_000;

/**
 * Trang trích được ÍT chữ hơn mức này mới coi là "ứng viên" kiểm tra ảnh - đo
 * thật trên 1 báo cáo có trang chỉ lặp chân trang (~55 ký tự) xen giữa trang
 * có luận giải thật (500+ ký tự): mốc 150 tách rõ ràng 2 loại, không lãng phí
 * quét operator list trên trang chữ bình thường.
 */
const PDF_SPARSE_TEXT_CHARS = 150;
/** Trần số trang tự động render+mô tả/1 file - chặn 1 PDF toàn ảnh làm nghẽn cả lượt đang CHỜ (await) bước đọc file */
const MAX_AUTO_DESCRIBED_IMAGE_PAGES = 15;
/** Số lượt gọi vision song song - giảm tổng thời gian chờ khi nhiều trang ứng viên, không tránh khỏi hoàn toàn */
const IMAGE_DESCRIBE_CONCURRENCY = 3;
/** 1.5x đủ nét để vision đọc chữ trong ảnh, không quá nặng cho payload base64 */
const PDF_RENDER_SCALE = 1.5;

export type PageImageDescription =
  | { hasImage: false }
  | { hasImage: true; description: string | null };

/**
 * Trang có ẢNH (kiểm qua operator list, không đoán qua độ dài chữ) thì render
 * bằng `@napi-rs/canvas` (đúng pattern ví dụ Node CHÍNH THỨC của pdf.js -
 * `page.render({canvasContext, viewport})` rồi `canvas.toBuffer("image/png")`,
 * lấy từ `examples/node/pdf2png/pdf2png.mjs` qua `gh api`, không đoán) rồi mô
 * tả bằng `describeImage` (vision sidecar CÓ SẴN, dùng chung với `read_image`).
 * `cacheKey` = sha256 bytes PNG (không phải đường dẫn file - trang PDF không
 * có "đường dẫn" tự nhiên) nên nhiều trang dùng CHUNG 1 ảnh filler thì từ lần
 * 2 đọc cache tức thời, không tốn thêm lượt gọi.
 *
 * `description: null` (dù `hasImage: true`) nghĩa là sidecar chưa cấu hình
 * hoặc lỗi - KHÔNG coi là "không có ảnh", để caller ghi chú đúng thay vì im
 * lặng như trang thật sự không có gì. Bọc try/catch TOÀN BỘ: 1 trang ảnh hỏng
 * (render lỗi, sidecar sập) không được làm hỏng cả file - rơi về `{hasImage:true, description:null}`
 * (giả định thận trọng "có gì đó nhưng chưa xử lý được" thay vì im lặng coi
 * như trang trống).
 */
export async function describePageImageIfAny(
  page: PDFPageProxy,
  pageNum: number,
  identity?: VisionIdentity,
  /**
   * PHASE-0.85 §Z4.7b (S85-A6): gói của tenant có cho `read_image` không (đã
   * kiểm MỘT LẦN cho cả file ở `readBatchDocuments`, không kiểm lại mỗi
   * trang). `false` ⇒ KHÔNG render/gọi sidecar (tốn tiền provider mà
   * không ai trả) - trả về cùng hình dạng "có ảnh nhưng chưa mô tả được"
   * như ca sidecar lỗi/chưa cấu hình, không lộ lý do thật (gói/hạn mức) ra
   * nội dung tài liệu.
   */
  allowed = true,
): Promise<PageImageDescription> {
  try {
    const { OPS } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const imageOps = new Set<number>([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageXObjectRepeat]);
    const opList = await page.getOperatorList();
    if (!opList.fnArray.some((fn) => imageOps.has(fn))) return { hasImage: false };
    if (!allowed) return { hasImage: true, description: null };

    const { createCanvas } = await import("@napi-rs/canvas");
    const viewport = page.getViewport({ scale: PDF_RENDER_SCALE });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const context = canvas.getContext("2d");
    // Ép qua đúng type tham số `page.render` khai báo (không nêu tên
    // `HTMLCanvasElement`/`CanvasRenderingContext2D` - type DOM, tsconfig dự án
    // không có lib "dom") - đối tượng `@napi-rs/canvas` trả về đúng hình dạng
    // pdf.js cần lúc CHẠY (đã xác nhận qua ví dụ Node chính thức của pdf.js),
    // chỉ lệch khai báo type vì bản .d.ts của pdfjs-dist viết cho môi trường DOM.
    const renderParams = { canvas, canvasContext: context, viewport } as unknown as Parameters<
      PDFPageProxy["render"]
    >[0];
    await page.render(renderParams).promise;
    const png = canvas.toBuffer("image/png");

    const cacheKey = `pdf-page:${crypto.createHash("sha256").update(png).digest("hex")}`;
    const description = await describeImage({ base64: png.toString("base64"), mediaType: "image/png", cacheKey }, undefined, identity);
    return { hasImage: true, description };
  } catch (err) {
    log.debug({ pageNum, err }, "Không mô tả được ảnh trang PDF - bỏ qua");
    return { hasImage: true, description: null };
  }
}

export type PageImageDescriber = typeof describePageImageIfAny;

/**
 * Ghép các item chữ của 1 trang thành dòng - dùng `item.hasEOL` (cờ CHÍNH THỨC
 * của pdf.js đánh dấu "sau item này có xuống dòng", xác nhận từ type def
 * `TextItem`), KHÔNG tự suy ra dòng qua toạ độ Y (dễ sai với bảng/cột lệch).
 *
 * Bản đầu ghép TẤT CẢ item của cả trang bằng dấu cách - đúng lỗi đã gặp thật:
 * bảng nhiều dòng/cột bị dồn thành 1 dòng chữ liền mạch, model đọc được số
 * liệu (tính đúng tổng) nhưng KHÔNG dám ghép lại chính xác từng dòng khi
 * người dùng nhờ tái tạo bảng đó ra file khác - đúng phản xạ thận trọng, vì
 * đầu vào của nó thật sự đã mất cấu trúc hàng/cột.
 */
// Không đặt tên type `TextItem`/`TextMarkedContent` tường minh - entry point
// "legacy" của pdfjs-dist không export riêng 2 type này, chỉ suy ra được qua
// kiểu trả về của `getTextContent()`. Để TS tự suy kiểu tham số, hàm này nằm
// NGAY TRONG `extractPdfText` thay vì tách file-scope với annotation tường minh.
function ghepDongTuTextItems(items: Awaited<ReturnType<PDFPageProxy["getTextContent"]>>["items"]): string {
  const lines: string[] = [];
  let current = "";
  for (const item of items) {
    if (!("str" in item)) continue;
    current += (current && !current.endsWith(" ") ? " " : "") + item.str;
    if (item.hasEOL) {
      lines.push(current);
      current = "";
    }
  }
  if (current) lines.push(current);
  return lines.join("\n");
}

/**
 * PDF không có lớp chữ Ở BẤT KỲ TRANG NÀO (bản scan/ảnh chụp toàn bộ) trả về
 * CHUỖI RỖNG sau `.trim()` - kết quả HỢP LỆ, không phải lỗi (`readBatchDocuments`
 * nhận diện ca này thành thông báo riêng). Dùng `pdfjs-dist` trực tiếp (không
 * qua `pdf-parse`) qua entry point "legacy" - bản dành cho Node.js, không cần
 * DOM/worker như bản browser mặc định (xác nhận từ ví dụ Node chính thức của
 * pdf.js, không đoán).
 *
 * Trang có ÍT chữ (dưới `PDF_SPARSE_TEXT_CHARS`, ví dụ chỉ lặp chân trang) mà
 * THẬT SỰ có ảnh thì tự render + mô tả qua `describePageImage` (xem
 * `describePageImageIfAny`) rồi GỘP THẲNG vào text - ca thật đã gặp: 1 báo cáo
 * PDF có hẳn 1 phần (36 trang) là thiết kế đồ họa xuất PDF, không có chữ thật.
 * Trang KHÔNG có chữ (0 item) vẫn bỏ hẳn như trước - CHƯA mở rộng kiểm ảnh cho
 * ca này (phạm vi khác: PDF toàn bộ là bản scan, để dành nếu cần sau).
 */
export async function extractPdfText(
  data: Buffer,
  describePageImage: PageImageDescriber = describePageImageIfAny,
  identity?: VisionIdentity,
  /** Xem ghi chú `allowed` ở `describePageImageIfAny` - mặc định `true` (chủ cell / không truyền = hành vi cũ) */
  imageDescribeAllowed = true,
  maxChars: number = MAX_EXTRACTED_CHARS,
): Promise<string> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // Thiếu `standardFontDataUrl` (font chuẩn không nhúng trong PDF) chỉ sinh 1
  // WARNING vô hại (UnknownErrorException) - không ảnh hưởng chữ trích được,
  // vì text nằm trong content stream của PDF, không phụ thuộc dữ liệu font để
  // vẽ glyph. Không trỏ đường dẫn cho tham số này để tránh giả định cấu trúc
  // thư mục nội bộ của `pdfjs-dist` (đã đổi giữa các bản major).
  const loadingTask = getDocument({ data: new Uint8Array(data) });
  try {
    const doc = await loadingTask.promise;

    // Pass 1: trích text từng trang (rẻ) - ĐÁNH SỐ TRANG THẬT, đo thật trên
    // báo cáo Thần số học 63 trang: thiếu số trang, model được hỏi "trang nào
    // rỗng" phải ĐOÁN mò và bịa sai hẳn khoảng trang.
    const pageTexts: { pageNum: number; text: string }[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      try {
        const content = await page.getTextContent();
        const line = ghepDongTuTextItems(content.items);
        // [2026-10-25 09:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B3 (F4) — a page with NO text item (a scanned page) is kept as an EMPTY candidate so pass 2
        // checks it for an image too; before, it was dropped here and a fully scanned PDF came back "". Empty pages with no image are dropped again below.
        pageTexts.push({ pageNum: i, text: line });
      } finally {
        page.cleanup();
      }
    }

    // Pass 2: trang chữ ít -> kiểm/mô tả ảnh, tối đa MAX_AUTO_DESCRIBED_IMAGE_PAGES
    // trang ĐẦU trong số ứng viên, chạy IMAGE_DESCRIBE_CONCURRENCY lượt song
    // song mỗi đợt (đỡ tổng thời gian chờ - bước này đang bị `await` trước khi
    // lượt agent bắt đầu chạy).
    const candidates = pageTexts.filter((p) => p.text.length < PDF_SPARSE_TEXT_CHARS).map((p) => p.pageNum);
    const toDescribe = candidates.slice(0, MAX_AUTO_DESCRIBED_IMAGE_PAGES);
    const overflow = candidates.length - toDescribe.length;

    const descriptions = new Map<number, PageImageDescription>();
    for (let i = 0; i < toDescribe.length; i += IMAGE_DESCRIBE_CONCURRENCY) {
      const chunk = toDescribe.slice(i, i + IMAGE_DESCRIBE_CONCURRENCY);
      const results = await Promise.all(
        chunk.map(async (pageNum): Promise<[number, PageImageDescription]> => {
          const page = await doc.getPage(pageNum);
          try {
            return [pageNum, await describePageImage(page, pageNum, identity, imageDescribeAllowed)];
          } finally {
            page.cleanup();
          }
        }),
      );
      for (const [pageNum, result] of results) descriptions.set(pageNum, result);
    }

    // [2026-10-25 09:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B3 — an empty page is kept ONLY when its image was really described; otherwise dropped as before, so a scan read
    // with describing off still comes back "" and the caller's OCR ladder (documents/doc-read.ts) takes it (a "(chưa mô tả được)" note would look like text and hide the scan)
    const pages = pageTexts.filter(({ pageNum, text }) => text !== "" || !!(descriptions.get(pageNum) as { description?: string | null } | undefined)?.description).map(({ pageNum, text }) => {
      const result = descriptions.get(pageNum);
      if (result?.hasImage && result.description) {
        return `=== Trang ${pageNum}/${doc.numPages} (ảnh - mô tả tự động) ===\n${result.description}`;
      }
      // `result.hasImage === true` mà `description === null` = sidecar lỗi/chưa
      // cấu hình - ghi chú thay vì im lặng nuốt. `result.hasImage === false`
      // (chữ ít nhưng KHÔNG có ảnh, vd 1 trang tiêu đề ngắn) thì giữ nguyên,
      // không thêm ghi chú sai sự thật.
      const note = result?.hasImage && !result.description ? " (trang có ảnh, chưa mô tả được)" : "";
      return `=== Trang ${pageNum}/${doc.numPages} ===\n${text}${note}`;
    });

    let ketQua = capText(pages.join("\n\n").trim(), maxChars);
    if (overflow > 0) {
      ketQua += `\n\n[... còn ${overflow} trang khác cũng là ảnh, chưa mô tả tự động - hỏi cụ thể số trang nếu cần]`;
    }
    return ketQua;
  } finally {
    // `.destroy()` nằm ở loading task (huỷ luôn worker), không phải ở document
    // proxy đã resolve - xác nhận từ chính type def của pdfjs-dist.
    await loadingTask.destroy();
  }
}

/**
 * [2026-10-17 12:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119 S119-B1: `convertToHtml` rồi `htmlToPlainText` để GIỮ cấu trúc bảng (hợp đồng, báo giá: mỗi hàng một dòng, ô nối bằng " | ").
 * `extractRawText` (đường cũ) tách mỗi ô thành một dòng riêng nên bảng giá đọc ra như danh sách rời. Lỗi chuyển HTML (file lạ) thì rơi về `extractRawText`.
 */
export async function extractDocxText(data: Buffer, maxChars: number = MAX_EXTRACTED_CHARS): Promise<string> {
  try {
    const html = await mammoth.convertToHtml({ buffer: data });
    const text = htmlToPlainText(html.value);
    if (text) return capText(text, maxChars);
  } catch (err) {
    log.debug({ err }, "convertToHtml lỗi - rơi về extractRawText");
  }
  const result = await mammoth.extractRawText({ buffer: data });
  return capText(result.value.trim(), maxChars);
}

/**
 * Mỗi sheet 1 khối, các ô nối bằng tab - đủ để agent đọc số liệu, không cần đẹp.
 * [2026-10-17 12:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119 S119-B1: giá trị ô qua `cellText` (công thức → kết quả, chữ định dạng, liên kết, ngày) thay cho `String(v)` in ra "[object Object]";
 * dừng dựng chuỗi khi đã vượt `maxChars` (bảng 100 000 dòng không được nạp hết vào RAM chỉ để bị cắt); sheet ẩn được ghi chú.
 */
export async function extractXlsxText(data: Buffer, maxChars: number = MAX_EXTRACTED_CHARS): Promise<string> {
  const workbook = new ExcelJS.Workbook();
  // exceljs tự khai `declare interface Buffer extends ArrayBuffer {}` trong
  // index.d.ts (không bọc trong `declare global`, nên merge thẳng vào type
  // `Buffer` toàn cục) - lệch với `Buffer` generic của @types/node hiện tại
  // dù cùng là 1 Buffer thật lúc chạy. Ép qua đúng type tham số exceljs khai
  // báo (không nêu tên "Buffer" trực tiếp) để né việc merge đó.
  await workbook.xlsx.load(data as unknown as Parameters<typeof workbook.xlsx.load>[0]);

  const sheets: string[] = [];
  let total = 0;
  workbook.eachSheet((sheet) => {
    if (total > maxChars) return;
    const hidden = sheet.state === "hidden" || sheet.state === "veryHidden" ? " (sheet ẩn)" : "";
    const lines: string[] = [`Sheet "${sheet.name}"${hidden}:`];
    sheet.eachRow((row) => {
      if (total > maxChars) return;
      const line = (row.values as unknown[]).slice(1).map((v) => cellText(v)).join("\t");
      lines.push(line);
      total += line.length + 1;
    });
    sheets.push(lines.join("\n"));
  });
  return capText(sheets.join("\n\n").trim(), maxChars);
}

/**
 * `node-pptx-parser` CHỈ nhận file path (không nhận buffer) - phải ghi tạm ra
 * đĩa. Dùng `withTempFile` (không phải `withNamedTempFile`): file này không
 * bao giờ hiện tên cho ai xem, chỉ để lib đọc rồi xóa ngay.
 */
export async function extractPptxText(data: Buffer, maxChars: number = MAX_EXTRACTED_CHARS): Promise<string> {
  const { default: PptxParser } = await import("node-pptx-parser");
  return withTempFile("tai-lieu.pptx", data, async (filePath) => {
    const parser = new PptxParser(filePath);
    const slides = await parser.extractText();
    const text = slides.map((slide) => slide.text.join("\n")).join("\n\n");
    return capText(text.trim(), maxChars);
  });
}

// [2026-10-17 12:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119 S119-B1: thêm các định dạng CHỮ THUẦN (csv, tsv, txt, md, json, xml, html) - cùng đường đọc, không thư viện mới
export const SUPPORTED_DOCUMENT_EXTENSIONS = ["pdf", "docx", "xlsx", "pptx", "csv", "tsv", "txt", "md", "json", "xml", "html", "htm"] as const;
export type SupportedDocumentExtension = (typeof SUPPORTED_DOCUMENT_EXTENSIONS)[number];

export function isSupportedDocumentExtension(ext: string): ext is SupportedDocumentExtension {
  return (SUPPORTED_DOCUMENT_EXTENSIONS as readonly string[]).includes(ext);
}

/**
 * [2026-10-17 12:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119 S119-B1: đuôi Office ĐỜI CŨ (nhị phân OLE, không phải zip): thư viện hiện có không đọc được, nên nói ĐÚNG lý do và cách xử lý
 * thay vì câu chung "chưa hỗ trợ" (model dịch câu đó thành "không đọc được file Word" làm người dùng tưởng cả docx cũng hỏng).
 */
export const LEGACY_OFFICE_HINT: Readonly<Record<string, string>> = {
  doc: "Word đời cũ (.doc)",
  xls: "Excel đời cũ (.xls)",
  ppt: "PowerPoint đời cũ (.ppt)",
  rtf: "RTF",
};
export const isLegacyOfficeExtension = (ext: string): boolean => ext in LEGACY_OFFICE_HINT;

const TEXT_EXTENSIONS: ReadonlySet<string> = new Set(["csv", "tsv", "txt", "md", "json", "xml", "html", "htm"]);

/**
 * Giải mã file chữ: UTF-8 (`TextDecoder` tự bỏ BOM); nếu có byte không hợp lệ (file CSV xuất từ Excel Windows hay là Windows-1258) thì thử `windows-1258` rồi `latin1`
 * - thà đọc sai dấu còn hơn không đọc. html/htm đi qua `htmlToPlainText`.
 */
export function extractPlainText(data: Buffer, ext: string, maxChars: number = MAX_EXTRACTED_CHARS): string {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    try {
      text = new TextDecoder("windows-1258").decode(data);
    } catch {
      text = data.toString("latin1");
    }
  }
  if (ext === "html" || ext === "htm") text = htmlToPlainText(text);
  return capText(text.trim(), maxChars);
}

/** Dispatch theo đuôi file - throw nếu đuôi lạ hoặc file hỏng, caller (media-store.ts) quyết định câu thông báo */
export async function extractDocumentText(
  data: Buffer,
  ext: string,
  identity?: VisionIdentity,
  imageDescribeAllowed = true,
  /** [2026-10-17 12:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119 S119-B1: mặc định 20 000 (đọc nền); `read_file` truyền `MAX_FULL_READ_CHARS` để đọc cả file */
  maxChars: number = MAX_EXTRACTED_CHARS,
): Promise<string> {
  switch (ext) {
    case "pdf":
      return extractPdfText(data, undefined, identity, imageDescribeAllowed, maxChars);
    case "docx":
      return extractDocxText(data, maxChars);
    case "xlsx":
      return extractXlsxText(data, maxChars);
    case "pptx":
      return extractPptxText(data, maxChars);
    default:
      if (TEXT_EXTENSIONS.has(ext)) return extractPlainText(data, ext, maxChars);
      throw new Error(`Định dạng ".${ext}" chưa hỗ trợ đọc`);
  }
}
