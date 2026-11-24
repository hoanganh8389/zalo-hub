// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z4 — vòng đời nick Facebook với bridge GIẢ trong bộ nhớ (không binary, không DB).
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import type { AccountConfig, AccountStatus } from "../config/account-store.js";
import type { FbBridgeEvent } from "./fb-rpc-process.js";
import { choTruocKhiDungLai, quyetDinh } from "./fb-failure-policy.js";
import {
  fbCall, fbDiagnostics, isFbAccountRunning, setFbInboundHandler, setFbManagerDeps, startAllFbAccounts, startFbAccount, stopFbAccount,
} from "./fb-account-manager.js";
import type { FbBridgeLike } from "./fb-manager-deps.js";

type Hook = { onEvent: (e: FbBridgeEvent) => void; onExit: () => void };
const acc = (id: string, extra: Partial<AccountConfig> = {}) => ({ id, platform: "facebook_personal", enabled: true, status: "auth_required", ...extra }) as AccountConfig;

let statuses: [string, AccountStatus][];
let calls: string[];
let hooks: Hook[];
let device: Record<string, string>;
let session: Record<string, boolean>;
let failConnect: { code: string; retryable?: boolean } | null;

function fakeBridge(h: Hook): FbBridgeLike {
  hooks.push(h);
  return {
    pid: 4242,
    start: async () => ({ protocolVersion: 1 }),
    call: async <T>(method: string, params?: unknown) => {
      calls.push(method + (method === "newClient" ? `:${(params as { deviceData?: string }).deviceData ?? "-"}` : ""));
      if (method === "connect" && failConnect) throw Object.assign(new Error("connect lỗi"), failConnect);
      return {} as T;
    },
    stop: async () => undefined,
    kill: () => h.onExit(),
  };
}

beforeEach(async () => {
  statuses = []; calls = []; hooks = []; device = {}; session = { fb1: true, fb2: true }; failConnect = null;
  await stopFbAccount("fb1"); await stopFbAccount("fb2");
  setFbManagerDeps({
    enabled: () => true,
    spawnBridge: (_id, onEvent, onExit) => fakeBridge({ onEvent, onExit }),
    getAccount: async (id) => (id.startsWith("fb") ? acc(id) : ({ id, platform: "zalo_personal" } as AccountConfig)),
    listFbAccounts: async () => [acc("fb1"), acc("fb2", { status: "checkpoint" })],
    setStatus: async (id, s) => { statuses.push([id, s]); },
    loadSession: (id) => (session[id] ? { uid: "100001", cookies: { c_user: "100001", xs: "x" }, savedAt: "" } : null),
    deleteSession: (id) => { session[id] = false; },
    loadDevice: (id) => device[id] ?? null,
    saveDevice: (id, d) => { device[id] = d; },
    log: () => undefined,
  });
});

describe("fb-account-manager", () => {
  it("khởi động: newClient (kèm thiết bị đã lưu) → connect → connectE2EE, trạng thái connected", async () => {
    device.fb1 = "DEV1";
    await startFbAccount("fb1");
    assert.deepEqual(calls, ["newClient:DEV1", "connect", "connectE2EE"]);
    assert.deepEqual(statuses, [["fb1", "connected"]]);
    assert.equal(isFbAccountRunning("fb1"), true);
    assert.equal(fbDiagnostics("fb1")?.e2ee_ready, true);
  });

  it("deviceDataChanged ⇒ lưu thiết bị (mã hoá ở store); tin vào ⇒ gọi handler, ghi last_received_at", async () => {
    const got: string[] = [];
    setFbInboundHandler((id, e) => got.push(`${id}:${e.type}`));
    await startFbAccount("fb1");
    hooks[0]!.onEvent({ type: "deviceDataChanged", data: { deviceData: "DEV2" } });
    hooks[0]!.onEvent({ type: "message", data: { id: "m1" } });
    hooks[0]!.onEvent({ type: "presence", data: {} });
    assert.equal(device.fb1, "DEV2");
    assert.deepEqual(got, ["fb1:message"]);
    assert.ok(fbDiagnostics("fb1")?.last_received_at);
  });

  it("checkpoint ⇒ dừng hẳn, bỏ phiên, không dựng lại", async () => {
    await startFbAccount("fb1");
    hooks[0]!.onEvent({ type: "disconnected", data: { failureCode: "checkpoint_required", permanent: true } });
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(statuses.at(-1), ["fb1", "checkpoint"]);
    assert.equal(session.fb1, false);
    assert.equal(hooks.length, 1, "không spawn lại");
    await assert.rejects(fbCall("fb1", "sendMessage", {}), /chưa kết nối/);
  });

  it("connect trả auth_failed ⇒ auth_required, bỏ phiên", async () => {
    failConnect = { code: "auth_failed", retryable: false };
    await startFbAccount("fb1");
    assert.deepEqual(statuses.at(-1), ["fb1", "auth_required"]);
    assert.equal(session.fb1, false);
  });

  it("bridge đang tự nối lại ⇒ chờ, không giết; mất kết nối thường ⇒ dựng lại", async () => {
    await startFbAccount("fb1");
    hooks[0]!.onEvent({ type: "disconnected", data: { failureCode: "network_disconnected", nativeReconnecting: true } });
    assert.equal(hooks.length, 1);
    assert.equal(fbDiagnostics("fb1")?.connected, false);
    hooks[0]!.onEvent({ type: "reconnected" });
    assert.equal(fbDiagnostics("fb1")?.connected, true);
  });

  it("mất kết nối không tự nối lại ⇒ giết bridge, dựng tiến trình mới sau backoff (~1 s)", async () => {
    await startFbAccount("fb1");
    hooks[0]!.onEvent({ type: "disconnected", data: { failureCode: "connection_failed", retryable: true } });
    assert.equal(fbDiagnostics("fb1")?.restarts, 1);
    await new Promise((r) => setTimeout(r, 1400));
    assert.equal(hooks.length, 2, "đã spawn bridge mới");
    assert.equal(isFbAccountRunning("fb1"), true);
    assert.equal(fbDiagnostics("fb1")?.restarts, 0, "nối được thì đếm lại từ 0");
  });

  it("chưa có phiên ⇒ auth_required, không spawn", async () => {
    session.fb1 = false;
    await startFbAccount("fb1");
    assert.equal(hooks.length, 0);
    assert.deepEqual(statuses, [["fb1", "auth_required"]]);
  });

  it("startAll bỏ qua nick checkpoint; từ chối số Zalo và khi cell tắt cờ", async () => {
    await startAllFbAccounts();
    assert.equal(hooks.length, 1);
    await assert.rejects(startFbAccount("zalo1"), /không phải nick Facebook/);
    setFbManagerDeps({ enabled: () => false, getAccount: async (id) => acc(id) });
    await assert.rejects(startFbAccount("fb1"), /chưa bật/);
  });

  it("chính sách: E2EE hỏng thiết bị chỉ tắt E2EE; backoff tăng dần, trần 60 s", () => {
    assert.equal(quyetDinh({ failureCode: "device_state_invalid", isE2EE: true }).action, "e2ee_off");
    assert.equal(quyetDinh({ failureCode: "protocol_error", permanent: true }).action, "stop");
    assert.equal(quyetDinh({ failureCode: "connection_failed", retryable: true }).action, "restart");
    assert.equal(choTruocKhiDungLai(1, 0.5), 1000);
    assert.equal(choTruocKhiDungLai(3, 0.5), 4000);
    assert.equal(choTruocKhiDungLai(20, 0.5), 60_000);
    assert.ok(choTruocKhiDungLai(20, 1) <= 72_000);
  });
});
