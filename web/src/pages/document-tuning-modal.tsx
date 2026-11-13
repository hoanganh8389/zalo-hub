import { useEffect, useState } from "react";
import type { AccountTuningItem, TuningDef } from "../dashboard-api-client";
import { api, ApiError } from "../dashboard-api-client";
import { ModalField, modalButton, ToolModalShell } from "./tool-settings-modal-shell";

/**
 * Z8-7 (D85-11 follow-up, 2026-10-02): đè nhóm "Tạo file tài liệu" (trần
 * khối/dòng/ký tự/sheet/slide/số file mỗi giờ/thời gian in PDF) riêng cho MỘT
 * account, đứng trên cấu hình chung ở trang Cấu hình chung (Tuning).
 *
 * Mỗi tham số có 2 chế độ: "dùng mặc định cell" (gửi `null`, xóa dòng đè) hoặc
 * "đặt riêng cho số này" (ô số, cùng min/max với trang Cấu hình chung - đọc từ
 * `TUNING_DEFS` qua API, không chép tay danh mục ở đây).
 */

type Mode = "default" | "custom";

export function DocumentTuningModal({
  accountId,
  accountLabel,
  onClose,
  onSaved,
}: {
  accountId: string;
  accountLabel: string;
  onClose: () => void;
  onSaved: (items: AccountTuningItem[]) => void;
}) {
  const [defs, setDefs] = useState<Record<string, TuningDef> | null>(null);
  const [items, setItems] = useState<AccountTuningItem[] | null>(null);
  const [mode, setMode] = useState<Record<string, Mode>>({});
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let huy = false;
    api.tuning
      .accountGet(accountId)
      .then((res) => {
        if (huy) return;
        setDefs(res.defs);
        setItems(res.items);
        const m: Record<string, Mode> = {};
        const d: Record<string, string> = {};
        for (const it of res.items) {
          m[it.key] = it.overridden ? "custom" : "default";
          d[it.key] = String(it.overridden ? it.value : it.cellValue);
        }
        setMode(m);
        setDraft(d);
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e)))
      .finally(() => !huy && setLoading(false));
    return () => {
      huy = true;
    };
  }, [accountId]);

  async function save() {
    if (!items) return;
    setSaving(true);
    setError("");
    try {
      const values: Record<string, number | null> = {};
      for (const it of items) {
        values[it.key] = mode[it.key] === "custom" ? Number(draft[it.key]) : null;
      }
      const res = await api.tuning.accountSave(accountId, values);
      onSaved(res.items);
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <ToolModalShell
      title="Trần kích thước tài liệu riêng cho số này"
      subtitle={`Đè nhóm "Tạo file tài liệu" của ${accountLabel}, đứng trên cấu hình chung ở trang Cấu hình chung. Để trống (dùng mặc định cell) ở mục nào thì mục đó lấy giá trị trang Cấu hình chung.`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={modalButton.cancel} onClick={onClose} disabled={saving}>
            Hủy
          </button>
          <button type="button" className={modalButton.primary} onClick={() => void save()} disabled={saving || loading}>
            {saving ? "Đang lưu..." : "Lưu"}
          </button>
        </>
      }
    >
      {error && (
        <div className="rounded-xl border border-red-100 bg-red-50 px-4 py-2.5 text-[13px] text-red-700">
          {error}
        </div>
      )}

      {loading || !items || !defs ? (
        <p className="text-[13px] text-ink-soft">Đang tải...</p>
      ) : (
        items.map((it) => {
          const def = defs[it.key];
          if (!def || def.kind !== "number") return null;
          const id = `doc-tuning-${accountId}-${it.key}`;
          return (
            <ModalField key={it.key} id={id} label={def.label} hint={def.hint || undefined}>
              <div className="space-y-2">
                <label className="flex items-center gap-2 text-[13px] text-ink">
                  <input
                    type="radio"
                    name={`mode-${it.key}`}
                    checked={mode[it.key] !== "custom"}
                    onChange={() => setMode((m) => ({ ...m, [it.key]: "default" }))}
                  />
                  Dùng mặc định cell ({Number(it.cellValue).toLocaleString("vi-VN")}
                  {def.unit ? ` ${def.unit}` : ""})
                </label>
                <label className="flex items-center gap-2 text-[13px] text-ink">
                  <input
                    type="radio"
                    name={`mode-${it.key}`}
                    checked={mode[it.key] === "custom"}
                    onChange={() => setMode((m) => ({ ...m, [it.key]: "custom" }))}
                  />
                  Đặt riêng cho số này
                </label>
                {mode[it.key] === "custom" && (
                  <div className="flex items-center gap-2 pl-6">
                    <input
                      id={id}
                      type="number"
                      className="gc-input w-28 shrink-0"
                      min={def.min}
                      max={def.max}
                      value={draft[it.key] ?? ""}
                      onChange={(e) => setDraft((d) => ({ ...d, [it.key]: e.target.value }))}
                    />
                    {def.unit && <span className="whitespace-nowrap text-[13px] text-ink-soft">{def.unit}</span>}
                    <span className="whitespace-nowrap text-[11px] text-ink-soft/70">
                      ({def.min.toLocaleString("vi-VN")} - {def.max.toLocaleString("vi-VN")})
                    </span>
                  </div>
                )}
              </div>
            </ModalField>
          );
        })
      )}
    </ToolModalShell>
  );
}
