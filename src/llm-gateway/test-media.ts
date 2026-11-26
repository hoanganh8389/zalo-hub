/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-11-26 Johnny Chu - Chu Hoàng Anh] Dữ liệu thử cho nút "Thử" của từng mục đích: ảnh PNG chứa dãy số (để kiểm model ĐỌC được ảnh chứ không chỉ nhận ảnh) và file WAV im lặng
// (để kiểm STT chạy được: endpoint + model + khoá). Thuần: không phụ thuộc font hay thư viện ảnh (chỉ zlib của Node).
import { crc32, deflateSync } from "node:zlib";

/** Chữ số 3 x 5 điểm ảnh, mỗi dòng 3 bit (bit cao = cột trái) */
const DIGITS: Record<string, readonly number[]> = {
  "0": [7, 5, 5, 5, 7],
  "1": [2, 6, 2, 2, 7],
  "2": [7, 1, 7, 4, 7],
  "3": [7, 1, 7, 1, 7],
  "4": [5, 5, 7, 1, 1],
  "5": [7, 4, 7, 1, 7],
  "6": [7, 4, 7, 5, 7],
  "7": [7, 1, 1, 1, 1],
  "8": [7, 5, 7, 5, 7],
  "9": [7, 5, 7, 1, 7],
};

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}

/** PNG xám 8 bit: chữ số đen trên nền trắng, mỗi điểm ảnh gốc phóng `scale` lần. Chỉ nhận chữ số. */
export function makeDigitsPng(text: string, scale = 8, margin = 8): Buffer {
  const chars = [...text].filter((c) => c in DIGITS);
  if (chars.length === 0) throw new Error("makeDigitsPng: cần ít nhất một chữ số");
  const cols = chars.length * 3 + (chars.length - 1);
  const w = margin * 2 + cols * scale;
  const h = margin * 2 + 5 * scale;
  const rows: Buffer[] = [];
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(1 + w, 255); // byte đầu = filter 0, còn lại trắng
    row[0] = 0;
    const gy = Math.floor((y - margin) / scale);
    if (gy >= 0 && gy < 5) {
      chars.forEach((c, i) => {
        const bits = DIGITS[c]![gy]!;
        for (let gx = 0; gx < 3; gx++) {
          if (!(bits & (4 >> gx))) continue;
          const x0 = margin + (i * 4 + gx) * scale;
          for (let x = x0; x < x0 + scale; x++) row[1 + x] = 0;
        }
      });
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // grayscale
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

/** WAV PCM 16 bit mono im lặng */
export function makeSilentWav(seconds = 1, sampleRate = 16000): Buffer {
  const samples = Math.round(seconds * sampleRate);
  const data = Buffer.alloc(samples * 2);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0, "ascii");
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVE", 8, "ascii");
  h.write("fmt ", 12, "ascii");
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // mono
  h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(sampleRate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36, "ascii");
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}
