/**
 * Bizcity Central Brain - client MoneyPrinterTurbo (PHASE-0.110 S110-B2, doc 10 §1-§6).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 *
 * Cell → MoneyPrinter qua loopback (`MONEYPRINTER_BASE_URL`, mặc định 127.0.0.1:8080), header `x-api-key` MỘT lần (MoneyPrinter 401 khi header trùng).
 * URL chỉ lấy từ env; client KHÔNG nhận URL từ người dùng/model (nên được phép gọi loopback mà không mở lỗ SSRF — khác `shared/safe-remote-download.ts`).
 * Năm việc: upload ảnh → tạo task → hỏi task → tải MP4 → xoá task. Không có webhook ở phía MoneyPrinter (đã đọc mã) nên runner phải hỏi lại.
 * `fetchImpl` tiêm được để test không chạm mạng.
 */
// [2026-10-14 09:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B2 — new file.

import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { env } from "../config/env.js";

export type MoneyPrinterConfig = { baseUrl: string; apiKey: string };

export function moneyPrinterConfig(): MoneyPrinterConfig {
  return { baseUrl: env.MONEYPRINTER_BASE_URL.replace(/\/+$/, ""), apiKey: env.MONEYPRINTER_API_KEY };
}

/** `auto` = bật khi có khoá; `on` = bật (thiếu khoá thì lỗi lúc gọi, nói thật với người dùng); `off` = tắt hẳn. Thuần theo tham số để test. */
export function photoVideoEnabledFor(mode: "auto" | "on" | "off", apiKey: string): boolean {
  if (mode === "off") return false;
  if (mode === "on") return true;
  return apiKey.trim() !== "";
}

export function photoVideoEnabled(): boolean {
  return photoVideoEnabledFor(env.PHOTO_VIDEO_ENABLED, env.MONEYPRINTER_API_KEY);
}

export type MoneyPrinterErrorCode = "unreachable" | "timeout" | "unauthorized" | "queue_full" | "not_found" | "bad_request" | "too_large" | "server";

export class MoneyPrinterError extends Error {
  constructor(
    readonly code: MoneyPrinterErrorCode,
    message: string,
    readonly status = 0,
  ) {
    super(message);
    this.name = "MoneyPrinterError";
  }
  /** Thử lại có ích không: máy dựng tạm tắt/bận/lỗi 5xx — còn sai khoá, sai dữ liệu, quá cỡ thì không */
  get retryable(): boolean {
    return this.code === "unreachable" || this.code === "timeout" || this.code === "queue_full" || this.code === "server";
  }
}

/** state của MoneyPrinter (`app/config/const.py:25-27`): 4 đang chạy · 1 xong · -1 lỗi */
export type MoneyPrinterTask = {
  taskId: string;
  state: number;
  progress: number;
  failedStage: string;
  error: string;
  warnings: string[];
  hasVideo: boolean;
};

export type MoneyPrinterVideoBody = Record<string, unknown>;

export type MoneyPrinterClient = {
  ping(): Promise<boolean>;
  /** Upload một ảnh; trả tên file MoneyPrinter đặt (dùng làm `video_materials[].url`) */
  uploadMaterial(filePath: string, fileName?: string): Promise<string>;
  createTask(body: MoneyPrinterVideoBody): Promise<string>;
  /** `null` khi MoneyPrinter không còn biết task này (404: container khởi động lại ⇒ task ở bộ nhớ mất) */
  getTask(taskId: string): Promise<MoneyPrinterTask | null>;
  /** Tải `final-1.mp4` về `destPath`; trả số byte. Quá `maxBytes` ⇒ `too_large`, không ghi file. */
  download(taskId: string, destPath: string, maxBytes: number): Promise<number>;
  deleteTask(taskId: string): Promise<void>;
};

type Json = Record<string, unknown>;

const MIME_BY_EXT: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", bmp: "image/bmp", mp4: "video/mp4" };

function classify(status: number): MoneyPrinterErrorCode {
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 404) return "not_found";
  if (status === 429) return "queue_full";
  if (status === 413) return "too_large";
  if (status >= 500) return "server";
  return "bad_request";
}

export function createMoneyPrinterClient(cfg: MoneyPrinterConfig = moneyPrinterConfig(), fetchImpl: typeof fetch = fetch): MoneyPrinterClient {
  const headers = (extra: Record<string, string> = {}): Record<string, string> => ({ ...(cfg.apiKey ? { "x-api-key": cfg.apiKey } : {}), ...extra });

  async function call(method: string, urlPath: string, opts: { body?: FormData | string; headers?: Record<string, string>; timeoutMs: number }): Promise<Response> {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), opts.timeoutMs);
    try {
      return await fetchImpl(`${cfg.baseUrl}${urlPath}`, { method, headers: headers(opts.headers), body: opts.body, signal: ac.signal });
    } catch (err) {
      const aborted = (err as { name?: string })?.name === "AbortError";
      throw new MoneyPrinterError(aborted ? "timeout" : "unreachable", aborted ? "MoneyPrinter không trả lời kịp" : "Không kết nối được MoneyPrinter");
    } finally {
      clearTimeout(timer);
    }
  }

  async function jsonOf(res: Response): Promise<Json> {
    const text = await res.text().catch(() => "");
    try {
      const v = JSON.parse(text) as unknown;
      return v && typeof v === "object" ? (v as Json) : {};
    } catch {
      return {};
    }
  }

  async function ensureOk(res: Response): Promise<Json> {
    const body = await jsonOf(res);
    if (!res.ok) {
      // không đưa nguyên văn thân lỗi lên trên (có thể chứa đường dẫn máy chủ): chỉ mã trạng thái + vài ký tự thông điệp
      const msg = typeof body.message === "string" ? body.message.slice(0, 120) : "";
      throw new MoneyPrinterError(classify(res.status), `MoneyPrinter HTTP ${res.status}${msg ? `: ${msg}` : ""}`, res.status);
    }
    return body;
  }

  const dataOf = (body: Json): Json => (body.data && typeof body.data === "object" ? (body.data as Json) : {});

  return {
    async ping() {
      try {
        const res = await call("GET", "/ping", { timeoutMs: 5_000 });
        return res.ok;
      } catch {
        return false;
      }
    },

    async uploadMaterial(filePath, fileName) {
      const name = fileName ?? path.basename(filePath);
      const ext = path.extname(name).slice(1).toLowerCase();
      const mime = MIME_BY_EXT[ext];
      if (!mime) throw new MoneyPrinterError("bad_request", `Định dạng ảnh .${ext || "?"} MoneyPrinter không nhận (chỉ jpg/png/bmp/mp4)`);
      const buf = await fs.promises.readFile(filePath);
      const form = new FormData();
      form.append("file", new Blob([buf], { type: mime }), name);
      // KHÔNG đặt Content-Type: fetch tự thêm boundary
      const res = await call("POST", "/api/v1/video_materials", { body: form, timeoutMs: 60_000 });
      const file = dataOf(await ensureOk(res)).file;
      if (typeof file !== "string" || !file) throw new MoneyPrinterError("server", "MoneyPrinter không trả tên file ảnh");
      return file;
    },

    async createTask(body) {
      const res = await call("POST", "/api/v1/videos", { body: JSON.stringify(body), headers: { "content-type": "application/json" }, timeoutMs: 30_000 });
      const taskId = dataOf(await ensureOk(res)).task_id;
      if (typeof taskId !== "string" || !taskId) throw new MoneyPrinterError("server", "MoneyPrinter không trả task_id");
      return taskId;
    },

    async getTask(taskId) {
      // 30 s (không phải 15): máy dựng đang chiếm CPU nên trả lời chậm là chuyện thường (đo thật 2026-10-14 khi dựng 3 ảnh 1920x2560)
      const res = await call("GET", `/api/v1/tasks/${encodeURIComponent(taskId)}`, { timeoutMs: 30_000 });
      if (res.status === 404) {
        await res.text().catch(() => "");
        return null;
      }
      const d = dataOf(await ensureOk(res));
      const videos = Array.isArray(d.videos) ? d.videos : [];
      const warnings = Array.isArray(d.warnings) ? d.warnings.filter((w): w is string => typeof w === "string").map((w) => w.slice(0, 160)).slice(0, 10) : [];
      return {
        taskId,
        state: Number(d.state ?? 0),
        progress: Number(d.progress ?? 0),
        failedStage: typeof d.failed_stage === "string" ? d.failed_stage : "",
        error: typeof d.error === "string" ? d.error.slice(0, 200) : "",
        warnings,
        hasVideo: videos.length > 0,
      };
    },

    async download(taskId, destPath, maxBytes) {
      const res = await call("GET", `/api/v1/download/${encodeURIComponent(taskId)}/final-1.mp4`, { timeoutMs: 300_000 });
      if (!res.ok) await ensureOk(res); // ném lỗi có mã
      const declared = Number(res.headers.get("content-length") ?? 0);
      if (declared > maxBytes) {
        await res.body?.cancel().catch(() => undefined);
        throw new MoneyPrinterError("too_large", `Video ${declared} byte vượt trần ${maxBytes}`);
      }
      if (!res.body) throw new MoneyPrinterError("server", "MoneyPrinter không trả thân video");
      await fs.promises.mkdir(path.dirname(destPath), { recursive: true });
      let written = 0;
      const source = Readable.fromWeb(res.body as never);
      source.on("data", (c: Buffer) => {
        written += c.length;
        if (written > maxBytes) source.destroy(new MoneyPrinterError("too_large", `Video vượt trần ${maxBytes}`));
      });
      try {
        await pipeline(source, fs.createWriteStream(destPath, { mode: 0o600 }));
      } catch (err) {
        await fs.promises.rm(destPath, { force: true }).catch(() => undefined);
        if (err instanceof MoneyPrinterError) throw err;
        throw new MoneyPrinterError("unreachable", "Tải video bị ngắt giữa chừng");
      }
      return written;
    },

    async deleteTask(taskId) {
      const res = await call("DELETE", `/api/v1/tasks/${encodeURIComponent(taskId)}`, { timeoutMs: 15_000 });
      if (res.status === 404) {
        await res.text().catch(() => "");
        return;
      }
      await ensureOk(res);
    },
  };
}
