import { createRequire } from "node:module";
import type PptxGenJSType from "pptxgenjs";
import type { PresentationSlide } from "./document-content-schema.js";
import { chonPdfTheme, type PdfTheme, type PdfThemeName } from "./pdf-themes.js";

/**
 * Dựng file .pptx từ nội dung model cung cấp, bằng `pptxgenjs` (thuần JS/TS,
 * không phụ thuộc native hay Python - xem quyết định 2026-09-17 về việc từ
 * chối tích hợp PPTMaster vì nó là AI coding-agent tool Python, không phải
 * library gọi được).
 *
 * Dùng LẠI đúng bảng màu + tên theme của `create_pdf_file` (`pdf-themes.ts`) -
 * model chỉ học một bộ từ vựng màu cho mọi định dạng file xuất ra. pptxgenjs
 * nhận hex KHÔNG có dấu "#" (khác CSS của PDF) nên phải bỏ dấu đó trước khi
 * truyền màu vào thư viện - xem hàm `hex()`.
 *
 * 4 loại slide đủ cho phần lớn nhu cầu thuyết trình mà không bắt model học API
 * dựng shape/text-box thủ công của pptxgenjs: title (mở đầu), bullets (nội
 * dung chính), table (số liệu), two_content (so sánh 2 vế).
 *
 * Bẫy đã dính thật (2026-09-17): `import PptxGenJS from "pptxgenjs"` ném
 * "PptxGenJS is not a constructor" khi chạy qua `tsx` (runtime CHÍNH của cả
 * dev/prod/test - xem "dev"/"start"/"test" trong package.json). Đo thật: dưới
 * tsx, giá trị import ra một namespace lồng 2 lớp (`.default.default`) chứ
 * không phải class - tsx tự bọc thêm 1 lớp esModuleInterop lên trên lớp bọc
 * CJS/ESM có sẵn của Node cho module có `module.exports` là một class
 * (callable). `createRequire` đi thẳng qua CJS thật, không qua lớp bọc nào -
 * đã kiểm cả `node --import tsx` LẪN `node` thuần đều ra đúng class.
 */
const PptxGenJS: typeof PptxGenJSType = createRequire(import.meta.url)("pptxgenjs");

const FONT_FACE = "Arial";
// 13.33" x 7.5" - khổ 16:9 chuẩn của PowerPoint hiện đại (LAYOUT_16x9 cũ hẹp hơn,
// dành cho màn hình đời trước)
const SLIDE_W = 13.33;
const SLIDE_H = 7.5;
const MARGIN = 0.5;
const CONTENT_W = SLIDE_W - MARGIN * 2;
const HEADING_H = 0.9;

/** pptxgenjs nhận hex KHÔNG có dấu "#", khác mọi theme khác trong repo */
const hex = (mau: string): string => mau.replace("#", "");

/**
 * Chữ có marker "**đậm**" -> mảng run cho pptxgenjs, cùng quy ước với
 * docx/xlsx. `breakLine` đặt ở run CUỐI của mỗi dòng để dòng sau xuống hàng
 * mới - đặt sai vị trí thì các dòng dính liền thành một đoạn.
 */
function boldRuns(
  text: string,
  base: Partial<PptxGenJSType.TextPropsOptions>,
  breakLineAtEnd: boolean,
): PptxGenJSType.TextProps[] {
  const parts = text.split(/\*\*([^*]+)\*\*/g).filter((s) => s.length > 0);
  const segments = parts.length > 0 ? parts : [""];
  return segments.map((part, index) => ({
    text: part,
    options: {
      ...base,
      bold: base.bold || index % 2 === 1,
      breakLine: index === segments.length - 1 ? breakLineAtEnd : false,
    },
  }));
}

/** Danh sách bullet -> 1 khối run duy nhất, mỗi item là 1 đoạn (paragraph) riêng */
function bulletRuns(items: string[], color: string): PptxGenJSType.TextProps[] {
  return items.flatMap((item, index) =>
    boldRuns(item, { fontFace: FONT_FACE, fontSize: 18, color, bullet: true }, index < items.length - 1),
  );
}

function addHeadingBar(slide: PptxGenJSType.Slide, heading: string, theme: PdfTheme): void {
  slide.addShape("rect", {
    x: 0,
    y: 0,
    w: SLIDE_W,
    h: HEADING_H,
    fill: { color: hex(theme.chinh) },
    line: { type: "none" },
  });
  slide.addText(heading.replaceAll("**", ""), {
    x: MARGIN,
    y: 0,
    w: CONTENT_W,
    h: HEADING_H,
    fontFace: FONT_FACE,
    fontSize: 26,
    bold: true,
    color: "FFFFFF",
    valign: "middle",
  });
}

function renderTitleSlide(
  pptx: PptxGenJSType,
  slide: Extract<PresentationSlide, { type: "title" }>,
  theme: PdfTheme,
): void {
  const s = pptx.addSlide();
  s.background = { color: hex(theme.chinh) };
  s.addText(slide.title.replaceAll("**", ""), {
    x: MARGIN,
    y: SLIDE_H / 2 - 1,
    w: CONTENT_W,
    h: 1.4,
    fontFace: FONT_FACE,
    fontSize: 40,
    bold: true,
    color: "FFFFFF",
    align: "center",
    valign: "middle",
  });
  if (slide.subtitle) {
    s.addText(slide.subtitle, {
      x: MARGIN,
      y: SLIDE_H / 2 + 0.5,
      w: CONTENT_W,
      h: 0.8,
      fontFace: FONT_FACE,
      fontSize: 20,
      color: "FFFFFF",
      align: "center",
      valign: "middle",
    });
  }
}

function renderBulletsSlide(
  pptx: PptxGenJSType,
  slide: Extract<PresentationSlide, { type: "bullets" }>,
  theme: PdfTheme,
): void {
  const s = pptx.addSlide();
  addHeadingBar(s, slide.heading, theme);
  s.addText(bulletRuns(slide.items, "262626"), {
    x: MARGIN,
    y: HEADING_H + 0.4,
    w: CONTENT_W,
    h: SLIDE_H - HEADING_H - 0.8,
    valign: "top",
    lineSpacingMultiple: 1.3,
  });
}

function renderTableSlide(
  pptx: PptxGenJSType,
  slide: Extract<PresentationSlide, { type: "table" }>,
  theme: PdfTheme,
): void {
  const s = pptx.addSlide();
  addHeadingBar(s, slide.heading, theme);

  const headerRow: PptxGenJSType.TableRow = slide.headers.map((h) => ({
    text: h,
    options: { fill: { color: hex(theme.chinh) }, color: "FFFFFF", bold: true },
  }));
  const dataRows: PptxGenJSType.TableRow[] = slide.rows.map((row, rowIndex) =>
    row.map((cell) => ({
      text: cell,
      options: rowIndex % 2 === 1 ? { fill: { color: hex(theme.nhat) } } : {},
    })),
  );

  // KHÔNG bật `autoPage`: bẫy đã dính thật (2026-09-17) - pptxgenjs dùng cơ
  // chế reflow-theo-từ để ước lượng chiều cao khi autoPage bật, và cơ chế đó
  // LEAK thẳng ra XML thật, tách văn bản có khoảng trắng ("Cột A") thành 2
  // <a:p> riêng trong CÙNG một ô (đo: "Cột A" -> "Cột " + "A" tách đoạn, dù
  // input chỉ là 1 chuỗi). Chấp nhận đánh đổi: bảng dài tự tràn ra ngoài slide
  // trong PowerPoint thay vì tự tách trang - `checkPresentationLimits` +
  // DOCUMENT_MAX_ROWS đã chặn số dòng, và slide vốn không phải trang A4.
  s.addTable([headerRow, ...dataRows], {
    x: MARGIN,
    y: HEADING_H + 0.3,
    w: CONTENT_W,
    fontFace: FONT_FACE,
    fontSize: 13,
    color: "262626",
    border: { type: "solid", color: hex(theme.vien), pt: 0.75 },
  });
}

function renderTwoContentSlide(
  pptx: PptxGenJSType,
  slide: Extract<PresentationSlide, { type: "two_content" }>,
  theme: PdfTheme,
): void {
  const s = pptx.addSlide();
  addHeadingBar(s, slide.heading, theme);

  const colW = (CONTENT_W - 0.4) / 2;
  const top = HEADING_H + 0.3;
  const colH = SLIDE_H - top - 0.4;

  const column = (
    x: number,
    title: string | undefined,
    items: string[],
  ): void => {
    let y = top;
    if (title) {
      s.addText(title, {
        x,
        y,
        w: colW,
        h: 0.5,
        fontFace: FONT_FACE,
        fontSize: 18,
        bold: true,
        color: hex(theme.chinh),
      });
      y += 0.55;
    }
    s.addText(bulletRuns(items, "262626"), {
      x,
      y,
      w: colW,
      h: colH - (y - top),
      valign: "top",
      lineSpacingMultiple: 1.25,
    });
  };

  column(MARGIN, slide.leftTitle, slide.left);
  column(MARGIN + colW + 0.4, slide.rightTitle, slide.right);
}

export type PptxMeta = { theme?: PdfThemeName };

export async function renderPptx(slides: PresentationSlide[], meta: PptxMeta = {}): Promise<Buffer> {
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  const theme = chonPdfTheme(meta.theme);

  for (const slide of slides) {
    switch (slide.type) {
      case "title":
        renderTitleSlide(pptx, slide, theme);
        break;
      case "bullets":
        renderBulletsSlide(pptx, slide, theme);
        break;
      case "table":
        renderTableSlide(pptx, slide, theme);
        break;
      case "two_content":
        renderTwoContentSlide(pptx, slide, theme);
        break;
    }
  }

  const data = await pptx.write({ outputType: "nodebuffer" });
  return Buffer.from(data as Uint8Array);
}
