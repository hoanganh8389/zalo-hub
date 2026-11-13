/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 03:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-C3 (doc 30 ④⑤, A4/A5/A8) — tab Inspector: the turns that carry a Turn Context diagnostic (table on a
// desktop, cards ≤ 760 px), the chosen turn in ⑤ (diag fields, refs, route, sources, token/ms) + its redacted XML REBUILT now (the historic XML is not stored, TC-11 —
// labelled "tái dựng lúc …"), Copy (redacted only) and "Tái dựng từ nguồn thật (chỉ đọc)" ⇒ POST preview. Read-only: no edit of XML, jobs or messages here.
import { useEffect, useState } from "react";
import { tcApi, tcErrorOf, type TcError, type TcRebuild, type TcTurn, type TcTurnDetail, type TcTurns } from "../turn-context-api";
import { Badge } from "../shared/ui-bits";
import { XmlGateDialog, downloadXml, type XmlKind } from "./turn-context-xml-gate"; // [2026-10-24 09:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-W6 —
import { modalButton } from "./tool-settings-modal-shell";
import { BuildPills, RefChips, RouteChip, Skeleton, TcErrorBox, fmtTime, type TcUrl } from "./turn-context-shared";

const STALE_MS = 10 * 60_000;

export function TurnContextInspectorTab({
  url,
  setUrl,
  turns,
  turnsErr,
  onReload,
  preview,
}: {
  url: TcUrl;
  setUrl: (p: Partial<TcUrl>, m?: "push" | "replace") => void;
  turns: TcTurns | null;
  turnsErr: TcError | null;
  onReload: () => void;
  /** a preview asked from the Config tab ("Xem trước XML") */
  preview: { busy: boolean; result: TcRebuild | null; error: TcError | null } | null;
}) {
  const turnDbId = Number(url.turn) || 0;
  const [detail, setDetail] = useState<TcTurnDetail | null>(null);
  const [detailErr, setDetailErr] = useState<TcError | null>(null);
  const [rebuilt, setRebuilt] = useState<TcRebuild | null>(null);
  const [rebuildErr, setRebuildErr] = useState<TcError | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState("");
  // [2026-10-24 09:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-W6 — gate dialog + the real XML shown on screen (kept only while this turn's panel is open)
  const [gate, setGate] = useState<XmlKind | null>(null);
  const [realView, setRealView] = useState<string | null>(null);

  useEffect(() => {
    setDetail(null);
    setDetailErr(null);
    setRebuilt(null);
    setRealView(null);
    setGate(null);
    setRebuildErr(null);
    if (!turnDbId) return;
    let live = true;
    tcApi
      .turn(turnDbId)
      .then((d) => live && setDetail(d))
      .catch((e) => live && setDetailErr(tcErrorOf(e)));
    return () => {
      live = false;
    };
  }, [turnDbId]);

  async function rebuild() {
    if (!turnDbId) return;
    setBusy(true);
    setRebuildErr(null);
    try {
      setRebuilt(await tcApi.preview({ turnDbId }));
    } catch (e) {
      setRebuildErr(tcErrorOf(e));
    } finally {
      setBusy(false);
    }
  }

  const xml = rebuilt?.xml_redacted ?? detail?.xml_redacted ?? "";
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("Đã chép XML.");
    } catch {
      setCopied("Trình duyệt chặn chép — bôi đen khung XML rồi chép tay.");
    }
  }

  const pageCount = turns ? Math.max(1, Math.ceil(turns.total / turns.limit)) : 1;

  return (
    <div className="space-y-4">
      {preview && (
        <section className="gc-card p-5" data-testid="tc-preview-result">
          <h3 className="text-[16px] font-semibold text-ink">Xem trước XML (chỉ đọc)</h3>
          <p className="mt-0.5 mb-3 text-[12px] text-ink-soft">Dựng lại từ nguồn thật cho số + cuộc trò chuyện đang lọc. Không gọi tool, không gửi tin, không tạo việc, không ghi chẩn đoán.</p>
          {preview.busy ? <Skeleton rows={4} /> : preview.error ? <TcErrorBox error={preview.error} /> : preview.result ? <XmlBlock r={preview.result} onCopy={copy} /> : null}
        </section>
      )}

      <section className="gc-card p-5" data-testid="tc-turns">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-[16px] font-semibold text-ink">Danh sách Turn Context</h3>
            <p className="mt-0.5 text-[12px] text-ink-soft">agent_turns.meta.turn_context — đã che (mã, số đếm, đường đi), giữ theo "Giữ chẩn đoán".</p>
          </div>
          <button type="button" className={modalButton.secondary} onClick={onReload}>
            Tải lại
          </button>
        </div>
        {turnsErr ? (
          turnsErr.status === 403 ? (
            <p className="rounded-xl bg-tile px-4 py-3 text-[13px] text-ink-soft">Không có quyền xem doanh nghiệp này. Chỉ quản trị cell xem được; bộ lọc không lộ doanh nghiệp khác.</p>
          ) : (
            <TcErrorBox error={turnsErr} onRetry={onReload} />
          )
        ) : !turns ? (
          <Skeleton rows={5} />
        ) : turns.items.length === 0 ? (
          <p className="rounded-xl bg-tile px-4 py-6 text-center text-[13px] text-ink-soft">
            {url.account ? "Chưa có lượt nào mang Turn Context trong bộ lọc này (hoặc đã quá thời gian giữ chẩn đoán)." : "Chọn một số Zalo ở thanh lọc ① để xem Turn Context của số đó — hoặc xem tất cả số bên dưới khi đã có lượt."}
          </p>
        ) : (
          <>
            {/* desktop table */}
            <div className="overflow-x-auto max-[760px]:hidden">
              <table className="w-full text-left text-[13px]">
                <thead className="text-[12px] text-ink-soft">
                  <tr>
                    {["Lượt", "Lúc", "Số · cuộc trò chuyện", "Tin", "Việc", "Mã tham chiếu", "Đường", "Dựng"].map((h) => (
                      <th key={h} className="py-2 pr-3 font-medium">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {turns.items.map((t) => (
                    <tr key={t.turn_db_id} onClick={() => setUrl({ turn: String(t.turn_db_id) }, "push")} className={`cursor-pointer hover:bg-tile ${String(t.turn_db_id) === url.turn ? "bg-brand-50/60" : ""}`}>
                      <td className="py-2 pr-3 font-mono text-[12px]">
                        <a href={`?${new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(window.location.search)), turn: String(t.turn_db_id) })}`} onClick={(e) => e.preventDefault()} className="text-ink hover:underline">
                          {t.turn_id}
                        </a>
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap text-ink-soft">{fmtTime(t.created_at)}</td>
                      <td className="py-2 pr-3">
                        {t.account_label} · <span className="font-mono text-[12px]">{t.thread_label}</span>
                      </td>
                      <td className="py-2 pr-3">{t.message_count}</td>
                      <td className="py-2 pr-3">{t.jobs_complete ? t.job_count : <Badge tone="amber">?</Badge>}</td>
                      <td className="py-2 pr-3">
                        <RefChips refs={t.refs} />
                      </td>
                      <td className="py-2 pr-3">
                        <RouteChip route={t.route} />
                      </td>
                      <td className="py-2">
                        <BuildPills t={t} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* phone ≤ 760 px: one card per turn */}
            <div className="space-y-2 min-[761px]:hidden">
              {turns.items.map((t) => (
                <button key={t.turn_db_id} type="button" onClick={() => setUrl({ turn: String(t.turn_db_id) }, "push")} className={`w-full rounded-xl border border-line p-3 text-left text-[13px] ${String(t.turn_db_id) === url.turn ? "bg-brand-50/60" : "bg-surface"}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[12px]">{t.turn_id}</span>
                    <span className="text-[12px] text-ink-soft">{fmtTime(t.created_at)}</span>
                  </div>
                  <div className="mt-1 text-ink-soft">
                    {t.account_label} · {t.thread_label} · {t.message_count} tin · {t.jobs_complete ? `${t.job_count} việc` : "việc: chưa kiểm được"}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <RouteChip route={t.route} />
                    <BuildPills t={t} />
                  </div>
                  <div className="mt-1.5">
                    <RefChips refs={t.refs} />
                  </div>
                </button>
              ))}
            </div>
            <div className="mt-3 flex items-center justify-between text-[12px] text-ink-soft">
              <span>
                {turns.total} lượt{turns.scan_capped ? " (đã đọc 2 000 lượt mới nhất)" : ""}
              </span>
              <span className="flex items-center gap-2">
                <button type="button" className={modalButton.secondary} disabled={url.page <= 0} onClick={() => setUrl({ page: url.page - 1 })}>
                  ‹
                </button>
                {url.page + 1}/{pageCount}
                <button type="button" className={modalButton.secondary} disabled={url.page + 1 >= pageCount} onClick={() => setUrl({ page: url.page + 1 })}>
                  ›
                </button>
              </span>
            </div>
          </>
        )}
      </section>

      {turnDbId > 0 && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <section className="gc-card p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="text-[16px] font-semibold text-ink">Chi tiết lượt</h3>
              <button type="button" className="text-[12px] text-ink-soft underline" onClick={() => setUrl({ turn: "" }, "push")}>
                Đóng
              </button>
            </div>
            {detailErr ? <TcErrorBox error={detailErr} /> : !detail ? <Skeleton rows={6} /> : <DetailFields t={detail.item} detail={detail} rebuilt={rebuilt} />}
            {detail && (
              <>
                <p className="mt-3 text-[12px] leading-[1.6] text-ink-soft">Chỉ đọc. Không sửa XML, không sửa việc tại đây. XML đã che: không số điện thoại, không chữ của tin, không nội dung file. XML thật: chỉ quản trị cell xem, hỏi lại mật khẩu mỗi lần; không lưu.</p>
                {gate && (
                  <XmlGateDialog
                    kind={gate}
                    turnId={turnDbId}
                    onClose={() => setGate(null)}
                    onXml={async (x) => {
                      if (gate === "view") setRealView(x);
                      else if (gate === "copy") await copy(x);
                      else downloadXml(x, turnDbId);
                    }}
                  />
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className={modalButton.secondary} data-testid="tc-xml-copy" onClick={() => setGate("copy")}>
                    Copy XML
                  </button>
                  <button type="button" className={modalButton.secondary} data-testid="tc-xml-export" onClick={() => setGate("export")}>
                    Export XML
                  </button>
                  <button type="button" className={modalButton.secondary} data-testid="tc-xml-mask-toggle" onClick={() => (realView === null ? setGate("view") : setRealView(null))}>
                    {realView === null ? "Xem XML thật" : "Che nội dung"}
                  </button>
                  <button type="button" className={modalButton.secondary} disabled={!xml} onClick={() => void copy(xml)}>
                    Copy XML đã che
                  </button>
                  <button type="button" className={modalButton.primary} data-testid="tc-preview" disabled={busy} onClick={() => void rebuild()}>
                    {busy ? "Đang tái dựng…" : "Tái dựng từ nguồn thật (chỉ đọc)"}
                  </button>
                </div>
                {copied && <p className="mt-2 text-[12px] text-ink-soft">{copied}</p>}
                {rebuildErr && (
                  <div className="mt-3">
                    <TcErrorBox error={rebuildErr} />
                  </div>
                )}
              </>
            )}
          </section>
          <section className="gc-card min-w-0 p-5">
            <h3 className="text-[16px] font-semibold text-ink">TurnContext XML</h3>
            {!detail ? (
              <Skeleton rows={6} />
            ) : rebuilt ? (
              <XmlBlock r={rebuilt} onCopy={copy} bare real={realView} />
            ) : detail.rebuild.ok ? (
              <XmlBlock r={{ ...detail.rebuild, xml_redacted: detail.xml_redacted }} onCopy={copy} bare real={realView} />
            ) : (
              <div className="mt-3">
                <TcErrorBox error={{ ...detail.rebuild.error, status: 0 }} />
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function Kv({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-2 border-b border-line py-1.5 text-[13px] last:border-0">
      <span className="text-ink-soft">{k}</span>
      <span className="text-right text-ink">{children}</span>
    </div>
  );
}

function DetailFields({ t, detail, rebuilt }: { t: TcTurn; detail: TcTurnDetail; rebuilt: TcRebuild | null }) {
  const at = rebuilt?.rebuilt_at ?? (detail.rebuild.ok ? detail.rebuild.rebuilt_at : null);
  const stale = !!at && new Date(at).getTime() - new Date(t.created_at).getTime() > STALE_MS;
  return (
    <div>
      <Kv k="Lượt">
        <span className="font-mono text-[12px]">{t.turn_id}</span>
      </Kv>
      <Kv k="Số · cuộc trò chuyện">
        {t.account_label} · <span className="font-mono text-[12px]">{t.thread_label}</span>
      </Kv>
      <Kv k="Tin trong cửa sổ">
        {t.message_count} {t.truncated && <Badge tone="amber">đã cắt — giữ tin mới nhất</Badge>}
      </Kv>
      <Kv k="Việc đang chạy (sổ việc lúc dựng)">{t.jobs_complete ? t.job_count : <Badge tone="amber">chưa kiểm được — trợ lý nói "chưa kiểm được việc"</Badge>}</Kv>
      <Kv k="Mã tham chiếu">
        <RefChips refs={t.refs} />
      </Kv>
      <Kv k="Đường đã chọn">
        <RouteChip route={t.route} />
      </Kv>
      <Kv k="Nguồn">
        <span className="flex flex-wrap justify-end gap-1">
          {t.source_checks.map((s) => (
            <Badge key={s.source} tone={s.status === "ok" ? "green" : s.status === "unavailable" ? "amber" : "gray"}>
              {s.source}: {s.status}
              {s.detail ? ` (${s.detail})` : ""}
            </Badge>
          ))}
        </span>
      </Kv>
      <Kv k="Ước tính token · thời gian dựng">
        {t.token_estimate} · {t.build_ms} ms · chính sách v{t.policy_version}
      </Kv>
      <Kv k="Kiểm XML lúc dựng">{t.valid ? <Badge tone="green">hợp lệ</Badge> : <Badge tone="red">không hợp lệ: {(t.errors ?? []).join(", ").slice(0, 80)}</Badge>}</Kv>
      {stale && (
        <p className="mt-2 rounded-lg bg-tile px-3 py-2 text-[12px] text-ink-soft">
          <Badge tone="gray">cũ</Badge> Chẩn đoán lúc {fmtTime(t.created_at)}; XML bên cạnh dựng lại lúc {fmtTime(at!)} nên có thể khác lượt gốc (XML gốc không được lưu, TC-11).
        </p>
      )}
    </div>
  );
}

function XmlBlock({ r, onCopy, bare, real }: { r: TcRebuild; onCopy: (x: string) => void; bare?: boolean; real?: string | null }) {
  return (
    <div className={bare ? "mt-2" : ""}>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-[12px] text-ink-soft">
        <Badge tone="gray" dot={false}>
          {r.label}
        </Badge>
        {r.validation.valid ? <Badge tone="green">parse được</Badge> : <Badge tone="red">XML không hợp lệ: {r.validation.errors.join(", ").slice(0, 80)}</Badge>}
        {!r.diag.jobs_complete && <Badge tone="amber">sổ việc chưa sẵn sàng</Badge>}
        {r.diag.truncated && <Badge tone="amber">đã cắt</Badge>}
        {!bare && (
          <button type="button" className="underline" onClick={() => onCopy(r.xml_redacted)}>
            Copy XML đã che
          </button>
        )}
      </div>
      <pre data-testid="tc-turn-xml" className="max-h-[480px] overflow-auto rounded-xl bg-tile p-3 font-mono text-[11.5px] leading-[1.55] whitespace-pre-wrap break-all text-ink">
        {real ?? r.xml_redacted}
      </pre>
      {real != null && <p className="mt-1 text-[12px] text-ink-soft">XML thật — chỉ quản trị cell xem; không lưu.</p>}
    </div>
  );
}
