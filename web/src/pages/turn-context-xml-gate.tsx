/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 09:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-W6 — the gate in front of the REAL Turn Context XML: password + pledge on EVERY use (view / copy / export).
// Nothing is remembered: the password and the tick are cleared after each attempt; the XML is handed to the caller once and not kept here.
import { useState } from "react";
import { tcApi, tcErrorOf, type TcError } from "../turn-context-api";
import { modalButton, ToolModalShell } from "./tool-settings-modal-shell";
import { TcErrorBox } from "./turn-context-shared";

export type XmlKind = "view" | "copy" | "export";
export const PLEDGE_TEXT = "Tôi cam kết chỉ dùng nội dung này cho phân tích kỹ thuật / trace lỗi, không chia sẻ, không lưu ngoài hệ thống";

/** `yyyymmdd-hhmm` of now, for the export file name */
export function stampNow(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

export function downloadXml(xml: string, turnId: number | "preview"): void {
  const url = URL.createObjectURL(new Blob([xml], { type: "application/xml;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `turn-context-${turnId}-${stampNow()}.xml`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const KIND_LABEL: Record<XmlKind, string> = { view: "Xem XML thật", copy: "Copy XML thật", export: "Export XML thật" };

export function XmlGateDialog({ kind, turnId, onClose, onXml }: { kind: XmlKind; turnId: number; onClose: () => void; onXml: (xml: string) => Promise<void> | void }) {
  const [password, setPassword] = useState("");
  const [pledge, setPledge] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<TcError | null>(null);

  async function submit() {
    setBusy(true);
    setErr(null);
    const pw = password;
    const ok = pledge;
    // cleared before the answer arrives: never "remembered", success or not
    setPassword("");
    setPledge(false);
    try {
      const r = await tcApi.xmlReal({ kind, turn_id: turnId, password: pw, pledge: ok as true });
      await onXml(r.xml);
      onClose();
    } catch (e) {
      setErr(tcErrorOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div data-testid="tc-xml-gate">
      <ToolModalShell
        title={KIND_LABEL[kind]}
        subtitle="XML thật chứa chữ của tin nhắn. Nhập lại mật khẩu quản trị và cam kết trước khi xem. Cell không lưu XML này."
        onClose={onClose}
        footer={
          <>
            <button type="button" className={modalButton.secondary} onClick={onClose} disabled={busy}>
              Huỷ
            </button>
            <button type="button" className={modalButton.primary} data-testid="tc-xml-gate-submit" disabled={busy || !password || !pledge} onClick={() => void submit()}>
              {busy ? "Đang kiểm…" : "Xác nhận"}
            </button>
          </>
        }
      >
        <label className="block text-[13px] text-ink">
          Mật khẩu quản trị
          <input type="password" autoComplete="off" className="gc-input mt-1 w-full" data-testid="tc-xml-gate-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <label className="flex items-start gap-2 text-[13px] leading-[1.6] text-ink">
          <input type="checkbox" className="mt-1" data-testid="tc-xml-gate-pledge" checked={pledge} onChange={(e) => setPledge(e.target.checked)} />
          <span>{PLEDGE_TEXT}</span>
        </label>
        {err && <TcErrorBox error={err} />}
      </ToolModalShell>
    </div>
  );
}
