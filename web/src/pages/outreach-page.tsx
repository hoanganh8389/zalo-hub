// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-17 01:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-C1 — trang Danh bạ & gửi thay (D120-15: chỉ tên · loại · đã từng nhắn/chưa · UID 4 ký tự cuối; không xuất).
import { useCallback, useEffect, useState } from "react";
import type { AccountInfo, OutreachDirectoryRow, OutreachLogItem, OutreachSettings } from "../dashboard-api-client";
import { api } from "../dashboard-api-client";
import { PageHeader } from "../layout/page-header";
import { IconUsers } from "../shared/dashboard-icons";
import { SelectMenu } from "../shared/select-menu";
import { Badge, EmptyRow, formatTime, InitialAvatar, SectionCard, TableShell } from "../shared/ui-bits";

const STATUS_VI: Record<string, string> = {
  pending: "Chờ chủ duyệt",
  waiting_first_contact: "Chờ người nhận nhắn trước",
  sending: "Đang gửi",
  sent: "Đã gửi",
  partial: "Gửi một phần",
  failed: "Hỏng",
  scheduled: "Đã hẹn giờ",
  rejected: "Chủ huỷ",
  expired: "Hết hạn",
};
const RESULT_VI: Record<string, string> = { sent: "đã gửi", scheduled: "đã hẹn", blocked: "bị chặn", failed: "hỏng" };
const tone = (s: string): "green" | "amber" | "red" | "gray" =>
  s === "sent" || s === "scheduled" ? "green" : s === "partial" || s === "pending" || s === "waiting_first_contact" || s === "sending" ? "amber" : s === "failed" ? "red" : "gray";

export function OutreachPage({ accounts }: { accounts: AccountInfo[] }) {
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [dir, setDir] = useState<{ enabled: boolean; syncedAt: string; items: OutreachDirectoryRow[] } | null>(null);
  const [log, setLog] = useState<OutreachLogItem[]>([]);
  const [settings, setSettings] = useState<OutreachSettings | null>(null);
  const [sigName, setSigName] = useState("");
  const [sigOn, setSigOn] = useState(true);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!accountId && accounts[0]) setAccountId(accounts[0].id);
  }, [accounts, accountId]);

  const load = useCallback(() => {
    if (!accountId) return;
    setError("");
    Promise.all([api.outreach.directory(accountId), api.outreach.log(accountId), api.outreach.settings(accountId)])
      .then(([d, l, s]) => {
        setDir(d);
        setLog(l.items);
        setSettings(s);
        setSigName(s.signatureName);
        setSigOn(s.signatureEnabled);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Không tải được"));
  }, [accountId]);
  useEffect(load, [load]);

  const sync = () => {
    setBusy(true);
    setNote("");
    api.outreach
      .sync(accountId)
      .then((r) => setNote(`Đã đồng bộ: ${r.friends} bạn bè, ${r.groups} nhóm`))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Đồng bộ lỗi"))
      .finally(() => {
        setBusy(false);
        load();
      });
  };

  const saveSig = () => {
    setBusy(true);
    api.outreach
      .saveSettings(accountId, { signatureName: sigName, signatureEnabled: sigOn })
      .then(() => setNote("Đã lưu chữ ký"))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Lưu lỗi"))
      .finally(() => {
        setBusy(false);
        load();
      });
  };

  const messaged = dir?.items.filter((i) => i.hasMessaged).length ?? 0;

  return (
    <div>
      <PageHeader
        icon={IconUsers}
        title="Danh bạ & gửi thay"
        subtitle="Danh bạ để trợ lý tìm đúng người nhận, và sổ các tin trợ lý đã gửi thay chủ. UID chỉ hiện 4 ký tự cuối; không có chức năng xuất."
      />

      {accounts.length > 1 && (
        <div className="mb-4">
          <SelectMenu
            value={accountId}
            onChange={setAccountId}
            ariaLabel="Chọn account"
            options={accounts.map((a) => ({ value: a.id, label: a.label, dotClass: a.online ? "bg-emerald-500" : "bg-neutral-300" }))}
          />
        </div>
      )}

      {error && <p className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-700">{error}</p>}
      {note && <p className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-[13px] text-emerald-700">{note}</p>}

      <div className="space-y-5">
        <SectionCard title="Chữ ký tin gửi thay" subtitle="Mọi tin trợ lý gửi thay chủ kết thúc bằng dòng này. Câu trả lời thường của bot không bị ký.">
          {settings && !settings.ownerConfigured && (
            <p className="mb-3 text-[13px] text-amber-700">Số này chưa khai UID chủ (trang Accounts) nên chưa dùng được gửi thay.</p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <input
              value={sigName}
              onChange={(e) => setSigName(e.target.value)}
              maxLength={80}
              placeholder="vd: anh Hoàng Anh (bỏ trống = tên Zalo của chủ)"
              className="min-w-[260px] flex-1 rounded-lg border border-line bg-white px-3 py-2 text-[14px]"
            />
            <label className="flex items-center gap-2 text-[14px] text-ink">
              <input type="checkbox" checked={sigOn} onChange={(e) => setSigOn(e.target.checked)} /> Bật chữ ký
            </label>
            <button type="button" disabled={busy} onClick={saveSig} className="rounded-lg bg-brand-500 px-4 py-2 text-[14px] font-medium text-white disabled:opacity-50">
              Lưu
            </button>
          </div>
          <p className="mt-2 text-[13px] text-ink-soft">
            Xem trước: <b>{sigOn ? `— Trợ lý của ${sigName.trim() || "(tên Zalo của chủ)"}` : "(không ký)"}</b>
            {settings ? ` · trần ${settings.maxPerDay} tin gửi thay/ngày (đổi ở Cấu hình → Lịch hẹn)` : ""}
          </p>
        </SectionCard>

        <SectionCard
          title="Danh bạ"
          subtitle={dir?.enabled ? `Đồng bộ lần cuối: ${dir.syncedAt ? formatTime(dir.syncedAt) : "chưa có"} · ${dir.items.length} mục · ${messaged} đã từng nhắn` : "Đang tắt giữ danh bạ (Cấu hình → Lịch hẹn)"}
          aside={
            dir?.enabled ? (
              <button type="button" disabled={busy} onClick={sync} className="rounded-lg bg-brand-500 px-4 py-2 text-[14px] font-medium text-white disabled:opacity-50">
                {busy ? "Đang đồng bộ…" : "Đồng bộ ngay"}
              </button>
            ) : undefined
          }
        >
          <TableShell headers={["Tên", "Loại", "Đã từng nhắn", "UID"]} minWidth={560}>
            {(dir?.items.length ?? 0) === 0 && <EmptyRow colSpan={4} text="Chưa có mục nào" />}
            {dir?.items.map((r, i) => (
              <tr key={`${r.uid}:${i}`} className="border-b border-line/60 last:border-0 hover:bg-tile/40">
                <td className="px-4 py-3">
                  <div className="flex items-center gap-3">
                    <InitialAvatar name={r.name || r.uid} />
                    <span className="font-medium text-ink">{r.name || "(không tên)"}</span>
                  </div>
                </td>
                <td className="px-4 py-3 text-ink-soft">{r.kind === "group" ? `Nhóm${r.members ? ` (${r.members})` : ""}` : "Bạn bè"}</td>
                <td className="px-4 py-3">{r.hasMessaged ? <Badge tone="green" dot={false}>đã nhắn</Badge> : <Badge tone="gray" dot={false}>chưa</Badge>}</td>
                <td className="px-4 py-3 text-ink-soft">{r.uid}</td>
              </tr>
            ))}
          </TableShell>
        </SectionCard>

        <SectionCard title="Sổ gửi thay" subtitle="Ai nhờ, gửi cho ai, nội dung đã duyệt và kết quả từng người - để kiểm gửi có đúng không.">
          <TableShell headers={["Lúc tạo", "Mã", "Trạng thái", "Gửi cho", "Nội dung", "Kết quả"]} minWidth={980}>
            {log.length === 0 && <EmptyRow colSpan={6} text="Chưa có tin gửi thay nào" />}
            {log.map((it) => (
              <tr key={it.code + it.createdAt} className="border-b border-line/60 align-top last:border-0">
                <td className="whitespace-nowrap px-4 py-3 text-ink-soft">{formatTime(it.createdAt)}</td>
                <td className="px-4 py-3 text-ink-soft">{it.code}</td>
                <td className="px-4 py-3"><Badge tone={tone(it.status)} dot={false}>{STATUS_VI[it.status] ?? it.status}</Badge></td>
                <td className="px-4 py-3 text-ink">
                  {it.recipients.map((r, i) => (
                    <div key={i}>
                      {r.name} <span className="text-ink-soft">{r.uid}</span>
                      {r.body && <div className="text-[12px] text-ink-soft">riêng: {r.body}</div>}
                    </div>
                  ))}
                </td>
                <td className="max-w-[320px] whitespace-pre-wrap px-4 py-3 text-ink">
                  {it.body}
                  {it.signature ? `\n${it.signature}` : ""}
                  {it.attachment && <div className="text-[12px] text-ink-soft">📎 {it.attachment}</div>}
                  {it.sendAt && <div className="text-[12px] text-ink-soft">⏰ {formatTime(it.sendAt)}</div>}
                </td>
                <td className="px-4 py-3 text-ink">
                  {it.results.length === 0 && <span className="text-ink-soft">—</span>}
                  {it.results.map((x, i) => (
                    <div key={i}>
                      {x.name}: {RESULT_VI[x.status] ?? x.status}
                      {x.reason && <span className="text-ink-soft"> ({x.reason})</span>}
                    </div>
                  ))}
                </td>
              </tr>
            ))}
          </TableShell>
        </SectionCard>
      </div>
    </div>
  );
}
