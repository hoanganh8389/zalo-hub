// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z4 — phụ thuộc thật của fb-account-manager (đĩa, DB, tiến trình),
// tách riêng để test tiêm bản giả mà không chạy binary Go hay DB.
import type { AccountConfig, AccountStatus } from "../config/account-store.js";
import { env } from "../config/env.js";
import { createLogger } from "../shared/logger.js";
import { FbRpcProcess, type FbBridgeEvent } from "./fb-rpc-process.js";
import { deleteFbSession, loadFbDevice, loadFbSession, saveFbDevice, type FbSession } from "./fb-session-store.js";

export interface FbBridgeLike {
  readonly pid: number | undefined;
  start(): Promise<unknown>;
  call<T = unknown>(method: string, params?: unknown, timeoutMs?: number): Promise<T>;
  stop(): Promise<void>;
  kill(): void;
}

export interface FbManagerDeps {
  enabled(): boolean;
  spawnBridge(accountId: string, onEvent: (e: FbBridgeEvent) => void, onExit: () => void): FbBridgeLike;
  getAccount(id: string): Promise<AccountConfig | null>;
  listFbAccounts(): Promise<AccountConfig[]>;
  setStatus(id: string, status: AccountStatus): Promise<void>;
  loadSession(id: string): FbSession | null;
  deleteSession(id: string): void;
  loadDevice(id: string): string | null;
  saveDevice(id: string, deviceData: string): void;
  now(): string;
  log(level: "info" | "warn" | "error", accountId: string, msg: string): void;
}

const log = createLogger("fb-account");

export const macDinhFbDeps: FbManagerDeps = {
  enabled: () => env.FB_PERSONAL_ENABLED,
  spawnBridge: (accountId, onEvent, onExit) =>
    new FbRpcProcess({
      bin: env.FB_BRIDGE_BIN,
      requireCapabilities: ["newClient", "connect", "connectE2EE", "events"],
      defaultTimeoutMs: 60_000,
      onEvent,
      onExit,
      onLog: (line) => log.debug({ accountId }, line), // đã che cookie / token (fb-redact)
    }),
  getAccount: async (id) => (await import("../config/account-store.js")).getAccount(id),
  listFbAccounts: async () => (await (await import("../config/account-store.js")).listAccounts()).filter((a) => a.platform === "facebook_personal"),
  setStatus: async (id, status) => (await import("../config/account-store.js")).setAccountStatus(id, status),
  loadSession: loadFbSession,
  deleteSession: (id) => deleteFbSession(id),
  loadDevice: loadFbDevice,
  saveDevice: saveFbDevice,
  now: () => new Date().toISOString(),
  log: (level, accountId, msg) => log[level]({ accountId }, msg),
};
