// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z7 (Q017-2 = B) — đăng nhập Facebook cá nhân bằng email + mật khẩu
// qua binary fbchat-login. Cell tự điền email / mật khẩu theo loại ô; chỉ hỏi người dùng khi Facebook đòi mã
// hoặc duyệt trên điện thoại. Mật khẩu chỉ nằm trong bộ nhớ của lượt này, xoá ngay sau bước đầu.
// @axis twin-agent-axis@1 seam fb-login-flow
import { FbRpcError, FbRpcProcess } from "./fb-rpc-process.js";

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

/** Đổi bước của mautrix sang trạng thái Open CRM hiểu. Hàm thuần — test được không cần binary. */
export function trangThaiTuBuoc(step: FbLoginStep): FbLoginView {
  if (step.type === "display_and_wait") {
    return { status: "waiting_approval", message: step.instructions || "Mở Facebook trên điện thoại và duyệt lượt đăng nhập này." };
  }
  if (step.type === "user_input") {
    const { hoi } = tachO(step.fields);
    if (hoi.length) return { status: "need_code", message: step.instructions, fields: hoi };
    return { status: "error", message: "Facebook hỏi lại email / mật khẩu — thông tin có thể sai." };
  }
  return { status: "error", message: `Bước đăng nhập lạ: ${step.type}` };
}

export function trangThaiTuLoi(e: unknown): FbLoginView {
  const err = e instanceof FbRpcError ? e : new FbRpcError(String(e), "REMOTE");
  if (err.code === "CHECKPOINT") {
    return { status: "checkpoint", message: "Facebook đang giữ tài khoản để kiểm tra. Mở Facebook trên điện thoại xử lý xong rồi mới thử lại; không thử lại cùng thông tin." };
  }
  if (err.code === "TIMEOUT") return { status: "error", message: "Facebook trả lời quá lâu. Thử lại sau ít phút." };
  return { status: "error", message: err.message };
}

export class FbLoginFlow {
  private proc: FbRpcProcess;
  private daDienMatKhau = false;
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
        for (const f of tuDien) input[f.id] = f.type === "password" ? cred.password : cred.identifier;
        if (tuDien.some((f) => f.type === "password")) this.daDienMatKhau = true;
        r = await this.proc.call<RpcResult>("loginSubmit", { input });
      }
      return await this.ket(r);
    } catch (e) {
      await this.proc.stop();
      return trangThaiTuLoi(e);
    }
  }

  /** Người dùng nhập mã / chọn cách xác minh. */
  async submit(input: Record<string, string>): Promise<FbLoginView> {
    return this.buoc(() => this.proc.call<RpcResult>("loginSubmit", { input }));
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
    if (!r.done) return trangThaiTuBuoc(r.step);
    this.result = r;
    await this.proc.stop();
    return { status: "success", uid: r.uid };
  }
}
