// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z3 — tiến trình con Go của Facebook (fbchat-bridge-e2ee / fbchat-login),
// JSON-RPC theo dòng qua stdin/stdout. Một tiến trình cho một tài khoản; chết thì chỉ tài khoản đó dừng (D017-2).
// @axis twin-agent-axis@1 seam fb-rpc-process
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { docJson, ghiJson } from "./fb-json-bigint.js";
import { cheDong } from "./fb-redact.js";

export const FB_RPC_PROTOCOL = 1;

export type FbRpcErrorCode = "TIMEOUT" | "BRIDGE_EXITED" | "PROTOCOL" | "REMOTE" | string;

export class FbRpcError extends Error {
  constructor(message: string, readonly code: FbRpcErrorCode, readonly retryable?: boolean) {
    super(message);
    this.name = "FbRpcError";
  }
}

export interface FbBridgeEvent { type: string; data?: unknown; timestamp?: number }

export interface FbRpcOptions {
  bin: string;
  args?: string[];
  /** Năng lực bắt buộc phải có trong `hello`; thiếu thì không dùng tiến trình này. */
  requireCapabilities?: string[];
  defaultTimeoutMs?: number;
  onEvent?: (e: FbBridgeEvent) => void;
  /** Dòng stderr đã che bí mật. */
  onLog?: (line: string) => void;
  onExit?: (code: number | null, signal: string | null) => void;
}

interface Pending { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }

export interface FbHello { protocolVersion: number; bridgeVersion: string; capabilities: string[] }

export class FbRpcProcess {
  private child: ChildProcessWithoutNullStreams | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private exited = false;
  hello: FbHello | null = null;

  constructor(private readonly opt: FbRpcOptions) {}

  get pid(): number | undefined { return this.child?.pid; }
  get alive(): boolean { return this.child !== null && !this.exited; }

  /** Spawn + `hello`. Lệch phiên bản hoặc thiếu năng lực ⇒ giết tiến trình, ném PROTOCOL. */
  async start(): Promise<FbHello> {
    // Không truyền env của Cell (khoá, CELL_SECRET…) sang tiến trình con.
    const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP };
    const child = spawn(this.opt.bin, this.opt.args ?? [], { stdio: ["pipe", "pipe", "pipe"], env, windowsHide: true });
    this.child = child;
    createInterface({ input: child.stdout }).on("line", (l) => this.onLine(l));
    createInterface({ input: child.stderr }).on("line", (l) => this.opt.onLog?.(cheDong(l)));
    const spawnErr = new Promise<never>((_, rej) => child.once("error", (e) => rej(new FbRpcError(`không chạy được ${this.opt.bin}: ${e.message}`, "BRIDGE_EXITED"))));
    spawnErr.catch(() => undefined); // lỗi đến sau khi hello xong không được làm sập Cell
    child.on("error", (e) => this.opt.onLog?.(`[tiến trình] ${e.message}`));
    child.once("exit", (code, signal) => {
      this.exited = true;
      for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new FbRpcError(`bridge thoát (code ${code}, ${signal ?? "-"})`, "BRIDGE_EXITED")); }
      this.pending.clear();
      this.opt.onExit?.(code, signal);
    });
    const hello = (await Promise.race([this.call("hello", undefined, 10_000), spawnErr])) as FbHello;
    const thieu = (this.opt.requireCapabilities ?? []).filter((c) => !hello?.capabilities?.includes(c));
    if (hello?.protocolVersion !== FB_RPC_PROTOCOL || thieu.length) {
      this.kill();
      throw new FbRpcError(`bridge không hợp: protocol ${hello?.protocolVersion}, thiếu ${thieu.join(",") || "-"}`, "PROTOCOL");
    }
    this.hello = hello;
    return hello;
  }

  /** Gọi một method. Hết giờ ⇒ TIMEOUT; KHÔNG tự gửi lại (D017-6: người gọi quyết `unknown`). */
  call<T = unknown>(method: string, params?: unknown, timeoutMs?: number): Promise<T> {
    if (!this.child || this.exited) return Promise.reject(new FbRpcError("bridge không chạy", "BRIDGE_EXITED"));
    const id = this.nextId++;
    const ms = timeoutMs ?? this.opt.defaultTimeoutMs ?? 30_000;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new FbRpcError(`${method} quá ${ms} ms`, "TIMEOUT"));
      }, ms);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      // stdin của Node ghi tuần tự theo thứ tự gọi ⇒ không cần hàng đợi riêng.
      // `bigint` trong params ⇒ số int64 trần (threadId / senderId).
      this.child!.stdin.write(ghiJson(params === undefined ? { id, method } : { id, method, params }) + "\n");
    });
  }

  private onLine(line: string): void {
    let msg: { id?: number; ok?: boolean; data?: unknown; error?: string; errorCode?: string; retryable?: boolean; event?: FbBridgeEvent };
    // Số nguyên ≥ 16 chữ số (threadId, senderId…) về dạng chuỗi, không bị làm tròn.
    try { msg = docJson(line); } catch { this.opt.onLog?.(`[stdout không phải JSON] ${cheDong(line).slice(0, 200)}`); return; }
    if (msg.event) { this.opt.onEvent?.(msg.event); return; }
    const p = typeof msg.id === "number" ? this.pending.get(msg.id) : undefined;
    if (!p) return; // trả lời trễ sau TIMEOUT: bỏ
    this.pending.delete(msg.id!);
    clearTimeout(p.timer);
    if (msg.ok) p.resolve(msg.data ?? {});
    else p.reject(new FbRpcError(msg.error ?? "lỗi không rõ", msg.errorCode ?? "REMOTE", msg.retryable));
  }

  /** Đóng stdin (tiến trình tự thoát), quá hạn thì giết. */
  async stop(graceMs = 3000): Promise<void> {
    if (!this.child || this.exited) return;
    const child = this.child;
    const done = new Promise<void>((r) => child.once("exit", () => r()));
    child.stdin.end();
    const t = setTimeout(() => this.kill(), graceMs);
    await done;
    clearTimeout(t);
  }

  kill(): void {
    if (this.child && !this.exited) this.child.kill();
  }
}
