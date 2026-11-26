// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 D017-3 — cookie, mật khẩu, mã, token Facebook không bao giờ vào log.
// Dùng cho mọi dòng stderr của bridge và mọi object trước khi ghi log / bằng chứng spike.

const KHOA_BI_MAT = new Set([
  "cookies", "cookie", "password", "pass", "code", "approvals_code", "twofactor_code",
  "access_token", "accesstoken", "token", "xs", "c_user", "fr", "datr", "sb", "nativesession",
  "devicedata", "authorization",
]);

const MAU_TRONG_CHU: RegExp[] = [
  /\b(xs|c_user|fr|datr|sb|access_token|password)=([^;\s&"']+)/gi,
  /"(xs|c_user|fr|datr|sb|access_token|accessToken|password|deviceData)"\s*:\s*"[^"]*"/g,
  /\bEAA[A-Za-z0-9]{20,}\b/g, // token Graph / Messenger Lite
];

/** Che một dòng chữ (stderr của bridge). Tuyến tính: mỗi mẫu một lượt, không lượng từ lồng nhau. */
export function cheDong(line: string): string {
  let s = line;
  s = s.replace(MAU_TRONG_CHU[0]!, (_m, k: string) => `${k}=***`);
  s = s.replace(MAU_TRONG_CHU[1]!, (_m, k: string) => `"${k}":"***"`);
  s = s.replace(MAU_TRONG_CHU[2]!, "EAA***");
  return s;
}

/** Che sâu một giá trị JSON: khoá bí mật thành "***", giữ nguyên hình dạng còn lại. */
export function cheGiaTri(v: unknown, sau = 0): unknown {
  if (sau > 8 || v === null || typeof v !== "object") {
    return typeof v === "string" ? cheDong(v) : v;
  }
  if (Array.isArray(v)) return v.map((x) => cheGiaTri(x, sau + 1));
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    out[k] = KHOA_BI_MAT.has(k.toLowerCase()) ? "***" : cheGiaTri(x, sau + 1);
  }
  return out;
}
