import type { Hono } from "hono";
import type { API } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { WpEnv } from "./middleware.js";
import type { QrSessionStatus, WpRuntime } from "./runtime.js";

/**
 * Bộ dựng chung cho test `/wp/*`: env test + app + runtime GIẢ (không zca-js,
 * không mạng) + hub-sink giả (bắt `post`). Mọi import chạm `env.ts` đều động,
 * sau `setupTestEnv()` - xem `test-env-setup.ts`.
 */

export type RecordedCall = { fn: string; args: unknown[] };

export type FakeRuntime = {
  runtime: WpRuntime;
  calls: RecordedCall[];
  /** account đang "chạy" → api giả */
  running: Map<string, API>;
  qr: Map<string, QrSessionStatus>;
  setApi(accountId: string, api: object): void;
  setQr(accountId: string, status: QrSessionStatus): void;
  callsOf(fn: string): RecordedCall[];
};

export type HubPost = { event: Record<string, unknown>; tenant: { keyId: number; clientInstanceId: string } };

export const CELL_SECRET = "test-cell-secret";

/** Header chuẩn của Hub cho tenant `keyId` */
export function hdr(keyId: number | string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    authorization: `Bearer ${CELL_SECRET}`,
    "x-bizcity-key-id": String(keyId),
    "x-bizcity-client-instance": `b2i_${keyId}`,
    "x-bizcity-request-id": `req-${keyId}`,
    "content-type": "application/json",
    ...extra,
  };
}

export function makeFakeRuntime(cred: typeof import("../zalo/zalo-credential-store.js")): FakeRuntime {
  const calls: RecordedCall[] = [];
  const running = new Map<string, API>();
  const qr = new Map<string, QrSessionStatus>();
  const rec = (fn: string, ...args: unknown[]) => calls.push({ fn, args });
  const runtime: WpRuntime = {
    isAccountRunning: (id) => running.has(id),
    getRunningAccountApi: (id) => running.get(id),
    getRunningSelfId: (id) => (running.has(id) ? `self-${id}` : undefined),
    startAccount: async (id) => {
      rec("startAccount", id);
    },
    stopAccount: (id) => {
      rec("stopAccount", id);
      running.delete(id);
    },
    startQrLogin: (id) => {
      rec("startQrLogin", id);
      if (!qr.has(id)) qr.set(id, { status: "waiting_scan", qrDataUri: "data:image/png;base64,QUJDREVG" });
    },
    getQrLoginStatus: (id) => qr.get(id) ?? { status: "idle" },
    hasCredentials: (id) => cred.hasCredentials(id),
    deleteCredentials: (id) => {
      rec("deleteCredentials", id);
      cred.deleteCredentials(id);
    },
    readCredentialsBlob: cred.readCredentialsBlob,
    writeCredentialsBlob: cred.writeCredentialsBlob,
  };
  return {
    runtime,
    calls,
    running,
    qr,
    setApi: (id, api) => running.set(id, api as API),
    setQr: (id, s) => qr.set(id, s),
    callsOf: (fn) => calls.filter((c) => c.fn === fn),
  };
}

export type WpTestContext = {
  app: Hono<WpEnv>;
  dataDir: string;
  fake: FakeRuntime;
  /** Event đã "gửi" tới Hub giả (theo thứ tự) */
  posts: HubPost[];
  close(): Promise<void>;
};

export async function bootWpTest(overrides: Record<string, string> = {}): Promise<WpTestContext> {
  const dataDir = setupTestEnv({
    CELL_SECRET,
    CELL_ID: "zh-test-1",
    HUB_BASE_URL: "http://127.0.0.1:1/wp-json/bizcity/v1",
    ...overrides,
  });
  const cred = await import("../zalo/zalo-credential-store.js");
  const { setWpRuntime } = await import("./runtime.js");
  const { buildWpApp } = await import("./app.js");
  const { configureHubSink } = await import("../hub-sink/hub-sink.js");
  const posts: HubPost[] = [];
  configureHubSink({
    post: async (event, tenant) => {
      posts.push({ event: event as unknown as Record<string, unknown>, tenant });
      return { status: 200, body: { ok: true } };
    },
  });
  const fake = makeFakeRuntime(cred);
  setWpRuntime(fake.runtime);
  const app = buildWpApp({ cellSecret: () => CELL_SECRET });
  return {
    app,
    dataDir,
    fake,
    posts,
    async close() {
      const { closeDatabase } = await import("../conversation/database.js");
      await closeDatabase();
      cleanupTestEnv(dataDir);
    },
  };
}

/** Tạo account qua chính API `/wp/accounts` - trả id */
export async function createTenantAccount(
  app: Hono<WpEnv>,
  keyId: number,
  label: string,
  accountId?: string,
): Promise<string> {
  const res = await app.request("/wp/accounts", {
    method: "POST",
    headers: hdr(keyId),
    body: JSON.stringify({ label, ...(accountId ? { account_id: accountId } : {}) }),
  });
  if (res.status !== 200) throw new Error(`tạo account thất bại: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { account: { id: string } };
  return body.account.id;
}

export async function json<T = Record<string, unknown>>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

/** Đọc body MỘT lần: kiểm status (kèm body trong thông báo lỗi) rồi trả JSON */
export async function expectJson<T = Record<string, unknown>>(res: Response, status: number): Promise<T> {
  const text = await res.text();
  if (res.status !== status) throw new Error(`mong ${status}, nhận ${res.status}: ${text.slice(0, 400)}`);
  return JSON.parse(text) as T;
}

/** Đọc mọi dòng outbox (mọi trạng thái) - `listDueOutbox` chỉ trả pending */
export async function outboxRows(): Promise<{ tenant_id: number; account_id: string; event: string; status: string; payload: Record<string, unknown> }[]> {
  const { getDb } = await import("../db/index.js");
  const rows = await getDb().all<{ tenant_id: number; account_id: string; event: string; status: string; payload: string }>(
    "SELECT tenant_id, account_id, event, status, payload FROM outbox ORDER BY id",
  );
  return rows.map((r) => ({ ...r, tenant_id: Number(r.tenant_id), payload: JSON.parse(r.payload) as Record<string, unknown> }));
}

/** Chờ các `void drainOutbox()` đang chạy nền xong */
export async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 5));
}
