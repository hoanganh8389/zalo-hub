// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 017.8 — tự kiểm Facebook cá nhân trên MỘT Cell trước / sau khi bật (chỉ đọc).
//   npx tsx scripts/fb-selfcheck.ts            (máy dev)      ·    docker exec <cell> node dist/scripts/fb-selfcheck.js   (VPS)
// Kiểm: cờ FB_PERSONAL_ENABLED, hai binary có mặt và trả lời `hello` đúng protocol, migration 064/065 đã chạy, tenant nào đã khai nhận
// Facebook (accepts_platforms), nick Facebook + trạng thái. Không gọi Facebook, không đọc cookie, không in nội dung tin.
// Mã thoát: 0 = sẵn sàng (hoặc cờ đang tắt đúng ý), 1 = có mục đỏ.
import fs from "node:fs";
import { env } from "../src/config/env.js";
import { FbRpcProcess } from "../src/facebook/fb-rpc-process.js";

type Muc = { ok: boolean | null; ten: string; ghi: string };
const kq: Muc[] = [];
const ghi = (ok: boolean | null, ten: string, g = "") => kq.push({ ok, ten, ghi: g });

async function hello(bin: string, can: string[]): Promise<string | null> {
  if (!fs.existsSync(bin)) return `không thấy file ${bin}`;
  const p = new FbRpcProcess({ bin, requireCapabilities: can, defaultTimeoutMs: 10_000 });
  try {
    const h = await p.start();
    return h.protocolVersion === 1 ? null : `protocol ${h.protocolVersion}`;
  } catch (e) {
    return (e as Error).message;
  } finally {
    await p.stop().catch(() => undefined);
  }
}

async function main(): Promise<void> {
  ghi(env.FB_PERSONAL_ENABLED ? true : null, "FB_PERSONAL_ENABLED", env.FB_PERSONAL_ENABLED ? `bật · trần ${env.FB_MAX_ACCOUNTS} nick trên cell` : "đang TẮT (mặc định) — Zalo không bị ảnh hưởng");
  const b1 = await hello(env.FB_BRIDGE_BIN, ["newClient", "connect", "connectE2EE", "events"]);
  ghi(b1 === null, "fbchat-bridge-e2ee", b1 ?? env.FB_BRIDGE_BIN);
  const b2 = await hello(env.FB_LOGIN_BIN, ["loginStart", "loginSubmit", "loginWait"]);
  ghi(b2 === null, "fbchat-login", b2 ?? env.FB_LOGIN_BIN);

  const { initDatabase, getDb, closeDatabase } = await import("../src/db/index.js");
  await initDatabase();
  try {
    const db = getDb();
    const mig = (await db.all<{ name: string }>("SELECT name FROM schema_migrations WHERE name IN ('064_fb_personal_platform', '065_fb_inbound_seen')")).map((r) => r.name);
    ghi(mig.length === 2, "migration 064 + 065", mig.join(", ") || "chưa chạy");
    const tenants = await db.all<{ key_id: number; accepts_platforms: string }>("SELECT key_id, accepts_platforms FROM tenants WHERE status = 'active'");
    const nhan = tenants.filter((t) => String(t.accepts_platforms ?? "").split(",").includes("facebook_personal")).map((t) => t.key_id);
    ghi(nhan.length > 0 ? true : null, "tenant khai nhận Facebook", nhan.length ? `key ${nhan.join(", ")}` : "chưa có site nào gửi config_bundle 1.3 accepts_platforms (cần Zalo Brain mới + Hub báo gói có Facebook)");
    const fb = await db.all<{ id: string; tenant_id: number; status: string; fb_uid: string }>("SELECT id, tenant_id, status, fb_uid FROM accounts WHERE platform = 'facebook_personal' ORDER BY id");
    ghi(null, "nick Facebook", fb.length ? fb.map((a) => `${a.id} (key ${a.tenant_id}) ${a.status}${a.fb_uid ? " · đã đăng nhập" : ""}`).join("; ") : "chưa có");
    const zalo = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM accounts WHERE platform <> 'facebook_personal' AND status = 'connected'");
    ghi(null, "số Zalo đang kết nối", String(zalo?.n ?? 0));
  } finally {
    await closeDatabase();
  }

  for (const m of kq) console.log(`${m.ok === true ? "✔" : m.ok === false ? "✖" : "·"} ${m.ten}: ${m.ghi}`);
  const do_ = kq.filter((m) => m.ok === false);
  // Cờ tắt mà binary thiếu: không đỏ (image cũ vẫn chạy Zalo bình thường)
  const thatDo = env.FB_PERSONAL_ENABLED ? do_ : do_.filter((m) => m.ten.startsWith("migration"));
  console.log(thatDo.length ? `\n✖ ${thatDo.length} mục chưa sẵn sàng` : "\n✔ sẵn sàng");
  process.exit(thatDo.length ? 1 : 0);
}

main().catch((e) => { console.error((e as Error).message); process.exit(1); });
