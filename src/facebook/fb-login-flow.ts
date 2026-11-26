// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z7 (Q017-2 = B) — đăng nhập Facebook cá nhân bằng email + mật khẩu
// qua binary fbchat-login. Cell tự điền email / mật khẩu theo loại ô; chỉ hỏi người dùng khi Facebook đòi mã
// hoặc duyệt trên điện thoại. Mật khẩu chỉ nằm trong bộ nhớ của lượt này, xoá ngay sau bước đầu.
// @axis twin-agent-axis@1 seam fb-login-flow
import { FbRpcError, FbRpcProcess } from "./fb-rpc-process.js";
import { cheDong } from "./fb-redact.js";

export type FbLoginStatus = "waiting_approval" | "need_code" | "success" | "checkpoint" | "error";

export interface FbLoginField { type: string; id: string; name?: string; description?: string; options?: string[] }
export interface FbLoginStep {
  type: string; // user_input | display_and_wait | cookies
  stepId?: string;
  instructions?: string;
  fields?: FbLoginField[];
  display?: { type?: string; data?: string; image_url?: string };
}
export interface FbLoginDone { done: true; uid: string; cookies: Record<string, string>; nativeSession?: unknown }
type RpcResult = { done: false; step: FbLoginStep } | FbLoginDone;

/** Trạng thái gửi về Open CRM (không bao giờ kèm cookie). */
export interface FbLoginView {
  status: FbLoginStatus;
  message?: string;
  /** Các ô người dùng phải nhập (mã 2FA, captcha, chọn cách xác minh…). */
  fields?: FbLoginField[];
  uid?: string;
}

const O_DINH_DANH = new Set(["username", "email", "phone_number"]);

/** Ô nào Cell tự điền được từ thông tin đăng nhập; ô còn lại phải hỏi người dùng. */
export function tachO(fields: FbLoginField[] = []): { tuDien: FbLoginField[]; hoi: FbLoginField[] } {
  const tuDien = fields.filter((f) => O_DINH_DANH.has(f.type) || f.type === "password");
  return { tuDien, hoi: fields.filter((f) => !tuDien.includes(f)) };
}

/**
 * [2026-11-26 Johnny Chu - Chu Hoàng Anh] Câu Facebook kèm theo một bước đăng nhập (vd "mật khẩu không đúng", "không nhận ra thiết bị", "tạm khoá").
 * Trước đây bị bỏ đi nên không biết Facebook từ chối vì sao. Che email / số điện thoại / cookie / token, gọn một dòng, tối đa 200 ký tự.
 */
export function lyDoTuFacebook(instructions?: string): string {
  return cheDong(String(instructions ?? ""))
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "***@***")
    .replace(/\+?\d[\d\s.-]{7,}\d/g, "***")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

/** Đổi bước của mautrix sang trạng thái Open CRM hiểu. Hàm thuần — test được không cần binary. */
export function trangThaiTuBuoc(step: FbLoginStep): FbLoginView {
  if (step.type === "display_and_wait") {
    return { status: "waiting_approval", message: step.instructions || "Mở Facebook trên điện thoại và duyệt lượt đăng nhập này." };
  }
  if (step.type === "user_input") {
    const { hoi } = tachO(step.fields);
    if (hoi.length) return { status: "need_code", message: step.instructions, fields: hoi };
    const lyDo = lyDoTuFacebook(step.instructions);
    return { status: "error", message: "Facebook hỏi lại email / mật khẩu — thông tin có thể sai." + (lyDo ? ` Facebook nói: “${lyDo}”` : "") };
  }
  return { status: "error", message: `Bước đăng nhập lạ: ${step.type}` };
}

/**
 * Ô select: đổi chữ người dùng gõ về ĐÚNG một lựa chọn — khớp không phân biệt hoa thường / khoảng trắng, hoặc số thứ tự 1..n.
 * `sai` = các ô có lựa chọn mà giá trị không khớp (không được gửi cho Facebook).
 */
export function chuanHoaLuaChon(fields: FbLoginField[], input: Record<string, string>): { input: Record<string, string>; sai: FbLoginField[] } {
  const out = { ...input };
  const sai: FbLoginField[] = [];
  const gon = (s: string) => s.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
  for (const f of fields) {
    const opts = f.options ?? [];
    if (f.type !== "select" || opts.length === 0 || !(f.id in out)) continue;
    const v = String(out[f.id] ?? "");
    const so = /^\d+$/.test(v.trim()) ? Number(v.trim()) : 0;
    const khop = opts.find((o) => o === v) ?? opts.find((o) => gon(o) === gon(v)) ?? (so >= 1 && so <= opts.length ? opts[so - 1] : undefined);
    if (khop === undefined) sai.push(f);
    else out[f.id] = khop;
  }
  return { input: out, sai };
}

/** Email / SĐT người dùng gõ: bỏ ký tự vô hình (zero-width, BOM) và khoảng trắng hai đầu. KHÔNG dùng cho mật khẩu. */
export function chuanHoaDinhDanh(s: string): string {
  return s.replace(/[​-‍﻿]/g, "").trim();
}

export function trangThaiTuLoi(e: unknown): FbLoginView {
  const err = e instanceof FbRpcError ? e : new FbRpcError(String(e), "REMOTE");
  if (err.code === "CHECKPOINT") {
    return { status: "checkpoint", message: "Facebook đang giữ tài khoản để kiểm tra. Mở Facebook trên điện thoại xử lý xong rồi mới thử lại; không thử lại cùng thông tin." };
  }
  if (err.code === "TIMEOUT") return { status: "error", message: "Facebook trả lời quá lâu. Thử lại sau ít phút." };
  // Chạy thật 2026-11-24: Facebook hiện "Your session expired" trên trang chọn cách xác minh sau vài lần thử liên tiếp (mautrix-meta #591)
  if (/session expired before two-factor/i.test(err.message)) {
    return { status: "error", message: "Facebook đã huỷ phiên đăng nhập này (thường do thử nhiều lần liên tiếp). Mở Facebook trên điện thoại, xác nhận \"Đây là tôi\" nếu có thông báo, đợi khoảng 1 giờ rồi thử lại MỘT lần." };
  }
  if (/not a valid mfa method|invalid two-factor method/i.test(err.message)) {
    return { status: "error", message: "Cách xác minh không hợp lệ — bắt đầu đăng nhập lại và chọn đúng một mục trong danh sách." };
  }
  return { status: "error", message: err.message };
}

export class FbLoginFlow {
  private proc: FbRpcProcess;
  private daDienMatKhau = false;
  private buocCuoi: FbLoginStep | null = null;
  result: FbLoginDone | null = null;

  constructor(bin: string, opt: { args?: string[]; onLog?: (l: string) => void } = {}) {
    this.proc = new FbRpcProcess({ bin, args: opt.args, requireCapabilities: ["loginStart", "loginSubmit", "loginWait"], defaultTimeoutMs: 200_000, onLog: opt.onLog });
  }

  /** Bắt đầu và tự điền email + mật khẩu. `cred` không được giữ lại sau hàm này. */
  async start(cred: { identifier: string; password: string }, platform: "android" | "ios" = "android"): Promise<FbLoginView> {
    try {
      await this.proc.start();
      let r = await this.proc.call<RpcResult>("loginStart", { platform });
      // Tối đa 3 vòng tự điền (có luồng hỏi email trước, mật khẩu sau).
      for (let i = 0; i < 3 && !r.done && r.step.type === "user_input"; i++) {
        const { tuDien, hoi } = tachO(r.step.fields);
        if (!tuDien.length || hoi.length || (this.daDienMatKhau && tuDien.some((f) => f.type === "password"))) break;
        const input: Record<string, string> = {};
        // [2026-11-26] email / SĐT: trình duyệt hay tự điền thừa khoảng trắng hoặc ký tự vô hình; Facebook báo "Invalid username" nếu lệch một ký tự. Mật khẩu giữ nguyên (có thể có khoảng trắng thật).
        const dinhDanh = chuanHoaDinhDanh(cred.identifier);
        for (const f of tuDien) input[f.id] = f.type === "password" ? cred.password : dinhDanh;
        if (tuDien.some((f) => f.type === "password")) this.daDienMatKhau = true;
        r = await this.proc.call<RpcResult>("loginSubmit", { input });
      }
      return await this.ket(r);
    } catch (e) {
      await this.proc.stop();
      return trangThaiTuLoi(e);
    }
  }

  /**
   * Người dùng nhập mã / chọn cách xác minh. Ô `select`: Facebook so CHÍNH XÁC từng ký tự và chọn sai là lỗi CHỐT cả lượt
   * (chạy thật 2026-11-24: gõ "text message" thay vì "Text message" ⇒ "not a valid mfa method"). Nên chuẩn hoá ở đây; không khớp ⇒ hỏi lại, không gửi.
   */
  async submit(input: Record<string, string>): Promise<FbLoginView> {
    const fields = this.buocCuoi?.fields ?? [];
    const { input: sach, sai } = chuanHoaLuaChon(fields, input);
    if (sai.length && this.buocCuoi) {
      return { ...trangThaiTuBuoc(this.buocCuoi), message: `Chọn đúng một trong: ${sai.map((f) => (f.options ?? []).join(" · ")).join(" / ")}` };
    }
    return this.buoc(() => this.proc.call<RpcResult>("loginSubmit", { input: sach }));
  }

  /** Chờ người dùng duyệt trên điện thoại. */
  async wait(): Promise<FbLoginView> {
    return this.buoc(() => this.proc.call<RpcResult>("loginWait"));
  }

  async cancel(): Promise<void> { await this.proc.stop(); }

  private async buoc(fn: () => Promise<RpcResult>): Promise<FbLoginView> {
    try { return await this.ket(await fn()); } catch (e) { await this.proc.stop(); return trangThaiTuLoi(e); }
  }

  private async ket(r: RpcResult): Promise<FbLoginView> {
    if (!r.done) {
      this.buocCuoi = r.step;
      return trangThaiTuBuoc(r.step);
    }
    this.result = r;
    await this.proc.stop();
    return { status: "success", uid: r.uid };
  }
}
