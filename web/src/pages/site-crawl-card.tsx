/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-11-23 11:18 AM Johnny Chu - Chu Hoàng Anh] HOTFIX-SITE-CRAWL-VIEW (PHASE-0.153 Lane C) — card "🌐 Học website" on the "📄 Đọc tài liệu" page:
//   what the last beat of the cell saw (GET /api/site-crawl): every Kho scanned with its website jobs (LK-n · host · state · pages), the tenants whose numbers
//   have no owner (their Kho is never scanned ⇒ "Chờ trợ lý nhận việc" forever), and a "Quét ngay" button (POST /api/site-crawl/sweep). Reads every 30 s.
import { useCallback, useEffect, useState } from "react";
import { request } from "../dashboard-api-client";
import { Badge, formatTime } from "../shared/ui-bits";

type Job = { ref: string; host: string; state: string; stored: number; kept: number; limit: number; found: number; updated_at: string; waiting: boolean; want?: string };
type Kho = { tenantId: number; client: string; accountId: string; owner: string; ok: boolean; code?: string; jobs: Job[] };
type Status = { on: boolean; at: string | null; ms: number; beat60: boolean; running: number; accounts: number; kho: Kho[]; unowned: { tenantId: number; client: string; accounts: string[] }[]; error?: string; busy?: boolean };

const STATE: Record<string, [string, "green" | "amber" | "red" | "gray" | "blue"]> = {
  queued: ["Chờ lập sơ đồ", "gray"], mapping: ["Đang lập sơ đồ", "blue"], mapped: ["Chờ duyệt sơ đồ", "amber"], reading: ["Đang đọc trang", "blue"],
  paused: ["Tạm dừng", "amber"], done: ["Xong", "green"], failed: ["Lỗi", "red"], cancelled: ["Đã huỷ", "gray"],
};
const th = "whitespace-nowrap px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-ink-soft";
const td = "whitespace-nowrap border-b border-line/60 px-3 py-2 align-top tabular-nums";

export function SiteCrawlCard() {
  const [st, setSt] = useState<Status | null>(null);
  const [loi, setLoi] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    request<Status>("/api/site-crawl").then((s) => { setSt(s); setLoi(""); }).catch((e: Error) => setLoi(e.message));
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);
  const sweep = () => {
    setBusy(true);
    request<Status>("/api/site-crawl/sweep", { method: "POST" })
      .then((s) => { setSt(s); setLoi(s.busy ? "Lượt quét trước còn đang chạy — số dưới là của lượt trước." : ""); })
      .catch((e: Error) => setLoi(e.message))
      .finally(() => setBusy(false));
  };
  const rows = (st?.kho ?? []).flatMap((k) => (k.jobs.length ? k.jobs.map((j) => ({ k, j })) : k.ok ? [] : [{ k, j: null as Job | null }]));
  return (
    <section className="gc-card mb-4 p-4" data-site-crawl-card="1">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[14px] font-semibold text-ink">🌐 Học website <span className="ml-1 text-[12px] font-normal text-ink-soft">việc "Cả website" của Kho tri thức — lượt quét cell gần nhất</span></h2>
        <div className="flex items-center gap-2 text-[12px] text-ink-soft">
          {st && (st.on ? <Badge tone={st.beat60 ? "blue" : "gray"}>{st.beat60 ? "nhịp 60 giây đang chạy" : "nhịp 5 phút"}</Badge> : <Badge tone="red">tắt (SITE_CRAWL / LINK_LEARN = off)</Badge>)}
          <span>{st?.at ? `quét lúc ${formatTime(st.at)} · ${st.ms} ms · ${st.accounts} số · ${st.kho.length} Kho` : "chưa có lượt quét từ khi cell khởi động"}</span>
          <button type="button" className="rounded-lg border border-line px-2.5 py-1 text-ink enabled:hover:bg-tile disabled:opacity-50" disabled={busy} onClick={sweep}>
            {busy ? "Đang quét…" : "Quét ngay"}
          </button>
        </div>
      </div>
      {loi && <p className="mb-2 text-[13px] text-red-700">{loi}</p>}
      {st?.error && <p className="mb-2 text-[13px] text-red-700">Lượt quét lỗi: {st.error}</p>}
      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-left">
                <th className={th}>Client · số · chủ</th><th className={th}>Mã</th><th className={th}>Website</th><th className={th}>Trạng thái</th><th className={th}>Trang</th><th className={th}>Cập nhật</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ k, j }) => (
                <tr key={`${k.tenantId}|${k.accountId}|${j?.ref ?? "x"}`}>
                  <td className={td}>{k.client} · <span className="font-mono">{k.accountId}</span> · u{k.owner}</td>
                  {j ? (
                    <>
                      <td className={`${td} font-mono`}>{j.ref}</td>
                      <td className={td}>{j.host}</td>
                      <td className={td}>
                        <Badge tone={STATE[j.state]?.[1] ?? "gray"}>{STATE[j.state]?.[0] ?? j.state}</Badge>
                        {j.waiting && <span className="ml-1 text-[12px] text-ink-soft">xếp hàng (chờ việc trước)</span>}
                        {j.want && <span className="ml-1 text-[12px] text-amber-700">nút "{j.want}" chờ cell</span>}
                      </td>
                      <td className={td}>{j.stored}/{j.kept || j.limit}{j.found ? <span className="text-ink-soft"> · tìm {j.found}</span> : null}</td>
                      <td className={td}>{j.updated_at ? formatTime(j.updated_at) : "—"}</td>
                    </>
                  ) : (
                    <td className={`${td} text-red-700`} colSpan={5}>Site không trả danh sách việc ({k.code})</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        st?.at && <p className="text-[13px] text-ink-soft">Lượt quét không thấy việc học website nào đang chờ ở {st.kho.length} Kho đã quét.</p>
      )}
      {!!st?.unowned.length && (
        <p className="mt-3 text-[12px] text-amber-800">
          ⚠ Không quét được Kho của các client này vì chưa số nào có chủ (UID chủ + người dùng WordPress): {st.unowned.map((u) => `${u.client} (${u.accounts.length} số)`).join(" · ")}. Việc "Cả website" xếp ở đó sẽ đứng ở "Chờ trợ lý nhận việc".
        </p>
      )}
    </section>
  );
}
