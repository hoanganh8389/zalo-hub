import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../dashboard-api-client";
import { SecretInput } from "../shared/secret-input";
import { BIZCITY_LOGO_SIZE, BIZCITY_LOGO_URL } from "../brand";

export function LoginPage() {
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.login(password);
      navigate("/");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không kết nối được server");
    } finally {
      setBusy(false);
    }
  }

  // [2026-10-07 04:50 PM Johnny Chu - Chu Hoàng Anh] BIZCITY-BRAND-UI — cùng nền trắng ngà trơn với vùng nội dung sau đăng nhập
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-canvas px-4">
      <form onSubmit={submit} className="gc-card w-full max-w-sm p-8">
        <div className="mb-6 flex flex-col items-center gap-2">
          <img src={BIZCITY_LOGO_URL} alt="BizCity" width={BIZCITY_LOGO_SIZE.width} height={BIZCITY_LOGO_SIZE.height} className="h-12 w-auto" />
          <div className="text-[13px] text-ink-soft">Zalo Hub · Dashboard quản trị bot</div>
        </div>

        <label className="mb-1.5 block text-[13px] font-medium text-ink">Mật khẩu dashboard</label>
        <SecretInput value={password} onChange={setPassword} autoFocus className="mb-3" />
        {error && <p className="mb-3 text-[13px] text-red-600">{error}</p>}

        <button
          type="submit"
          disabled={busy || password.length === 0}
          className="w-full rounded-lg bg-brand-500 py-2.5 text-[14px] font-medium text-white hover:bg-brand-600 disabled:opacity-50"
        >
          {busy ? "Đang đăng nhập..." : "Đăng nhập"}
        </button>
      </form>
    </div>
  );
}
