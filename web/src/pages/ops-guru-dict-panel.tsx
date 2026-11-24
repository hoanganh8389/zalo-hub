/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-28 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL4 (doc 30 BM-9 "Từ khoá nào hay bắt nhầm thì sửa từ điển ngay từ màn này", doc 35 C-BM3) — panel gập / mở
// "📖 Từ điển khen / chê" trong view "⑩ Khen & chê": mỗi loại (khen / chê) là danh sách nhóm term THEO THỨ TỰ từ điển (nhóm đứng trước thắng), chip nhóm hiện số lần trúng
// 30 ngày (bấm ⇒ lọc bảng theo term đó, chip đang lọc được tô), chip cụm có × để bỏ, ô thêm cụm (tự xếp: không dấu ⇒ khớp mọi cách gõ, có dấu ⇒ chỉ khớp đúng dấu,
// emoji / mã sticker). "Lưu" ⇒ PUT /api/ops/guru-feedback/dict (máy chủ kiểm chặt, ghi nguyên tử, áp dụng ngay); "Về mặc định" ⇒ DELETE (xoá bản sửa).
// Logic thuần ở ops-guru-feedback-model.ts (có test). Light-only như phần còn lại của dashboard cell.
import { useEffect, useState } from "react";
import { request } from "../dashboard-api-client";
import { useConfirmDialog } from "../shared/confirm-dialog";
import { Badge, formatTime } from "../shared/ui-bits";
import { addPhrase, dictChanges, dictPayload, DICT_KIND_LABEL, DICT_LIST_HINT, DICT_LISTS, normalizeDict, removePhrase, termLabel, termsOfKind, customTermId, type DictKind, type DictModel } from "./ops-guru-feedback-model";

const DICT_URL = "/api/ops/guru-feedback/dict";

export function GuruDictPanel({ activeTerm, onPickTerm }: { activeTerm: string; onPickTerm: (term: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<DictModel | null>(null);
  const [draft, setDraft] = useState<DictModel | null>(null);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const { confirm, confirmDialog } = useConfirmDialog();

  // tải khi mở lần đầu (không tốn một lượt đọc audit 30 ngày cho người chỉ xem bảng)
  useEffect(() => {
    if (!open || saved) return;
    let stale = false;
    request<unknown>(DICT_URL)
      .then((r) => {
        if (stale) return;
        const m = normalizeDict(r);
        setSaved(m);
        setDraft(m);
      })
      .catch((e: unknown) => { if (!stale) setErr(e instanceof Error ? e.message : String(e)); });
    return () => { stale = true; };
  }, [open, saved]);

  const changes = saved && draft ? dictChanges(saved, draft) : { added: 0, removed: 0 };
  const dirty = changes.added + changes.removed > 0;

  async function apply(p: Promise<unknown>, okText: (r: Record<string, unknown>) => string) {
    setBusy(true);
    setErr("");
    setNote("");
    try {
      const r = (await p) as Record<string, unknown>;
      const m = normalizeDict(r);
      setSaved(m);
      setDraft(m);
      setNote(okText(r));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const save = () => draft && apply(request(DICT_URL, { method: "PUT", body: JSON.stringify(dictPayload(draft)) }), (r) => `Đã lưu (+${Number(r.added) || 0} / −${Number(r.removed) || 0}) — áp dụng ngay.`);
  async function reset() {
    const ok = await confirm({ title: "Về từ điển mặc định?", message: "Bản sửa ở DATA_DIR bị xoá; cell dùng lại từ điển đóng gói kèm bản build." });
    if (ok) await apply(request(DICT_URL, { method: "DELETE" }), () => "Đã về từ điển mặc định.");
  }

  return (
    <div className="gc-card mb-4 px-4 py-3.5" data-ops="gf-dict">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full items-center justify-between text-left" aria-expanded={open} data-ops="gf-dict-toggle">
        <span className="text-[13px] font-semibold text-ink">📖 Từ điển khen / chê</span>
        <span className="text-[12px] text-ink-soft">{open ? "▲ thu gọn" : "▼ mở để sửa từ khoá hay bắt nhầm"}</span>
      </button>
      {open && (
        <div className="mt-3 text-[13px]">
          {err && <div className="mb-2 text-red-600">Lỗi: {err}</div>}
          {!draft && !err && <div>Đang tải…</div>}
          {draft && saved && (
            <>
              <div className="mb-3 flex flex-wrap items-center gap-2 text-[12px] text-ink-soft">
                <Badge tone={saved.source === "data_dir" ? "blue" : "gray"}>{saved.source === "data_dir" ? "Bản sửa (DATA_DIR)" : "Mặc định (đóng gói)"}</Badge>
                {saved.updated_at && <span>sửa lúc {formatTime(saved.updated_at)}</span>}
                {saved.override_invalid && <Badge tone="amber">Tệp bản sửa hỏng — đang dùng mặc định</Badge>}
                <span>Số lần trúng: {saved.hits_days} ngày gần đây. Nhóm đứng trước thắng; chê thắng khen trong cùng một tin.</span>
              </div>
              {(["praise", "complaint"] as DictKind[]).map((kind) => (
                <DictKindBlock key={kind} kind={kind} draft={draft} setDraft={setDraft} activeTerm={activeTerm} onPickTerm={onPickTerm} />
              ))}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button type="button" disabled={busy || !dirty} onClick={() => void save()} className="rounded border border-brand-600 bg-brand-600 px-3 py-1 text-white disabled:opacity-40" data-ops="gf-dict-save">
                  Lưu
                </button>
                <button type="button" disabled={busy || !dirty} onClick={() => setDraft(saved)} className="rounded border border-line px-3 py-1 disabled:opacity-40">
                  Bỏ thay đổi
                </button>
                <button type="button" disabled={busy || saved.source !== "data_dir"} onClick={() => void reset()} className="rounded border border-line px-3 py-1 disabled:opacity-40" data-ops="gf-dict-reset">
                  Về mặc định
                </button>
                {dirty && <span className="text-[12px] text-amber-700">Chưa lưu: +{changes.added} / −{changes.removed}</span>}
                {note && <span className="text-[12px] text-green-700">{note}</span>}
              </div>
              <p className="mt-2 text-[12px] text-ink-soft">
                Cụm là chữ thường (literal), ≤ {draft.limits.str_max} ký tự. Áp dụng ngay ở tiến trình này; tiến trình cell khác đọc lại trong ≤ 5 phút. Cụm loại trừ (except) và cờ “chỉ tin ngắn” giữ nguyên.
              </p>
            </>
          )}
        </div>
      )}
      {confirmDialog}
    </div>
  );
}

function DictKindBlock({ kind, draft, setDraft, activeTerm, onPickTerm }: { kind: DictKind; draft: DictModel; setDraft: (m: DictModel) => void; activeTerm: string; onPickTerm: (term: string | null) => void }) {
  const [group, setGroup] = useState("");
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const rows = termsOfKind(draft, kind);
  const custom = customTermId(kind);
  function add() {
    const r = addPhrase(draft, kind, group, text);
    if (r.error) return setErr(r.error);
    setErr("");
    setText("");
    setDraft(r.model);
  }
  return (
    <div className="mb-3" data-ops={`gf-dict-${kind}`}>
      <h4 className="mb-1 text-[12px] font-semibold uppercase tracking-wider text-ink-soft">{DICT_KIND_LABEL[kind]}</h4>
      <ul className="space-y-1.5">
        {rows.map(({ term, hits }) => {
          const on = activeTerm === term.id;
          return (
            <li key={term.id} className={`flex flex-wrap items-center gap-1 rounded px-1 py-0.5 ${on ? "bg-brand-50 ring-1 ring-brand-600" : ""}`} data-term={term.id}>
              <button
                type="button"
                onClick={() => onPickTerm(on ? null : term.id)}
                title={on ? "Bỏ lọc term này" : `Lọc bảng theo ${term.id}`}
                className={`rounded-full border px-2 py-0.5 text-[12px] font-semibold ${on ? "border-brand-600 text-brand-600" : "border-line"}`}
              >
                {termLabel(term.id)} · <span className="tabular-nums">{hits}</span> lần
              </button>
              {DICT_LISTS.flatMap((l) =>
                term[l].map((v) => (
                  <span key={`${l}|${v}`} className="inline-flex items-center gap-0.5 rounded-full bg-tile px-2 py-0.5 text-[12px]" title={DICT_LIST_HINT[l]}>
                    {v}
                    {l === "accented" && <span className="text-[10px] text-ink-soft">(đúng dấu)</span>}
                    <button type="button" aria-label={`Bỏ "${v}"`} onClick={() => setDraft(removePhrase(draft, term.id, l, v))} className="ml-0.5 text-ink-soft hover:text-red-600">
                      ×
                    </button>
                  </span>
                )),
              )}
              {term.phrases.length + term.accented.length + term.emoji.length === 0 && <span className="text-[12px] text-amber-700">(hết cụm — nhóm bị bỏ khi lưu)</span>}
            </li>
          );
        })}
      </ul>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        <select value={group} onChange={(e) => setGroup(e.target.value)} className="rounded border border-line px-2 py-1 text-[12px]" aria-label="Nhóm nhận cụm mới">
          <option value="">{rows.some((r) => r.term.id === custom) ? termLabel(custom) : "nhóm mới"} ({custom})</option>
          {rows.filter((r) => r.term.id !== custom).map(({ term }) => (
            <option key={term.id} value={term.id}>
              {termLabel(term.id)}
            </option>
          ))}
        </select>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
          placeholder={kind === "praise" ? "thêm cụm khen…" : "thêm cụm chê…"}
          maxLength={draft.limits.str_max + 10}
          className="w-48 rounded border border-line px-2 py-1 text-[12px]"
          data-ops={`gf-dict-input-${kind}`}
        />
        <button type="button" onClick={add} className="rounded border border-line px-2 py-1 text-[12px] hover:bg-tile">
          Thêm
        </button>
        {err && <span className="text-[12px] text-red-600">{err}</span>}
      </div>
    </div>
  );
}
