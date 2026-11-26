/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 07:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C10 — nhóm Cấu hình "Mô hình theo mục đích" (Q107-44: cell là nơi cấu hình LLM duy nhất).
// Mỗi mục đích: model chính · dự phòng (cách nhau dấu phẩy) · suy nghĩ · trần token. Một nút Lưu cho cả bảng (chính + dự phòng + suy nghĩ đi cùng nhau);
// mỗi lần lưu `config_version` tăng 1. Mục đích để trống = dùng model của "chat". Chỉ bảng màu sáng của dashboard (trắng · đen · đỏ).
// [2026-11-26 Johnny Chu - Chu Hoàng Anh] HAI CHẾ ĐỘ: (1) OpenRouter - bảng cũ, id kiểu `openai/gpt-5-mini`, `deepseek/…`; (2) OpenAI - bảng riêng, id của OpenAI Platform
// (`gpt-4.1-mini`). Chọn chế độ nào thì Cell dùng bảng đó; bảng kia giữ nguyên để đổi qua lại không mất cấu hình. Chế độ phải khớp "Base URL" ở trang Providers (cảnh báo bên dưới).
import { useCallback, useEffect, useState } from "react";
import { request } from "../dashboard-api-client";
import { isOpenAiBase, toOpenAiId } from "./llm-purposes-model";

type Mode = "openrouter" | "openai";
type Reasoning = "off" | "low" | "medium" | "high";
type PurposeRow = { id: string; primary: string; fallback: string[]; no_fallback: boolean; reasoning: Reasoning; max_tokens: number | null; core: boolean };
type Cred = { mode: Mode; active: boolean; base_url: string; model: string; has_key: boolean; key_masked: string; key_broken: boolean; defaults: { base_url: string; model: string } };
type TestResult = { ok: boolean; purpose: string; via: string; model: string; ms: number; detail: string; needs_confirm?: boolean };
type View = {
  credentials: Record<Mode, Cred>;
  config_source: "cell" | "hub";
  config_version: number;
  updated_at: string;
  provider_mode: Mode;
  profiles: Record<Mode, PurposeRow[]>;
  /** bảng OpenAI chưa từng lưu: `profiles.openai` đang là bộ mặc định (chưa lưu) */
  openai_is_default: boolean;
  defaults: { openai: PurposeRow[] };
  purposes: PurposeRow[];
  sort: string;
  limits: { tenant_concurrency: number; first_event_s: number };
};
type RowDraft = { primary: string; fallback: string; no_fallback: boolean; reasoning: Reasoning; max_tokens: string };
type Draft = { mode: Mode; rows: Record<Mode, Record<string, RowDraft>>; sort: string; concurrency: string; firstEvent: string };

const MODES: { value: Mode; title: string; desc: string }[] = [
  { value: "openrouter", title: "Theo OpenRouter", desc: "Bảng hiện tại. Id kiểu OpenRouter: openai/gpt-5-mini, deepseek/deepseek-v4.1-flash, google/gemini-2.5-flash… Trang Providers: Base URL https://openrouter.ai/api/v1 + khoá sk-or…" },
  { value: "openai", title: "Theo OpenAI (Platform API)", desc: "Bảng riêng, chọn model OpenAI cho từng mục đích: gpt-4.1-mini, gpt-5.6-luna… (không có tiền tố openai/). Trang Providers: Base URL https://api.openai.com/v1 + khoá OpenAI." },
];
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

const rowDraft = (p: PurposeRow): RowDraft => ({ primary: p.primary, fallback: p.fallback.join(", "), no_fallback: p.no_fallback, reasoning: p.reasoning, max_tokens: p.max_tokens === null ? "" : String(p.max_tokens) });
const rowsDraft = (rows: PurposeRow[]): Record<string, RowDraft> => Object.fromEntries(rows.map((p) => [p.id, rowDraft(p)]));

/**
 * [2026-11-26 Johnny Chu - Chu Hoàng Anh] Năm mục đích "đa phương thức" ở chế độ OpenAI: mỗi mục có CÁCH CẤU HÌNH CỤ THỂ (không phải cứ điền id model là chạy).
 * `tone: "set"` = điền ô model ở bảng này; `"elsewhere"` = ĐỂ TRỐNG ở bảng này, cấu hình ở trang khác.
 */
const OPENAI_SPECIFIC: Record<string, { tone: "set" | "elsewhere"; text: string }> = {
  embedding: { tone: "set", text: "Tìm kiếm theo nghĩa. Điền text-embedding-3-small (rẻ ~0.02 USD / triệu token), dùng khoá + Base URL ở trang Providers. Ô trống = tắt, chỉ tìm theo từ khoá. Đổi model sau này phải nhúng lại dữ liệu cũ." },
  vision: { tone: "set", text: "Đọc ảnh: gpt-4.1-mini (nhận ảnh, không tốn token suy nghĩ ẩn). Ô trống vẫn đọc được ảnh vì model của lượt tự nhìn; ô này chỉ để Cell biết model có mắt." },
  ocr: { tone: "set", text: "Đọc chữ trong ảnh / bản scan: gpt-4.1-mini. Ô trống thì dùng ô vision." },
  transcribe: { tone: "elsewhere", text: "ĐỂ TRỐNG. OpenAI chat không nhận âm thanh dạng file; phiên âm dùng STT riêng: trang Khoá công cụ ▸ giọng (STT): Base URL https://api.openai.com, model gpt-4o-mini-transcribe, khoá OpenAI." },
  image: { tone: "elsewhere", text: "ĐỂ TRỐNG. Vẽ / sửa ảnh dùng cấu hình riêng: trang Khoá công cụ ▸ ảnh (Vẽ ảnh): Base URL https://api.openai.com, model gpt-image-1, khoá OpenAI. Sửa ảnh gửi tới /v1/images/edits." },
};

function toDraft(v: View): Draft {
  return {
    mode: v.provider_mode,
    rows: { openrouter: rowsDraft(v.profiles.openrouter), openai: rowsDraft(v.profiles.openai) },
    sort: v.sort,
    concurrency: String(v.limits.tenant_concurrency),
    firstEvent: String(v.limits.first_event_s),
  };
}

const payloadOf = (rows: Record<string, RowDraft>) =>
  Object.fromEntries(
    Object.entries(rows).map(([id, r]) => [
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

export function LlmPurposesSection() {
  const [view, setView] = useState<View | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [baseUrl, setBaseUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loi, setLoi] = useState("");
  const [ok, setOk] = useState("");
  const [credDraft, setCredDraft] = useState<Record<Mode, { base_url: string; model: string; api_key: string }>>({ openrouter: { base_url: "", model: "", api_key: "" }, openai: { base_url: "", model: "", api_key: "" } });
  const [tests, setTests] = useState<Record<string, TestResult | "running">>({});

  const load = useCallback(() => {
    request<View>("/api/llm-purposes")
      .then((v) => {
        setView(v);
        setDraft(toDraft(v));
        setCredDraft({ openrouter: { base_url: v.credentials.openrouter.base_url, model: v.credentials.openrouter.model, api_key: "" }, openai: { base_url: v.credentials.openai.base_url, model: v.credentials.openai.model, api_key: "" } });
        setLoi("");
      })
      .catch((e: Error) => setLoi(e.message));
    // Base URL của trang Providers: để cảnh báo khi chế độ không khớp (không chặn việc lưu)
    request<{ baseUrl?: string }>("/api/provider")
      .then((p) => setBaseUrl(p.baseUrl ?? ""))
      .catch(() => setBaseUrl(null));
  }, []);
  useEffect(load, [load]);

  if (!view || !draft) return loi ? <p className="text-[13px] text-red-700">{loi}</p> : <p className="text-[13px] text-ink-soft">Đang tải…</p>;

  const hubMode = view.config_source === "hub";
  const mode = draft.mode;
  const rows = draft.rows[mode];
  const list = view.profiles[mode];
  const set = (id: string, patch: Partial<RowDraft>) => {
    setOk("");
    setDraft({ ...draft, rows: { ...draft.rows, [mode]: { ...rows, [id]: { ...rows[id]!, ...patch } } } });
  };
  const pickMode = (m: Mode) => {
    setOk("");
    setDraft({ ...draft, mode: m });
  };

  /** Điền bảng OpenAI từ bảng OpenRouter: chỉ lấy các id `openai/…` (bỏ tiền tố), id hãng khác để trống. Không đụng ô OpenAI đã có chữ. */
  const fillFromOpenRouter = () => {
    setOk("");
    const next: Record<string, RowDraft> = { ...draft.rows.openai };
    for (const [id, src] of Object.entries(draft.rows.openrouter)) {
      const cur = next[id];
      if (!cur || cur.primary.trim() !== "" || cur.fallback.trim() !== "") continue;
      const primary = toOpenAiId(src.primary) ?? "";
      const fallback = src.fallback.split(",").map((s) => toOpenAiId(s)).filter((s): s is string => !!s && s !== primary);
      if (!primary && fallback.length === 0) continue;
      next[id] = { ...cur, primary, fallback: fallback.join(", "), reasoning: src.reasoning, max_tokens: src.max_tokens };
    }
    setDraft({ ...draft, rows: { ...draft.rows, openai: next } });
  };

  /** Đặt cả bảng OpenAI về bộ mặc định tối ưu (rẻ, đọc ảnh tốt) của Cell; ghi đè mọi ô của bảng OpenAI đang sửa (chưa lưu cho tới khi bấm Lưu). */
  const resetOpenAiDefaults = () => {
    setOk("");
    setDraft({ ...draft, rows: { ...draft.rows, openai: rowsDraft(view.defaults.openai) } });
  };

  const saveCred = async (m: Mode) => {
    setLoi("");
    setOk("");
    try {
      const c = credDraft[m];
      const v = await request<View & { ok: true }>("/api/llm-purposes/credentials", { method: "POST", body: JSON.stringify({ mode: m, base_url: c.base_url, model: c.model, api_key: c.api_key }) });
      setView(v);
      setCredDraft({ ...credDraft, [m]: { base_url: v.credentials[m].base_url, model: v.credentials[m].model, api_key: "" } });
      setOk(`Đã lưu khoá + địa chỉ cho ${m === "openai" ? "OpenAI" : "OpenRouter"}. Đổi qua lại giữa hai bên không phải nhập lại.`);
    } catch (e) {
      setLoi((e as Error).message);
    }
  };

  const runTest = async (m: Mode, purpose: string, model: string, reasoning: Reasoning, confirm = false) => {
    const k = m + ":" + purpose;
    setTests((t) => ({ ...t, [k]: "running" }));
    try {
      const res = await request<TestResult>("/api/llm-purposes/test", { method: "POST", body: JSON.stringify({ mode: m, purpose, model: model.trim() || undefined, reasoning, confirm }) });
      setTests((t) => ({ ...t, [k]: res }));
      if (res.needs_confirm && window.confirm(res.detail)) void runTest(m, purpose, model, reasoning, true);
    } catch (e) {
      setTests((t) => ({ ...t, [k]: { ok: false, purpose, via: "none", model, ms: 0, detail: (e as Error).message } }));
    }
  };

  const save = async () => {
    if (busy || hubMode) return;
    setBusy(true);
    setLoi("");
    setOk("");
    try {
      const v = await request<View & { ok: true }>("/api/llm-purposes", {
        method: "POST",
        body: JSON.stringify({
          provider_mode: draft.mode,
          purposes: payloadOf(draft.rows.openrouter),
          openai_purposes: payloadOf(draft.rows.openai),
          sort: draft.sort,
          tenant_concurrency: Number(draft.concurrency),
          first_event_s: Number(draft.firstEvent),
        }),
      });
      setView(v);
      setDraft(toDraft(v));
      setOk(`Đã lưu. Đang dùng bảng "${v.provider_mode === "openai" ? "OpenAI" : "OpenRouter"}", config_version = ${v.config_version}.`);
    } catch (e) {
      setLoi((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const onOpenAiBase = baseUrl !== null && isOpenAiBase(baseUrl);
  const mismatch =
    baseUrl === null || baseUrl === ""
      ? null
      : mode === "openai" && !onOpenAiBase
        ? { tone: "red" as const, text: `Bạn chọn bảng OpenAI nhưng trang Providers đang trỏ ${baseUrl}. Id kiểu "gpt-4.1-mini" sẽ không chạy ở đó: đổi Base URL thành https://api.openai.com/v1 và nhập khoá OpenAI ở trang Providers.` }
        : mode === "openrouter" && onOpenAiBase
          ? { tone: "amber" as const, text: "Trang Providers đang trỏ OpenAI trực tiếp: ở bảng OpenRouter, Cell chỉ dùng các id openai/… (đã bỏ tiền tố), id hãng khác (deepseek/, google/, qwen/…) bị bỏ qua và rơi về model của trang Providers. Muốn chọn model OpenAI riêng cho từng mục đích, chọn \"Theo OpenAI\"." }
          : null;

  return (
    <div className="grid gap-4" data-llm-purposes="1" data-llm-mode={mode}>
      {loi && <div className="rounded-xl border border-red-100 bg-red-50 px-4 py-2.5 text-[13px] text-red-700">{loi}</div>}
      {ok && <div className="rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-2.5 text-[13px] text-emerald-700">{ok}</div>}
      {hubMode && (
        <div className="rounded-xl border border-red-100 bg-red-50 px-4 py-2.5 text-[13px] text-red-700">
          Cell đang ở chế độ <strong>config_source = hub</strong> (đường lùi): cấu hình theo mục đích do Hub quyết, bảng này chỉ đọc.
        </div>
      )}

      <div className="gc-card grid gap-3 p-4" data-llm-mode-picker="1">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">Chọn mô hình theo mục đích từ</div>
        <div className="grid gap-2 md:grid-cols-2">
          {MODES.map((m) => (
            <label key={m.value} className={`flex cursor-pointer items-start gap-3 rounded-xl border px-4 py-3 ${mode === m.value ? "border-brand-500 bg-tile" : "border-line"} ${hubMode ? "opacity-60" : ""}`}>
              <input type="radio" name="llm-mode" className="mt-1" disabled={hubMode} checked={mode === m.value} onChange={() => pickMode(m.value)} />
              <span>
                <span className="block text-[14px] font-semibold text-ink">
                  {m.title}
                  {view.provider_mode === m.value && <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">đang dùng</span>}
                </span>
                <span className="mt-0.5 block text-[12px] text-ink-soft">{m.desc}</span>
              </span>
            </label>
          ))}
        </div>
        {mismatch && (
          <div className={`rounded-xl border px-4 py-2.5 text-[13px] ${mismatch.tone === "red" ? "border-red-100 bg-red-50 text-red-700" : "border-amber-200 bg-amber-50 text-amber-800"}`} data-llm-mode-mismatch={mismatch.tone}>
            {mismatch.text}
          </div>
        )}
        {draft.mode !== view.provider_mode && <div className="text-[12px] text-ink-soft">Chưa lưu: bấm Lưu để Cell chuyển sang bảng này.</div>}
        {mode === "openai" && view.openai_is_default && (
          <div className="rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-2.5 text-[12px] text-emerald-800" data-llm-openai-default-note="1">
            Bảng OpenAI đang hiện <strong>bộ mặc định tối ưu</strong> (chưa lưu): đầu não gpt-6-luna (rẻ, mạnh, đọc ảnh), đọc ảnh / OCR / JSON gpt-4.1-mini, việc nhẹ gpt-4o-mini. Bấm Lưu để dùng, hoặc sửa từng ô trước khi lưu.
          </div>
        )}
      </div>

      <div className="gc-card grid gap-3 p-4" data-llm-credentials="1">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">Khoá API của hai bên (lưu song song, đổi qua lại không phải nhập lại)</div>
        <div className="grid gap-3 md:grid-cols-2">
          {(["openrouter", "openai"] as Mode[]).map((m) => {
            const c = view.credentials[m];
            const d = credDraft[m];
            const upd = (patch: Partial<typeof d>) => setCredDraft({ ...credDraft, [m]: { ...d, ...patch } });
            const t = tests[m + ":chat"];
            return (
              <div key={m} className={`grid gap-2 rounded-xl border p-3 ${mode === m ? "border-brand-500" : "border-line"}`} data-llm-cred={m}>
                <div className="text-[13px] font-semibold text-ink">
                  {m === "openai" ? "OpenAI" : "OpenRouter"}
                  {c.active && <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">đang chạy</span>}
                  <span className={`ml-2 text-[11px] font-normal ${c.has_key && !c.key_broken ? "text-emerald-700" : "text-red-700"}`}>{c.key_broken ? "khoá hỏng, nhập lại" : c.has_key ? `đã có khoá ${c.key_masked}` : "chưa có khoá"}</span>
                </div>
                <label className="grid gap-1 text-[12px] text-ink-soft">Base URL<input className="gc-input" disabled={hubMode} value={d.base_url} onChange={(e) => upd({ base_url: e.target.value })} /></label>
                <label className="grid gap-1 text-[12px] text-ink-soft">Model mặc định (cho mục đích để trống)<input className="gc-input" disabled={hubMode} value={d.model} onChange={(e) => upd({ model: e.target.value })} /></label>
                <label className="grid gap-1 text-[12px] text-ink-soft">Khoá API (để trống = giữ khoá cũ)<input className="gc-input" type="password" autoComplete="off" disabled={hubMode} placeholder={m === "openai" ? "sk-…" : "sk-or-…"} value={d.api_key} onChange={(e) => upd({ api_key: e.target.value })} /></label>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" disabled={hubMode} className="rounded-lg border border-brand-500 px-3 py-1.5 text-[12px] font-semibold text-brand-600 hover:bg-tile disabled:opacity-50" onClick={() => void saveCred(m)}>Lưu khoá</button>
                  <button type="button" className="rounded-lg border border-line px-3 py-1.5 text-[12px] hover:bg-tile disabled:opacity-50" disabled={!c.has_key} onClick={() => void runTest(m, "chat", d.model, "off")}>Test kết nối</button>
                  {t === "running" ? <span className="text-[12px] text-ink-soft">đang thử…</span> : t ? <span className={`text-[12px] ${t.ok ? "text-emerald-700" : "text-red-700"}`}>{t.ok ? "ĐẠT" : "KHÔNG ĐẠT"} · {t.detail}</span> : null}
                </div>
              </div>
            );
          })}
        </div>
        <div className="text-[12px] text-ink-soft">Muốn chuyển bên khác: nhập và lưu khoá bên đó trước, chọn bảng ở trên rồi bấm Lưu. Chưa có khoá thì Cell từ chối chuyển (không để khoá hãng này chạy sang địa chỉ hãng kia).</div>
      </div>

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
          <select className="gc-input w-64" disabled={hubMode || mode === "openai"} value={draft.sort} onChange={(e) => setDraft({ ...draft, sort: e.target.value })}>
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          {mode === "openai" && <span className="text-[11px]">Chỉ áp dụng cho OpenRouter.</span>}
        </label>
        <label className="grid gap-1 text-[12px] text-ink-soft">
          Lời gọi LLM đồng thời tối đa / khách
          <input className="gc-input w-28" inputMode="numeric" disabled={hubMode} value={draft.concurrency} onChange={(e) => setDraft({ ...draft, concurrency: e.target.value })} />
        </label>
        <label className="grid gap-1 text-[12px] text-ink-soft">
          Chờ phản hồi đầu của nhà cung cấp (giây, 5…300)
          <input className="gc-input w-28" inputMode="numeric" disabled={hubMode} value={draft.firstEvent} onChange={(e) => setDraft({ ...draft, firstEvent: e.target.value })} />
        </label>
        {mode === "openai" && (
          <>
            <button type="button" disabled={hubMode} className="rounded-lg border border-brand-500 px-3 py-2 text-[12px] font-semibold text-brand-600 hover:bg-tile disabled:opacity-50" onClick={resetOpenAiDefaults} data-llm-openai-defaults="1">
              Đặt về bộ mặc định tối ưu
            </button>
            <button type="button" disabled={hubMode} className="rounded-lg border border-line px-3 py-2 text-[12px] hover:bg-tile disabled:opacity-50" onClick={fillFromOpenRouter} data-llm-fill-from-openrouter="1">
              Điền từ bảng OpenRouter (chỉ lấy id openai/…, ô đã có chữ giữ nguyên)
            </button>
          </>
        )}
      </div>

      <div className="gc-card overflow-x-auto p-0">
        <table className="w-full min-w-[920px] text-left text-[13px]">
          <thead>
            <tr className="border-b border-line text-[11px] uppercase tracking-wider text-ink-soft">
              {["Mục đích", mode === "openai" ? "Model OpenAI chính" : "Model chính", "Dự phòng (cách nhau dấu phẩy)", "Chỉ dùng chính", "Suy nghĩ", "Trần token", "Thử"].map((h) => (
                <th key={h} className="whitespace-nowrap px-3 py-2 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.map((p) => {
              const r = rows[p.id]!;
              return (
                <tr key={p.id} className="border-b border-line/60" data-llm-purpose={p.id}>
                  <td className="px-3 py-2 align-top">
                    <div className="font-medium text-ink">{p.id}</div>
                    {HINTS[p.id] && <div className="text-[11px] text-ink-soft">{HINTS[p.id]}</div>}
                    {mode === "openai" && OPENAI_SPECIFIC[p.id] && (
                      <div className={`mt-1 max-w-[340px] rounded-lg border px-2 py-1 text-[11px] ${OPENAI_SPECIFIC[p.id]!.tone === "set" ? "border-emerald-100 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-800"}`} data-llm-openai-specific={p.id}>
                        {OPENAI_SPECIFIC[p.id]!.text}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <input
                      className="gc-input w-64"
                      disabled={hubMode}
                      placeholder={p.id === "chat" ? (mode === "openai" ? "vd gpt-4.1-mini" : "vd openai/gpt-5-mini") : "để trống = như chat"}
                      value={r.primary}
                      onChange={(e) => set(p.id, { primary: e.target.value })}
                    />
                  </td>
                  <td className="px-3 py-2">
                    <input className="gc-input w-72" disabled={hubMode} placeholder={mode === "openai" ? "vd gpt-4o-mini" : ""} value={r.fallback} onChange={(e) => set(p.id, { fallback: e.target.value })} />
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
                  <td className="px-3 py-2 align-top" data-llm-test={p.id}>
                    <button type="button" className="rounded-lg border border-line px-2 py-1 text-[12px] hover:bg-tile disabled:opacity-50" disabled={!view.credentials[mode].has_key} onClick={() => void runTest(mode, p.id, r.primary, r.reasoning)}>Thử</button>
                    {tests[mode + ":" + p.id] === "running" ? <div className="mt-1 text-[11px] text-ink-soft">đang thử…</div> : (() => { const t = tests[mode + ":" + p.id] as TestResult | undefined; return t ? <div className={`mt-1 max-w-[260px] text-[11px] ${t.ok ? "text-emerald-700" : "text-red-700"}`}>{t.ok ? "ĐẠT" : "KHÔNG ĐẠT"} · {t.model} · {t.ms} ms · {t.detail}</div> : null; })()}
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
        <span className="text-[12px] text-ink-soft">Có hiệu lực ngay cho lời gọi kế tiếp. Mục đích lạ dùng model của &quot;chat&quot;. Lưu giữ cả hai bảng.</span>
      </div>
    </div>
  );
}
