// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z7 (Q017-2 = B) — lượt đăng nhập Facebook đang mở, theo nick, trong BỘ NHỚ.
// Một nick một lượt; quá 10 phút không ai động tới thì huỷ (tiến trình fbchat-login bị đóng, mật khẩu không còn ở đâu).
// Đăng nhập xong: lưu phiên mã hoá (Z2), ghi fb_uid, khởi động nick (Z4). Không bao giờ trả cookie ra ngoài.
// @axis twin-agent-axis@1 seam fb-login-registry
import { FbLoginFlow, type FbLoginView } from "./fb-login-flow.js";

export interface FbLoginDeps {
  newFlow(): FbLoginFlow;
  /** uid này đã thuộc nick KHÁC (kể cả tenant khác)? — một nick Facebook không sống ở hai nơi */
  uidTaken(uid: string, accountId: string): Promise<boolean>;
  onSuccess(accountId: string, done: NonNullable<FbLoginFlow["result"]>): Promise<void>;
  now(): number;
}

interface Turn { flow: FbLoginFlow; view: FbLoginView; touchedAt: number }

const TTL_MS = 10 * 60_000;
const turns = new Map<string, Turn>();
let deps: FbLoginDeps | null = null;

export function setFbLoginDeps(d: FbLoginDeps): void { deps = d; }

function d(): FbLoginDeps {
  if (!deps) throw new Error("fb-login chưa cấu hình");
  return deps;
}

function donHetHan(): void {
  const now = d().now();
  for (const [id, t] of turns) {
    if (now - t.touchedAt > TTL_MS) { void t.flow.cancel(); turns.delete(id); }
  }
}

async function ket(accountId: string, t: Turn, v: FbLoginView): Promise<FbLoginView> {
  t.view = v;
  t.touchedAt = d().now();
  if (v.status === "success" && t.flow.result) {
    const done = t.flow.result;
    turns.delete(accountId);
    if (await d().uidTaken(done.uid, accountId)) {
      return { status: "error", message: "Nick Facebook này đã được nối ở nơi khác. Gỡ ở đó trước rồi đăng nhập lại." };
    }
    await d().onSuccess(accountId, done);
    return { status: "success", uid: done.uid };
  }
  if (v.status === "checkpoint" || v.status === "error") {
    turns.delete(accountId);
    ghiHong(accountId);
  }
  return v;
}

/**
 * [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 — hãm thử lại (chạy thật 2026-11-24: 3 lượt trong ~30 phút ⇒ Facebook huỷ phiên trước bước 2FA).
 * Mỗi lượt mới là một "thiết bị" lạ với Facebook ⇒ thử dồn dập dễ bị giữ tài khoản. Hỏng HONG_TOI_DA lần trong CUA_SO_MS ⇒ chặn lượt mới tới hết cửa sổ.
 */
const CUA_SO_MS = 30 * 60_000;
const HONG_TOI_DA = 2;
const hong = new Map<string, number[]>();
function ghiHong(accountId: string): void {
  const now = d().now();
  hong.set(accountId, [...(hong.get(accountId) ?? []).filter((t) => now - t < CUA_SO_MS), now]);
}
/** ms còn phải chờ trước khi được bắt đầu lượt mới; 0 = được. */
export function fbLoginCooldownMs(accountId: string): number {
  const now = d().now();
  const ds = (hong.get(accountId) ?? []).filter((t) => now - t < CUA_SO_MS);
  return ds.length >= HONG_TOI_DA ? CUA_SO_MS - (now - ds[ds.length - HONG_TOI_DA]!) : 0;
}

/** Bắt đầu lượt mới (huỷ lượt cũ nếu có). `cred` dùng xong là bỏ, không giữ trong map. */
export async function startFbLogin(accountId: string, cred: { identifier: string; password: string }): Promise<FbLoginView> {
  donHetHan();
  const cho = fbLoginCooldownMs(accountId);
  if (cho > 0) {
    const phut = Math.ceil(cho / 60_000);
    return { status: "error", message: `Nick này vừa đăng nhập hỏng ${HONG_TOI_DA} lần — thử dồn dập dễ bị Facebook giữ tài khoản. Đợi khoảng ${phut} phút rồi thử lại.` };
  }
  await cancelFbLogin(accountId);
  const t: Turn = { flow: d().newFlow(), view: { status: "waiting_approval" }, touchedAt: d().now() };
  turns.set(accountId, t);
  return ket(accountId, t, await t.flow.start(cred));
}

export async function submitFbLogin(accountId: string, input: Record<string, string>): Promise<FbLoginView> {
  donHetHan();
  const t = turns.get(accountId);
  if (!t) return { status: "error", message: "Không có lượt đăng nhập đang mở — bắt đầu lại." };
  return ket(accountId, t, await t.flow.submit(input));
}

export async function waitFbLogin(accountId: string): Promise<FbLoginView> {
  donHetHan();
  const t = turns.get(accountId);
  if (!t) return { status: "error", message: "Không có lượt đăng nhập đang mở — bắt đầu lại." };
  return ket(accountId, t, await t.flow.wait());
}

export async function cancelFbLogin(accountId: string): Promise<void> {
  const t = turns.get(accountId);
  turns.delete(accountId);
  await t?.flow.cancel();
}

/** Trạng thái lượt gần nhất — không gọi Facebook, không có bí mật. null = không có lượt nào. */
export function fbLoginStatus(accountId: string): FbLoginView | null {
  donHetHan();
  return turns.get(accountId)?.view ?? null;
}
