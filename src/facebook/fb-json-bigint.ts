// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 — bridge Go gửi threadId / senderId dạng int64. JSON.parse của JS
// làm tròn số > 2^53 (id thread nhóm Facebook vượt mức này) ⇒ đọc số nguyên ≥ 16 chữ số thành CHUỖI; khi gửi đi,
// giá trị `bigint` được ghi lại thành số JSON trần để Go nhận đúng int64.

/** Bọc số nguyên dài (ngoài chuỗi JSON) bằng dấu nháy. Quét tuyến tính, biết đang trong chuỗi hay không. */
export function soDaiThanhChuoi(line: string): string {
  let out = "";
  let i = 0;
  let trongChuoi = false;
  while (i < line.length) {
    const c = line[i]!;
    if (trongChuoi) {
      out += c;
      if (c === "\\") { out += line[i + 1] ?? ""; i += 2; continue; }
      if (c === '"') trongChuoi = false;
      i++;
      continue;
    }
    if (c === '"') { trongChuoi = true; out += c; i++; continue; }
    if (c === "-" || (c >= "0" && c <= "9")) {
      let j = i + 1;
      while (j < line.length && line[j]! >= "0" && line[j]! <= "9") j++;
      const so = line.slice(i, j);
      const ke = line[j];
      const nguyen = ke !== "." && ke !== "e" && ke !== "E";
      out += nguyen && so.replace("-", "").length >= 16 ? `"${so}"` : so;
      i = j;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

export function docJson<T = unknown>(line: string): T {
  return JSON.parse(soDaiThanhChuoi(line)) as T;
}

const DAU = "\u0000BIG:";

/** JSON.stringify, nhưng `bigint` ra số trần (int64 cho Go). */
export function ghiJson(v: unknown): string {
  const s = JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${DAU}${x.toString()}` : x));
  return s.replace(/"\\u0000BIG:(-?\d+)"/g, "$1");
}
