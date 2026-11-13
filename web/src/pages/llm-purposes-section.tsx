/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 07:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C10 — nhóm Cấu hình "Mô hình theo mục đích" (Q107-44: cell là nơi cấu hình LLM duy nhất).
// Mỗi mục đích: model chính · dự phòng (cách nhau dấu phẩy) · suy nghĩ · trần token. Một nút Lưu cho cả bảng (chính + dự phòng + suy nghĩ đi cùng nhau);
// mỗi lần lưu `config_version` tăng 1. Mục đích để trống = dùng model của "chat". Chỉ bảng màu sáng của dashboard (trắng · đen · đỏ).
import { useCallback, useEffect, useState } from "react";
import { request } from "../dashboard-api-client";

type Reasoning = "off" | "low" | "medium" | "high";
type PurposeRow = { id: string; primary: string; fallback: string[]; no_fallback: boolean; reasoning: Reasoning; max_tokens: number | null; core: boolean };
type View = {
  config_source: "cell" | "hub";
  config_version: number;
  updated_at: string;
  purposes: PurposeRow[];
  sort: string;
  limits: { tenant_concurrency: number; first_event_s: number };
};
type RowDraft = { primary: string; fallback: string; no_fallback: boolean; reasoning: Reasoning; max_tokens: string };
type Draft = { rows: Record<string, RowDraft>; sort: string; concurrency: string; firstEvent: string };

const SORTS: { value: string; label: string }[] = [
  { value: "", label: "Mặc định của nhà cung cấp" },
  { value: "price", label: "Rẻ nhất trước" },
  { value: "throughput", label: "Nhanh (thông lượng) trước" },
  { value: "latency", label: "Độ trễ thấp trước" },
];
const REASONING: { value: Reasoning; label: string }[] = [
  { value: "off", label: "Tắt" },
  { value: "low", label: "Thấp" },
  { value: "medium", label: "Vừa" },
  { value: "high", label: "Cao" },
];
const HINTS: Record<string, string> = {
  chat: "mặc định cho mục đích lạ",
  fast: "việc nhẹ, cần nhanh",
  router: "chọn sổ tay / điều hướng",
  json: "đầu ra JSON có cấu trúc",
  reasoning: "suy luận sâu",
  answer: "câu trả lời cuối cho khách",
  agent: "agent gọi công cụ",
  vision: "đọc ảnh",
  ocr: "đọc chữ trong ảnh / bản scan (dự phòng: vision ⇒ sidecar)", // [2026-10-25 09:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-C4 — ô purpose ocr (danh sách purpose do cell-llm-config quyết)
  image: "tạo ảnh",
  rerank: "xếp hạng lại kết quả",
  embedding: "vector nhúng (tìm kiếm ngữ nghĩa)",
  transcribe: "chuyển giọng nói thành chữ",
  summary: "tóm tắt hội thoại",
  bot_zalo: "bot trả lời Zalo",
  harness_job: "việc nền của harness",
  code: "viết / sửa code",
  planner: "(cũ) lập kế hoạch — ô \"plan\" trống thì việc nền đọc ô này",
  plan: "lập kế hoạch việc nền nhiều bước (trống = ô planner, rồi tới chat)", // [2026-10-21 11:27 PM Johnny Chu - Chu Hoàng Anh] S127-B18a
  review: "soát sản phẩm của việc nền trước khi giao (trống = chat)",
  executor: "thực thi từng bước",
  slot_extract: "trích thông tin đơn hàng",
  slide: "tạo slide",
};

function toDraft(v: View): Draft {
  return {
    rows: Object.fromEntries(
      v.purposes.map((p) => [p.id, { primary: p.primary, fallback: p.fallback.join(", "), no_fallback: p.no_fallback, reasoning: p.reasoning, max_tokens: p.max_tokens === null ? "" : String(p.max_tokens) }]),
    ),
    sort: v.sort,
    concurrency: String(v.limits.tenant_concurrency),
    firstEvent: String(v.limits.first_event_s),
  };
}

export function LlmPurposesSection() {
  const [view, setView] = useState<View | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [loi, setLoi] = useState("");
  const [ok, setOk] = useState("");

  const load = useCallback(() => {
    request<View>("/api/llm-purposes")
      .then((v) => {
        setView(v);
        setDraft(toDraft(v));
        setLoi("");
      })
      .catch((e: Error) => setLoi(e.message));
  }, []);
  useEffect(load, [load]);

  if (!view || !draft) return loi ? <p className="text-[13px] text-red-700">{loi}</p> : <p className="text-[13px] text-ink-soft">Đang tải…</p>;

  const hubMode = view.config_source === "hub";
  const set = (id: string, patch: Partial<RowDraft>) => {
    setOk("");
    setDraft({ ...draft, rows: { ...draft.rows, [id]: { ...draft.rows[id]!, ...patch } } });
  };

  const save = async () => {
    if (busy || hubMode) return;
    setBusy(true);
    setLoi("");
    setOk("");
    try {
      const purposes = Object.fromEntries(
        Object.entries(draft.rows).map(([id, r]) => [
          id,
          {
            primary: r.primary.trim(),
            fallback: r.fallback.split(",").map((s) => s.trim()).filter(Boolean),
            no_fallback: r.no_fallback,
            reasoning: r.reasoning,
            max_tokens: r.max_tokens.trim() === "" ? null : Number(r.max_tokens),
          },
        ]),
      );
      const v = await request<View & { ok: true }>("/api/llm-purposes", {
        method: "POST",
        body: JSON.stringify({ purposes, sort: draft.sort, tenant_concurrency: Number(draft.concurrency), first_event_s: Number(draft.firstEvent) }),
      });
      setView(v);
      setDraft(toDraft(v));
      setOk(`Đã lưu. config_version = ${v.config_version}.`);
    } catch (e) {
      setLoi((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-4" data-llm-purposes="1">
      {loi && <div className="rounded-xl border border-red-100 bg-red-50 px-4 py-2.5 text-[13px] text-red-700">{loi}</div>}
      {ok && <div className="rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-2.5 text-[13px] text-emerald-700">{ok}</div>}
      {hubMode && (
        <div className="rounded-xl border border-red-100 bg-red-50 px-4 py-2.5 text-[13px] text-red-700">
          Cell đang ở chế độ <strong>config_source = hub</strong> (đường lùi): cấu hình theo mục đích do Hub quyết, bảng này chỉ đọc.
        </div>
      )}

      <div className="gc-card flex flex-wrap items-end gap-4 p-4">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">config_version</div>
          <div className="mt-1 text-[20px] font-bold text-ink tabular-nums" data-llm-config-version={view.config_version}>
            {view.config_version}
          </div>
          {view.updated_at && <div className="text-[12px] text-ink-soft">lưu lúc {new Date(view.updated_at).toLocaleString("vi-VN")}</div>}
        </div>
        <label className="grid gap-1 text-[12px] text-ink-soft">
          Ưu tiên nhà cung cấp (OpenRouter sort)
          <select className="gc-input w-64" disabled={hubMode} value={draft.sort} onChange={(e) => setDraft({ ...draft, sort: e.target.value })}>
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-[12px] text-ink-soft">
          Lời gọi LLM đồng thời tối đa / khách
          <input className="gc-input w-28" inputMode="numeric" disabled={hubMode} value={draft.concurrency} onChange={(e) => setDraft({ ...draft, concurrency: e.target.value })} />
        </label>
        <label className="grid gap-1 text-[12px] text-ink-soft">
          Chờ phản hồi đầu của nhà cung cấp (giây, 5…300)
          <input className="gc-input w-28" inputMode="numeric" disabled={hubMode} value={draft.firstEvent} onChange={(e) => setDraft({ ...draft, firstEvent: e.target.value })} />
        </label>
      </div>

      <div className="gc-card overflow-x-auto p-0">
        <table className="w-full min-w-[920px] text-left text-[13px]">
          <thead>
            <tr className="border-b border-line text-[11px] uppercase tracking-wider text-ink-soft">
              {["Mục đích", "Model chính", "Dự phòng (cách nhau dấu phẩy)", "Chỉ dùng chính", "Suy nghĩ", "Trần token"].map((h) => (
                <th key={h} className="whitespace-nowrap px-3 py-2 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {view.purposes.map((p) => {
              const r = draft.rows[p.id]!;
              return (
                <tr key={p.id} className="border-b border-line/60" data-llm-purpose={p.id}>
                  <td className="px-3 py-2 align-top">
                    <div className="font-medium text-ink">{p.id}</div>
                    {HINTS[p.id] && <div className="text-[11px] text-ink-soft">{HINTS[p.id]}</div>}
                  </td>
                  <td className="px-3 py-2">
                    <input className="gc-input w-64" disabled={hubMode} placeholder={p.id === "chat" ? "vd openai/gpt-5-mini" : "để trống = như chat"} value={r.primary} onChange={(e) => set(p.id, { primary: e.target.value })} />
                  </td>
                  <td className="px-3 py-2">
                    <input className="gc-input w-72" disabled={hubMode} value={r.fallback} onChange={(e) => set(p.id, { fallback: e.target.value })} />
                  </td>
                  <td className="px-3 py-2 text-center">
                    <input type="checkbox" disabled={hubMode} checked={r.no_fallback} onChange={(e) => set(p.id, { no_fallback: e.target.checked })} aria-label={`${p.id}: không dùng dự phòng`} />
                  </td>
                  <td className="px-3 py-2">
                    <select className="gc-input w-24" disabled={hubMode} value={r.reasoning} onChange={(e) => set(p.id, { reasoning: e.target.value as Reasoning })}>
                      {REASONING.map((x) => (
                        <option key={x.value} value={x.value}>
                          {x.label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3 py-2">
                    <input className="gc-input w-24" inputMode="numeric" disabled={hubMode} placeholder="—" value={r.max_tokens} onChange={(e) => set(p.id, { max_tokens: e.target.value.replace(/[^\d]/g, "") })} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex items-center gap-3">
        <button type="button" disabled={busy || hubMode} className="rounded-lg bg-brand-500 px-4 py-2 text-[13px] font-semibold text-white hover:bg-brand-600 disabled:opacity-50" onClick={() => void save()}>
          {busy ? "Đang lưu…" : "Lưu"}
        </button>
        <button type="button" className="rounded-lg border border-line px-4 py-2 text-[13px] hover:bg-tile" onClick={load}>
          Tải lại
        </button>
        <span className="text-[12px] text-ink-soft">Có hiệu lực ngay cho lời gọi kế tiếp. Mục đích lạ dùng model của &quot;chat&quot;.</span>
      </div>
    </div>
  );
}
