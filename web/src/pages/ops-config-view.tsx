/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 11:54 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-U4 (doc 50 ④, mockup ④, R-CONFIG-MATRIX) — "④ Cấu hình Augmented LLM" of the Điều phối page.
//
// ONE matrix of agent-config@1: rows = what an agent runs with (model per purpose · limits · memory · tools), columns = Cell mặc định, then every number
// grouped by tenant. A faded "↳ value" = inherited, bold = overridden on that layer, 🔒 = locked (plan of the tenant, or a fixed rule). Editable cells
// (the limits and the staff switch) are marked first ⇒ "N thay đổi" ⇒ before / after ⇒ Lưu (one PUT per change). Models per purpose and memory sizes
// are edited on their own pages (links) — this matrix shows what each number really gets. Light-only, brand tokens.
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { opsApi, type AgentConfigAll } from "../ops-api-client";
import { cellOf, ROWS, type Col, type Row } from "./ops-config-model";

type Change = { col: string; account: string | null; row: Row; before: string; value: number | null };

export function ConfigView() {
  const [all, setAll] = useState<AgentConfigAll | null>(null);
  const [err, setErr] = useState("");
  const [pending, setPending] = useState<Record<string, Change>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [preview, setPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [said, setSaid] = useState("");
  const [q, setQ] = useState("");
  const load = () =>
    opsApi
      .agentConfig()
      .then(setAll)
      .catch((e: Error) => setErr(e.message));
  useEffect(() => {
    void load();
  }, []);
  const cols: Col[] = useMemo(() => {
    if (!all) return [];
    const nums = [...all.numbers].sort((a, b) => a.tenant_id - b.tenant_id || String(a.account_id).localeCompare(String(b.account_id)));
    return [{ id: "cell", label: "Cell mặc định", sub: "", cfg: all.cell }, ...nums.map((n) => ({ id: String(n.account_id), label: `└ …${String(n.account_id).slice(-4)}`, sub: `tenant ${n.tenant_id}`, cfg: n }))];
  }, [all]);
  const rows = ROWS.filter((r) => !q || `${r.label} ${r.group}`.toLowerCase().includes(q.toLowerCase()));
  const keyOf = (col: string, row: Row) => `${col}|${row.key}`;
  const mark = (col: Col, row: Row, value: number | null) => {
    const k = keyOf(col.id, row);
    setPending((p) => ({ ...p, [k]: { col: col.label, account: col.id === "cell" ? null : col.id, row, before: row.get(col.cfg), value } }));
    setEditing(null);
  };
  const save = async () => {
    setSaving(true);
    const bad: string[] = [];
    for (const c of Object.values(pending)) {
      try {
        await opsApi.saveAgentConfig({ layer: c.account ? "identity" : "cell", key: c.row.edit!.api, value: c.value, ...(c.account ? { account: c.account } : {}) });
      } catch (e) {
        bad.push(`${c.col} · ${c.row.label}: ${(e as Error).message}`);
      }
    }
    setSaving(false);
    setSaid(bad.length ? `Chưa lưu được: ${bad.join("; ")}` : `Đã lưu ${Object.keys(pending).length} thay đổi.`);
    setPending({});
    setPreview(false);
    await load();
  };
  if (err) return <div className="gc-card mb-4 px-4 py-3.5">Không tải được: {err}</div>;
  if (!all) return <div className="gc-card mb-4 px-4 py-3.5">Đang tải…</div>;
  const n = Object.keys(pending).length;
  let lastGroup = "";
  return (
    <div data-ops="config">
      <p className="mb-3 text-[13px] text-ink-soft">
        agent-config@1, 3 tầng: <b>cell</b> → <b>gói tenant</b> (chỉ thu hẹp) → <b>số</b>. Ô nhạt <span className="text-ink-soft">↳</span> = kế thừa · đậm = ghi đè ở tầng đó · 🔒 = khoá. Bấm ô có thể sửa ⇒ đánh dấu ⇒ Lưu. Mặc định tự động là chính: "Về mặc định" xoá ghi đè.
      </p>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px]">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm hàng (vd: parallel, plan)" className="w-56 rounded border border-line px-2 py-1" />
        {said && <span className={said.startsWith("Đã") ? "text-emerald-700" : "text-red-700"}>{said}</span>}
      </div>
      <div className="gc-card mb-4 overflow-x-auto px-0 py-0">
        <table className="w-full text-[13px]" data-ops="config-matrix">
          <thead>
            <tr>
              <th className="sticky left-0 bg-surface px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wider text-ink-soft">Hàng</th>
              {cols.map((c) => (
                <th key={c.id} className="whitespace-nowrap px-3 py-2 text-left text-[11px] font-semibold text-ink-soft">
                  {c.label}
                  {c.sub && <div className="font-normal">{c.sub}</div>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const head = r.group !== lastGroup ? ((lastGroup = r.group), true) : false;
              return [
                head ? (
                  <tr key={`g:${r.group}`}>
                    <td colSpan={cols.length + 1} className="bg-tile px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-ink-soft">
                      {r.group}
                    </td>
                  </tr>
                ) : null,
                <tr key={r.key}>
                  <td className="sticky left-0 whitespace-nowrap border-b border-line/60 bg-surface px-3 py-2 font-mono text-[12px]">
                    {r.label}
                    {r.editAt && (
                      <Link to={r.editAt} className="ml-2 font-sans text-[11px] text-brand-600 hover:underline">
                        sửa ở trang riêng
                      </Link>
                    )}
                  </td>
                  {cols.map((c, ci) => {
                    const v = cellOf(r, c, ci === 0);
                    const k = keyOf(c.id, r);
                    const p = pending[k];
                    const canEdit = !!r.edit && v.tone !== "locked";
                    return (
                      <td key={k} className="whitespace-nowrap border-b border-line/60 px-3 py-2 align-top" title={v.title}>
                        {editing === k && r.edit ? (
                          r.edit.kind === "bool" ? (
                            <span className="inline-flex gap-1">
                              <button type="button" className="rounded border border-line px-2 text-[12px]" onClick={() => mark(c, r, 1)}>bật</button>
                              <button type="button" className="rounded border border-line px-2 text-[12px]" onClick={() => mark(c, r, 0)}>tắt</button>
                              <button type="button" className="rounded border border-line px-2 text-[12px]" onClick={() => mark(c, r, null)}>về mặc định</button>
                            </span>
                          ) : (
                            <span className="inline-flex gap-1">
                              <input autoFocus value={draft} onChange={(e) => setDraft(e.target.value.replace(/[^0-9]/g, ""))} className="w-16 rounded border border-line px-1" />
                              <button type="button" className="rounded border border-line px-2 text-[12px]" disabled={!draft || Number(draft) < (r.edit.min ?? 0) || Number(draft) > (r.edit.max ?? 1e9)} onClick={() => mark(c, r, Number(draft))}>
                                ✓
                              </button>
                              <button type="button" className="rounded border border-line px-2 text-[12px]" onClick={() => mark(c, r, null)}>về mặc định</button>
                              <span className="text-[11px] text-ink-soft">{r.edit.min}–{r.edit.max}</span>
                            </span>
                          )
                        ) : (
                          <button
                            type="button"
                            disabled={!canEdit}
                            onClick={() => {
                              setEditing(k);
                              setDraft(String(r.edit!.raw(c.cfg)));
                            }}
                            className={`border-0 bg-transparent p-0 text-left ${canEdit ? "cursor-pointer hover:underline" : "cursor-default"} ${p ? "font-bold text-brand-700" : v.tone === "own" ? "font-semibold text-ink" : v.tone === "locked" ? "text-ink-soft line-through decoration-ink-soft/40" : "text-ink-soft"}`}
                          >
                            {p ? `→ ${p.value === null ? "mặc định" : r.edit?.kind === "bool" ? (p.value ? "bật" : "tắt") : p.value}` : v.tone === "locked" ? `🔒 ${v.text}` : ci > 0 && v.tone === "inherit" ? `↳ ${v.text}` : v.text}
                          </button>
                        )}
                      </td>
                    );
                  })}
                </tr>,
              ];
            })}
          </tbody>
        </table>
      </div>
      {n > 0 && (
        <div className="gc-card sticky bottom-2 mb-4 flex flex-wrap items-center gap-3 px-4 py-3 text-[13px]" data-ops="config-changes">
          <b>{n} thay đổi</b>
          <button type="button" className="rounded border border-line px-3 py-1" onClick={() => setPreview((x) => !x)}>
            {preview ? "Ẩn trước / sau" : "Xem trước / sau"}
          </button>
          <button type="button" className="rounded border border-line px-3 py-1" onClick={() => setPending({})}>
            Bỏ
          </button>
          <button type="button" disabled={saving} className="rounded bg-brand-600 px-3 py-1 font-semibold text-white" onClick={() => void save()}>
            {saving ? "Đang lưu…" : "Lưu"}
          </button>
          {preview && (
            <ul className="m-0 w-full list-none p-0 text-[12px]">
              {Object.values(pending).map((c) => (
                <li key={`${c.col}|${c.row.key}`}>
                  {c.col} · <span className="font-mono">{c.row.label}</span>: {c.before} ⇒ <b>{c.value === null ? "về mặc định" : c.row.edit?.kind === "bool" ? (c.value ? "bật" : "tắt") : c.value}</b>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
