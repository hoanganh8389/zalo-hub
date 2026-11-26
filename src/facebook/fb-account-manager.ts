// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z4 — vòng đời nick Facebook cá nhân trên Cell: một tiến trình bridge
// cho một nick (D017-2), map riêng với Zalo (account-manager.ts không biết tới file này). Bridge chết ⇒ dựng lại có backoff;
// checkpoint / hết phiên ⇒ dừng hẳn, không thử lại. Lỗi ở đây không bao giờ chặn Zalo.
// @axis twin-agent-axis@1 seam fb-account-manager
import type { FbBridgeEvent } from "./fb-rpc-process.js";
import { choTruocKhiDungLai, quyetDinh, quyetDinhTuLoiRpc, type FbDecision, type FbFailure } from "./fb-failure-policy.js";
import { macDinhFbDeps, type FbBridgeLike, type FbManagerDeps } from "./fb-manager-deps.js";

export type FbInboundHandler = (accountId: string, e: FbBridgeEvent) => void;

interface Running {
  bridge: FbBridgeLike | null;
  stopped: boolean;
  connected: boolean;
  e2eeReady: boolean;
  restarts: number;
  lastError: string | null;
  lastReceivedAt: string | null;
  lastSentAt: string | null;
  timer: ReturnType<typeof setTimeout> | null;
  /** Số sự kiện theo loại + kết quả xử lý tin vào (chỉ đếm, không nội dung) — đọc ở /wp/diagnostics khi chạy thử */
  counts: Record<string, number>;
}

const running = new Map<string, Running>();
let deps: FbManagerDeps = macDinhFbDeps;
// [2026-11-26 10:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 W4b-2 — module này KHÔNG còn biết đường tin vào nào (trước đây import động fb-inbound.js ⇒ kéo hub-sink + agent vào máy kết nối gọn).
// Cell đăng ký handler ở fb-cell-wiring.ts; máy kết nối gọn đăng ký ở connector/fb.ts. Chưa đăng ký ⇒ chỉ đếm, không phát (không mất âm thầm: counts["inbound.unwired"]).
let onInbound: FbInboundHandler = (id) => dem(id, "inbound.unwired");

/** Đếm theo nick cho /wp/diagnostics (chỉ đếm, không nội dung) — nơi đăng ký handler dùng để ghi kết quả xử lý tin vào. */
export function dem(id: string, k: string): void {
  const r = running.get(id);
  if (r) r.counts[k] = (r.counts[k] ?? 0) + 1;
}

/** Test tiêm phụ thuộc giả. */
export function setFbManagerDeps(d: Partial<FbManagerDeps>): void { deps = { ...macDinhFbDeps, ...d }; }
/** 017.5 đăng ký đường tin vào (parser → inbound_forward). */
export function setFbInboundHandler(h: FbInboundHandler): void { onInbound = h; }

const TIN = new Set(["message", "e2eeMessage", "messageEdit", "messageUnsend", "reaction", "e2eeReaction", "readReceipt", "e2eeReceipt"]);

function xuLySuKien(id: string, r: Running, e: FbBridgeEvent): void {
  r.counts[`event.${e.type}`] = (r.counts[`event.${e.type}`] ?? 0) + 1;
  if (e.type === "deviceDataChanged") {
    const d = (e.data as { deviceData?: string } | undefined)?.deviceData;
    if (d) deps.saveDevice(id, d);
    return;
  }
  if (e.type === "ready" || e.type === "reconnected") { r.connected = true; return; }
  if (e.type === "disconnected") { void apDung(id, r, quyetDinh((e.data ?? {}) as FbFailure)); return; }
  if (TIN.has(e.type)) {
    r.lastReceivedAt = deps.now();
    try { onInbound(id, e); } catch (err) { deps.log("warn", id, `xử lý tin vào lỗi: ${(err as Error).message}`); }
  }
}

async function apDung(id: string, r: Running, d: FbDecision): Promise<void> {
  r.lastError = d.reason;
  if (d.action === "wait") { r.connected = false; return; }
  if (d.action === "e2ee_off") { r.e2eeReady = false; return; }
  if (d.action === "stop") {
    await dungHan(id, r, d.status, d.dropSession);
    return;
  }
  // restart: giết bridge hiện tại; onExit sẽ hẹn dựng lại
  r.connected = false;
  r.bridge?.kill();
}

async function dungHan(id: string, r: Running, status: "auth_required" | "checkpoint" | "degraded", dropSession: boolean): Promise<void> {
  r.stopped = true;
  r.connected = false;
  if (r.timer) clearTimeout(r.timer);
  if (dropSession) deps.deleteSession(id);
  await r.bridge?.stop().catch(() => undefined);
  r.bridge = null;
  await deps.setStatus(id, status);
  deps.log("warn", id, `dừng nick Facebook: ${status} (${r.lastError ?? ""})`);
}

async function chay(id: string, r: Running): Promise<void> {
  const ss = deps.loadSession(id);
  if (!ss) { await dungHan(id, r, "auth_required", false); return; }
  const bridge = deps.spawnBridge(id, (e) => xuLySuKien(id, r, e), () => henDungLai(id, r));
  r.bridge = bridge;
  await bridge.start();
  await bridge.call("newClient", { cookies: ss.cookies, platform: "facebook", deviceData: deps.loadDevice(id) ?? "new", logLevel: "error" }); // error: log warn của bridge chứa dữ liệu đồng bộ (tên thread, snippet) // "new": thiết bị E2EE mới trong bộ nhớ, trạng thái về qua deviceDataChanged (bản vá 0001 của bizcity-fb-bridge)
  try {
    await bridge.call("connect", undefined, 120_000);
  } catch (err) {
    const e = err as { code?: string; retryable?: boolean; message: string };
    const d = quyetDinhTuLoiRpc(e.code, e.retryable, false);
    await apDung(id, r, d.action === "wait" ? { action: "restart", reason: e.message } : d);
    return;
  }
  r.connected = true;
  r.restarts = 0;
  await deps.setStatus(id, "connected");
  try {
    await bridge.call("connectE2EE", undefined, 120_000);
    r.e2eeReady = true;
  } catch (err) {
    // E2EE hỏng không làm hỏng tin thường (S2 sẽ đo); chỉ đánh dấu
    r.e2eeReady = false;
    r.lastError = `E2EE: ${(err as Error).message}`;
  }
}

function henDungLai(id: string, r: Running): void {
  r.bridge = null;
  r.connected = false;
  if (r.stopped || running.get(id) !== r) return;
  r.restarts++;
  const ms = choTruocKhiDungLai(r.restarts);
  deps.log("info", id, `bridge thoát — dựng lại sau ${ms} ms (lần ${r.restarts})`);
  r.timer = setTimeout(() => {
    r.timer = null;
    chay(id, r).catch((err) => { r.lastError = (err as Error).message; r.bridge?.kill(); });
  }, ms);
}

/** Khởi động một nick FB đã có phiên. Lỗi khởi động ⇒ ném (route báo lại), nhưng vòng dựng lại vẫn giữ. */
export async function startFbAccount(id: string): Promise<void> {
  const acc = await deps.getAccount(id);
  if (!acc || acc.platform !== "facebook_personal") throw new Error(`"${id}" không phải nick Facebook`);
  if (!deps.enabled()) throw new Error("Cell chưa bật Facebook cá nhân");
  await stopFbAccount(id);
  const r: Running = { bridge: null, stopped: false, connected: false, e2eeReady: false, restarts: 0, lastError: null, lastReceivedAt: null, lastSentAt: null, timer: null, counts: {} };
  running.set(id, r);
  await chay(id, r);
}

export async function stopFbAccount(id: string): Promise<void> {
  const r = running.get(id);
  if (!r) return;
  r.stopped = true;
  if (r.timer) clearTimeout(r.timer);
  running.delete(id);
  await r.bridge?.call("disconnect", undefined, 5000).catch(() => undefined);
  await r.bridge?.stop().catch(() => undefined);
}

/** Gọi lúc Cell khởi động, SAU Zalo. Từng nick lỗi riêng, không ném. */
export async function startAllFbAccounts(): Promise<void> {
  if (!deps.enabled()) return;
  for (const acc of await deps.listFbAccounts()) {
    if (!acc.enabled || acc.status === "checkpoint" || !deps.loadSession(acc.id)) continue;
    await startFbAccount(acc.id).catch((err) => deps.log("error", acc.id, `không khởi động được: ${(err as Error).message}`));
  }
}

export async function stopAllFbAccounts(): Promise<void> {
  await Promise.all([...running.keys()].map((id) => stopFbAccount(id)));
}

/** Lệnh tới bridge của một nick (017.6 tin ra). Nick không chạy ⇒ ném. */
export async function fbCall<T = unknown>(id: string, method: string, params?: unknown, timeoutMs?: number): Promise<T> {
  const r = running.get(id);
  if (!r?.bridge || !r.connected) throw new Error("nick Facebook chưa kết nối");
  const out = await r.bridge.call<T>(method, params, timeoutMs);
  if (method.startsWith("send")) r.lastSentAt = deps.now();
  return out;
}

export function isFbAccountRunning(id: string): boolean {
  return running.get(id)?.connected === true;
}

/** Z9 — không cookie, không nội dung tin. */
export function fbDiagnostics(id: string) {
  const r = running.get(id);
  if (!r) return null;
  return { pid: r.bridge?.pid ?? null, connected: r.connected, e2ee_ready: r.e2eeReady, restarts: r.restarts, last_error: r.lastError, last_received_at: r.lastReceivedAt, last_sent_at: r.lastSentAt, counts: { ...r.counts } };
}
