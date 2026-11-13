import { useEffect, useState } from "react";
import type { VisionSettings } from "../dashboard-api-client";
import { api, ApiError, request } from "../dashboard-api-client";
import { SelectMenu } from "../shared/select-menu";
import { ChainStep, ModalField, modalButton, ToolModalShell } from "./tool-settings-modal-shell";
import { applyVisionModel, type PurposeRowLite } from "./vision-purpose-model";

/**
 * Modal cấu hình đọc ảnh, mở từ nút Settings trên dòng tool "Nhìn kỹ ảnh".
 *
 * [2026-10-28 01:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 (chủ 28/10: "unify về một chỗ cấu hình theo mục đích sử dụng … chỉ cần lưu model, lấy theo cấu hình mục đích
 * qua openrouter") — model đọc ảnh có ĐÚNG MỘT nơi: mục đích `vision` ở "Mô hình theo mục đích" (đi qua OpenRouter). Hộp thoại này chỉ còn:
 *   1. chế độ: model CHÍNH (chat) có tự đọc pixel không (auto / có / không) — không phải model đọc ảnh;
 *   2. ô model đọc ảnh = chính mục đích `vision` (lưu vào đó, cùng bảng với mọi mục đích khác), + dự phòng.
 * Không còn base URL / API key riêng (sidecar). Cấu hình sidecar cũ (nếu có) bị gỡ khi lưu để không còn nơi thứ hai âm thầm quyết định.
 */

const MODE_LABEL: Record<VisionSettings["mode"], string> = {
  auto: "Tự phát hiện (hỏi router qua /models)",
  on: "Có - luôn gửi ảnh cho model",
  off: "Không - đừng gửi ảnh cho model",
};

type PurposesView = { config_source: "cell" | "hub"; purposes: (PurposeRowLite & { id: string })[] };

export function VisionSettingsModal({
  vision,
  onClose,
  onSaved,
}: {
  vision: VisionSettings;
  onClose: () => void;
  onSaved: (next: VisionSettings) => void;
}) {
  const [mode, setMode] = useState<VisionSettings["mode"]>(vision.mode);
  const [view, setView] = useState<PurposesView | null>(null);
  const [model, setModel] = useState("");
  const [fallback, setFallback] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ tone: "green" | "red"; text: string } | null>(null);

  useEffect(() => {
    request<PurposesView>("/api/llm-purposes")
      .then((v) => {
        setView(v);
        const row = v.purposes.find((p) => p.id === "vision");
        setModel(row?.primary ?? "");
        setFallback((row?.fallback ?? []).join(", "));
      })
      .catch((err) => setStatus({ tone: "red", text: err instanceof ApiError ? err.message : "Không đọc được cấu hình mục đích" }));
  }, []);

  const hubMode = view?.config_source === "hub";
  const legacySidecar = vision.sidecar.configured || !!vision.sidecar.baseUrl || !!vision.sidecar.model;

  async function save() {
    if (!view || hubMode) return;
    setBusy(true);
    setStatus(null);
    try {
      // 1) the ONE place: purpose `vision` (the POST replaces the whole table ⇒ every other purpose is sent back unchanged)
      await request("/api/llm-purposes", { method: "POST", body: JSON.stringify({ purposes: applyVisionModel(view.purposes, model, fallback) }) });
      // 2) the mode of the main model
      let res = await api.updateVision({ mode });
      // 3) the old second place is dropped, so nothing hidden decides behind this screen
      if (legacySidecar) res = await api.clearVisionSidecar();
      onSaved(res);
      onClose();
    } catch (err) {
      setStatus({ tone: "red", text: err instanceof ApiError ? err.message : "Lưu thất bại" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <ToolModalShell
      title="Đọc ảnh"
      subtitle="Một nơi cấu hình: model đọc ảnh là mục đích “vision” (qua OpenRouter), cùng bảng “Mô hình theo mục đích”."
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={modalButton.cancel}>
            Hủy
          </button>
          <button type="button" onClick={save} disabled={busy || !view || hubMode} className={modalButton.primary}>
            {busy ? "Đang lưu..." : "Lưu"}
          </button>
        </>
      }
    >
      <ChainStep index={1} title="Model đọc ảnh (mục đích “vision”)" enabled>
        <>
          <ModalField id="vision-model" label="Model" hint="Tên OpenRouter, ví dụ google/gemini-3.5-flash-lite. Đổi ở đây hay ở bảng “Mô hình theo mục đích” đều là cùng một cấu hình.">
            <input id="vision-model" className="gc-input w-full" value={model} disabled={!view || hubMode} onChange={(e) => setModel(e.target.value)} placeholder="google/gemini-3.5-flash-lite" />
          </ModalField>
          <ModalField id="vision-fallback" label="Dự phòng (cách nhau dấu phẩy)" hint="Dùng khi model chính lỗi hoặc quá tải. Để trống nếu không cần.">
            <input id="vision-fallback" className="gc-input w-full" value={fallback} disabled={!view || hubMode} onChange={(e) => setFallback(e.target.value)} placeholder="anthropic/claude-sonnet-5-5" />
          </ModalField>
          {hubMode && <p className="text-[12px] text-amber-700">Cell đang ở chế độ config_source = hub: model do Hub quyết, ô này chỉ đọc.</p>}
          {legacySidecar && !hubMode && (
            <p className="text-[12px] text-slate-500">Cấu hình sidecar cũ (base URL + khoá riêng) sẽ được gỡ khi lưu — từ giờ chỉ dùng mục đích “vision”.</p>
          )}
        </>
      </ChainStep>

      <ChainStep index={2} title="Model chính tự đọc ảnh" enabled>
        <ModalField id="vision-mode" label="Chế độ" hint='Model chat có tự nhìn pixel không. Tự phát hiện cần endpoint khai báo capabilities.vision ở /models; nếu không, hãy tự chọn "Có"/"Không".'>
          <SelectMenu
            id="vision-mode"
            size="md"
            value={mode}
            options={(["auto", "on", "off"] as const).map((m) => ({ value: m, label: MODE_LABEL[m] }))}
            onChange={(v) => setMode(v as VisionSettings["mode"])}
          />
        </ModalField>
      </ChainStep>

      {status && (
        <div className={`rounded-xl border px-4 py-2.5 text-[13px] ${status.tone === "green" ? "border-emerald-100 bg-emerald-50 text-emerald-700" : "border-red-100 bg-red-50 text-red-700"}`}>{status.text}</div>
      )}
    </ToolModalShell>
  );
}
