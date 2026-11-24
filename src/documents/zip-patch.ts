/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-17 11:17 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT2 — new file: sửa MỘT SỐ entry của file zip (.docx) và giữ nguyên mọi entry còn lại.

import zlib from "node:zlib";

/**
 * PHASE-0.120 doc 70 D120-21 - soạn hợp đồng bằng cách thay chữ NGAY TRONG file .docx gốc để giữ nguyên định dạng (font, quốc hiệu, bảng, chữ ký). `docx` chỉ TẠO file mới,
 * `mammoth` chỉ ĐỌC; không thư viện nào đang có sửa được file có sẵn, và thêm `jszip` làm đổi package.json + lockfile của cả cell. `shared/read-zip-entry.ts` đã đọc zip bằng
 * `node:zlib` - file này thêm đường GHI cùng cách, ~100 dòng, không phụ thuộc mới.
 *
 * Hành vi:
 *   - đọc theo CENTRAL DIRECTORY (kích thước thật; local header có thể để 0 khi có data descriptor);
 *   - entry không được sửa: chép NGUYÊN byte đã nén (không giải nén/nén lại ⇒ không đổi dù một bit);
 *   - entry được sửa: giải nén → hàm biến đổi → nén lại; nếu kết quả y hệt thì cũng chép nguyên;
 *   - ghi lại local header với kích thước thật (bỏ cờ data descriptor), giữ thứ tự entry, tên UTF-8, thời gian, thuộc tính;
 *   - KHÔNG hỗ trợ zip64 / file mã hoá / nhiều đĩa: ném lỗi rõ ràng (docx hợp đồng không thuộc loại đó).
 */

const EOCD_SIGNATURE = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const FLAG_ENCRYPTED = 0x0001;
const FLAG_DATA_DESCRIPTOR = 0x0008;

type ZipEntry = {
  nameBuf: Buffer;
  name: string;
  flags: number;
  method: number;
  time: number;
  date: number;
  crc: number;
  compSize: number;
  size: number;
  versionMadeBy: number;
  intAttr: number;
  extAttr: number;
  /** byte đã nén đúng như trong file */
  data: Buffer;
};

let crcTable: Uint32Array | null = null;
export function crc32(buf: Buffer): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = crcTable[(crc ^ buf[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function readZipEntries(buf: Buffer): ZipEntry[] {
  const eocd = buf.lastIndexOf(EOCD_SIGNATURE);
  if (eocd < 0) throw new Error("Không phải file zip hợp lệ (thiếu End Of Central Directory)");
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || off === 0xffffffff) throw new Error("File zip64 chưa hỗ trợ");
  const out: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(off) !== CENTRAL_SIG) throw new Error("Central directory hỏng");
    const flags = buf.readUInt16LE(off + 8);
    const compSize = buf.readUInt32LE(off + 20);
    const size = buf.readUInt32LE(off + 24);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOffset = buf.readUInt32LE(off + 42);
    if (flags & FLAG_ENCRYPTED) throw new Error("File zip đã mã hoá, chưa hỗ trợ");
    if (compSize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff) throw new Error("File zip64 chưa hỗ trợ");
    if (buf.readUInt32LE(localOffset) !== LOCAL_SIG) throw new Error("Local header hỏng");
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + lNameLen + lExtraLen;
    const nameBuf = Buffer.from(buf.subarray(off + 46, off + 46 + nameLen));
    out.push({
      nameBuf,
      name: nameBuf.toString("utf-8"),
      flags,
      method: buf.readUInt16LE(off + 10),
      time: buf.readUInt16LE(off + 12),
      date: buf.readUInt16LE(off + 14),
      crc: buf.readUInt32LE(off + 16),
      compSize,
      size,
      versionMadeBy: buf.readUInt16LE(off + 4),
      intAttr: buf.readUInt16LE(off + 36),
      extAttr: buf.readUInt32LE(off + 38),
      data: Buffer.from(buf.subarray(start, start + compSize)),
    });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

const inflate = (e: ZipEntry): Buffer => (e.method === 0 ? e.data : zlib.inflateRawSync(e.data));

function serialize(entries: ZipEntry[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const flags = e.flags & ~FLAG_DATA_DESCRIPTOR;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL_SIG, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(e.method, 8);
    local.writeUInt16LE(e.time, 10);
    local.writeUInt16LE(e.date, 12);
    local.writeUInt32LE(e.crc, 14);
    local.writeUInt32LE(e.compSize, 18);
    local.writeUInt32LE(e.size, 22);
    local.writeUInt16LE(e.nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, e.nameBuf, e.data);

    const c = Buffer.alloc(46);
    c.writeUInt32LE(CENTRAL_SIG, 0);
    c.writeUInt16LE(e.versionMadeBy, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(flags, 8);
    c.writeUInt16LE(e.method, 10);
    c.writeUInt16LE(e.time, 12);
    c.writeUInt16LE(e.date, 14);
    c.writeUInt32LE(e.crc, 16);
    c.writeUInt32LE(e.compSize, 20);
    c.writeUInt32LE(e.size, 24);
    c.writeUInt16LE(e.nameBuf.length, 28);
    c.writeUInt16LE(0, 30);
    c.writeUInt16LE(0, 32);
    c.writeUInt16LE(0, 34);
    c.writeUInt16LE(e.intAttr, 36);
    c.writeUInt32LE(e.extAttr, 38);
    c.writeUInt32LE(offset, 42);
    central.push(c, e.nameBuf);
    offset += 30 + e.nameBuf.length + e.data.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, eocd]);
}

/**
 * Sửa các entry mà `shouldPatch(name)` chọn. `transform` nhận nội dung đã giải nén và trả nội dung mới.
 * @returns file mới + tên các entry THỰC SỰ đổi nội dung
 */
export function patchZip(buf: Buffer, shouldPatch: (name: string) => boolean, transform: (name: string, raw: Buffer) => Buffer): { data: Buffer; changed: string[] } {
  const entries = readZipEntries(buf);
  const changed: string[] = [];
  const next = entries.map((e) => {
    if (e.name.endsWith("/") || !shouldPatch(e.name)) return e;
    const raw = inflate(e);
    const out = transform(e.name, raw);
    if (out.equals(raw)) return e;
    changed.push(e.name);
    const deflated = zlib.deflateRawSync(out, { level: 6 });
    return { ...e, method: 8, crc: crc32(out), compSize: deflated.length, size: out.length, data: deflated };
  });
  return { data: serialize(next), changed };
}
