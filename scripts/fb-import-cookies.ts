// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 — QUẢN TRỊ CELL nạp cookie Facebook của một nick (Q017-2 phương án A), chạy TRONG container Cell.
// Dùng khi chạy thử / khi đăng nhập mật khẩu bị Facebook chặn: lấy cookie từ trình duyệt đã đăng nhập nick đó, bỏ qua form đăng nhập.
// KHÔNG phải đường cho người dùng Open CRM (họ dùng email + mật khẩu, Q017-2 = B). Cookie đi stdin ⇒ không vào lịch sử lệnh / tham số tiến trình.
//
//   docker compose exec -T cell node dist/scripts/fb-import-cookies.js <account_id>  < cookies.json   (rồi xoá cookies.json)
//   cookies.json: {"c_user":"…","xs":"…","fr":"…","datr":"…"}   (trình duyệt → F12 → Application → Cookies → https://www.facebook.com)
// Xong: `docker compose restart cell` ⇒ Cell nối Messenger bằng phiên này lúc khởi động.
import { saveFbSession } from "../src/facebook/fb-session-store.js";

async function docStdin(): Promise<string> {
  const parts: Buffer[] = [];
  for await (const c of process.stdin) parts.push(c as Buffer);
  return Buffer.concat(parts).toString("utf8");
}

async function main(): Promise<void> {
  const accountId = process.argv[2] ?? "";
  if (!accountId) throw new Error("dùng: fb-import-cookies <account_id>  < cookies.json");
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(await docStdin()) as Record<string, unknown>; } catch { throw new Error("stdin không phải JSON {c_user, xs, fr, datr}"); }
  const cookies: Record<string, string> = {};
  for (const k of ["c_user", "xs", "fr", "datr", "sb"]) if (typeof raw[k] === "string" && raw[k]) cookies[k] = String(raw[k]).trim();
  const thieu = ["c_user", "xs"].filter((k) => !cookies[k]);
  if (thieu.length) throw new Error(`thiếu cookie bắt buộc: ${thieu.join(", ")}`);
  if (!/^\d{5,20}$/.test(cookies.c_user!)) throw new Error("c_user phải là uid số");

  const { initDatabase, closeDatabase } = await import("../src/db/index.js");
  await initDatabase();
  try {
    const { getAccount, listAccounts, updateAccount } = await import("../src/config/account-store.js");
    const acc = await getAccount(accountId);
    if (!acc || acc.platform !== "facebook_personal") throw new Error(`"${accountId}" không phải nick Facebook trên Cell này`);
    if ((await listAccounts()).some((a) => a.id !== accountId && a.fbUid === cookies.c_user)) throw new Error("uid này đã gắn với nick khác trên Cell");
    saveFbSession(accountId, { uid: cookies.c_user!, cookies, savedAt: new Date().toISOString() });
    await updateAccount(accountId, { fbUid: cookies.c_user!, enabled: true });
    console.log(`✔ đã lưu phiên (mã hoá) cho ${accountId} · uid ${cookies.c_user} · cookie: ${Object.keys(cookies).join(", ")}`);
    console.log("→ khởi động lại Cell để nối Messenger: docker compose restart cell");
  } finally {
    await closeDatabase();
  }
}

main().catch((e) => { console.error(`✖ ${(e as Error).message}`); process.exit(1); });
