// [2026-10-13 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B57 — "Bảng giá tay": giá USD / 1 triệu token cho model của hãng KHÔNG trả `usage.cost` từng lượt.
// Dùng khi lời gọi không có giá từ nhà cung cấp (thứ tự: giá hãng → bảng này → danh mục OpenRouter → 0). Dòng `*` = giá mặc định cho model không có dòng riêng.
// Sổ cái ghi `cost_source = manual`. Tối đa 200 dòng, số ≥ 0. Bảng màu sáng trắng/đen/đỏ, không có chế độ tối.
import { useEffect, useState } from "react";
import { request } from "../dashboard-api-client";

type Row = { model: string; input: string; output: string; cached: string };
type ApiRow = { model: string; input_usd_per_mtok: number; output_usd_per_mtok: number; cached_input_usd_per_mtok?: number };

const MAX_ROWS = 200;

const fromApi = (r: ApiRow): Row => ({ model: r.model, input: String(r.input_usd_per_mtok), output: String(r.output_usd_per_mtok), cached: r.cached_input_usd_per_mtok === undefined ? "" : String(r.cached_input_usd_per_mtok) });

const isNonNeg = (s: string) => s.trim() !== "" && Number.isFinite(Number(s)) && Number(s) >= 0;

/** Lỗi của dòng đầu tiên sai (hoặc null) - cùng luật với server */
export function loiBangGia(rows: Row[]): string | null {
  const seen = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    const n = i + 1;
    if (!r.model.trim()) return `Dòng ${n}: thiếu tên model (dùng * cho giá mặc định)`;
    const k = r.model.trim().toLowerCase();
    if (seen.has(k)) return `Dòng ${n}: model "${r.model.trim()}" bị trùng`;
    seen.add(k);
    if (!isNonNeg(r.input)) return `Dòng ${n}: giá input phải là số từ 0 trở lên`;
    if (!isNonNeg(r.output)) return `Dòng ${n}: giá output phải là số từ 0 trở lên`;
    if (r.cached.trim() !== "" && !isNonNeg(r.cached)) return `Dòng ${n}: giá input cache phải là số từ 0 trở lên`;
  }
  return null;
}

export function ManualPricesBlock() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    request<{ rows: ApiRow[] }>("/api/llm-manual-prices")
      .then((r) => setRows(r.rows.map(fromApi)))
      .catch((e: unknown) => {
        setRows([]);
        setMsg({ tone: "err", text: e instanceof Error ? e.message : "Không tải được bảng giá" });
      });
  }, []);

  if (rows === null) return null;

  const setRow = (i: number, patch: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const save = () => {
    const loi = loiBangGia(rows);
    if (loi) {
      setMsg({ tone: "err", text: loi });
      return;
    }
    setBusy(true);
    request<{ rows: ApiRow[] }>("/api/llm-manual-prices", {
      method: "POST",
      body: JSON.stringify({
        rows: rows.map((r) => ({
          model: r.model.trim(),
          input_usd_per_mtok: Number(r.input),
          output_usd_per_mtok: Number(r.output),
          ...(r.cached.trim() !== "" ? { cached_input_usd_per_mtok: Number(r.cached) } : {}),
        })),
      }),
    })
      .then((r) => {
        setRows(r.rows.map(fromApi));
        setMsg({ tone: "ok", text: "Đã lưu bảng giá" });
      })
      .catch((e: unknown) => setMsg({ tone: "err", text: e instanceof Error ? e.message : "Không lưu được" }))
      .finally(() => setBusy(false));
  };

  return (
    <div className="mt-8 border-t border-line pt-5" data-manual-prices="1">
      <div className="text-[15px] font-semibold text-ink">Bảng giá tay</div>
      <p className="mt-1 text-[12px] leading-[1.6] text-ink-soft">
        Giá USD cho 1 triệu token, dùng khi nhà cung cấp không trả giá theo từng lượt (mọi hãng ngoài OpenRouter). Không có dòng khớp và không có dòng <code>*</code> thì sổ cái ghi giá 0 và lượt đó hiện ở danh sách "thiếu giá".
      </p>

      {rows.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[620px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-line text-[11px] uppercase tracking-wider text-ink-soft">
                <th className="px-2 py-2 font-semibold">Model (hoặc *)</th>
                <th className="px-2 py-2 font-semibold">Input</th>
                <th className="px-2 py-2 font-semibold">Output</th>
                <th className="px-2 py-2 font-semibold">Input cache (tuỳ chọn)</th>
                <th className="px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-b border-line/60">
                  <td className="px-2 py-1.5">
                    <input className="gc-input w-full" value={r.model} aria-label={`Model dòng ${i + 1}`} onChange={(e) => setRow(i, { model: e.target.value })} placeholder="deepseek-chat" />
                  </td>
                  <td className="px-2 py-1.5">
                    <input className="gc-input w-24" inputMode="decimal" value={r.input} aria-label={`Giá input dòng ${i + 1}`} onChange={(e) => setRow(i, { input: e.target.value })} />
                  </td>
                  <td className="px-2 py-1.5">
                    <input className="gc-input w-24" inputMode="decimal" value={r.output} aria-label={`Giá output dòng ${i + 1}`} onChange={(e) => setRow(i, { output: e.target.value })} />
                  </td>
                  <td className="px-2 py-1.5">
                    <input className="gc-input w-24" inputMode="decimal" value={r.cached} aria-label={`Giá cache dòng ${i + 1}`} onChange={(e) => setRow(i, { cached: e.target.value })} />
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    <button type="button" className="rounded-lg px-2 py-1 text-[13px] text-red-600 hover:bg-red-50" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                      Xoá
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {msg && <p className={`mt-2 text-[13px] ${msg.tone === "ok" ? "text-emerald-600" : "text-red-600"}`}>{msg.text}</p>}

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={rows.length >= MAX_ROWS}
          className="rounded-lg border border-line bg-surface px-3 py-1.5 text-[13px] font-medium text-ink hover:bg-tile disabled:opacity-50"
          onClick={() => setRows([...rows, { model: rows.length === 0 ? "*" : "", input: "", output: "", cached: "" }])}
        >
          Thêm dòng
        </button>
        <button type="button" disabled={busy} className="rounded-lg bg-brand-500 px-4 py-1.5 text-[13px] font-medium text-white hover:bg-brand-600 disabled:opacity-50" onClick={save}>
          Lưu bảng giá
        </button>
        <span className="text-[12px] text-ink-soft">
          {rows.length}/{MAX_ROWS} dòng
        </span>
      </div>
    </div>
  );
}
