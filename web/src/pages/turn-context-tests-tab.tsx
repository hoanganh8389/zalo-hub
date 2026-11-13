/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 03:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-C4 (doc 30 ⑥, doc 50, A6) — tab Kiểm thử Small Win: S1…S6. S4–S6 run as pure builder fixtures on the cell
// (POST …/eval — fake sources, no account, no message, no job); S1–S3 need a real Zalo number ⇒ shown as "chạy trên Zalo thật" with how to check them in Inspector.
// A case never shows PASS before it ran; a runtime-only case is never PASS here.
import { useState } from "react";
import { tcApi, tcErrorOf, type TcError, type TcEvalResult } from "../turn-context-api";
import { AgentAvatar } from "../shared/agent-avatar";
import { Badge } from "../shared/ui-bits";
import { modalButton } from "./tool-settings-modal-shell";
import { TcErrorBox } from "./turn-context-shared";

const CASES: { id: string; title: string; expect: string; fixture: boolean; worker: string }[] = [
  { id: "S1", title: "File → tóm tắt / nhắc hạn", expect: "một read_document, 0 planner; Attachment TL-…@vN trong XML", fixture: false, worker: "executor" },
  { id: "S2", title: "15 tin rồi \"bản đó đâu?\"", expect: "References giữ TL-…@vN đúng bản; mơ hồ ⇒ hỏi", fixture: false, worker: "executor" },
  { id: "S3", title: "30 tin / việc nhiều ngày", expect: "ActiveJobs từ sổ việc, đúng job_id, trạng thái tươi", fixture: false, worker: "executor" },
  { id: "S4", title: "Cách ly số / tenant / khách", expect: "0 rò chéo; khách ≤ 6 tin của mình, không việc, không mã", fixture: true, worker: "evaluator" },
  { id: "S5", title: "Nguồn lỗi", expect: "ActiveJobs complete=\"false\", không bịa \"không có việc\"", fixture: true, worker: "evaluator" },
  { id: "S6", title: "Ngân sách / escape", expect: "parse 100 %, truncated đúng, 6 tin mới nhất còn, tin hiện tại một lần", fixture: true, worker: "evaluator" },
];

export function TurnContextTestsTab() {
  const [res, setRes] = useState<Record<string, TcEvalResult>>({});
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [err, setErr] = useState<Record<string, TcError>>({});

  async function run(id: string) {
    setBusy((b) => ({ ...b, [id]: true }));
    setErr((e) => {
      const n = { ...e };
      delete n[id];
      return n;
    });
    try {
      const r = await tcApi.evalCase(id);
      setRes((x) => ({ ...x, [id]: r.result }));
    } catch (e) {
      setErr((x) => ({ ...x, [id]: tcErrorOf(e) }));
    } finally {
      setBusy((b) => ({ ...b, [id]: false }));
    }
  }

  return (
    <section className="gc-card p-5" data-testid="tc-eval">
      <h3 className="text-[16px] font-semibold text-ink">Kịch bản vàng S1–S6</h3>
      <p className="mt-0.5 mb-4 text-[12px] text-ink-soft">S4–S6 chạy bằng dữ liệu giả ngay trên cell (không gửi Zalo, không tạo lịch, không tạo việc). S1–S3 chỉ chứng minh được trên Zalo thật — xem lượt ở tab Inspector.</p>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {CASES.map((c) => {
          const r = res[c.id];
          return (
            <div key={c.id} className="rounded-xl border border-line bg-surface p-4" data-case={c.id}>
              <div className="flex items-start gap-3">
                <AgentAvatar role={c.worker} size={28} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[12px] font-semibold text-ink">{c.id}</span>
                    <span className="text-[14px] font-semibold text-ink">{c.title}</span>
                  </div>
                  <p className="mt-1 text-[12px] leading-[1.5] text-ink-soft">Mong đợi: {c.expect}</p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {!c.fixture ? (
                  <Badge tone="gray">chạy trên Zalo thật</Badge>
                ) : !r ? (
                  <Badge tone="gray" dot={false}>
                    ○ chờ chạy
                  </Badge>
                ) : r.status === "pass" ? (
                  <Badge tone="green">PASS</Badge>
                ) : r.status === "fail" ? (
                  <Badge tone="red">FAIL</Badge>
                ) : (
                  <Badge tone="gray">chạy trên Zalo thật</Badge>
                )}
                {c.fixture ? (
                  <button type="button" className={`${modalButton.secondary} ml-auto !px-3 !py-1 !text-[13px]`} disabled={!!busy[c.id]} onClick={() => void run(c.id)}>
                    {busy[c.id] ? "Đang chạy…" : r ? "Chạy lại" : "Chạy"}
                  </button>
                ) : (
                  <button type="button" className={`${modalButton.secondary} ml-auto !px-3 !py-1 !text-[13px]`} disabled={!!busy[c.id]} onClick={() => void run(c.id)}>
                    Cách kiểm
                  </button>
                )}
              </div>
              {err[c.id] && (
                <div className="mt-2">
                  <TcErrorBox error={err[c.id]!} />
                </div>
              )}
              {r && r.status === "runtime_only" && <p className="mt-2 text-[12px] leading-[1.5] text-ink-soft">{r.how}</p>}
              {r && r.status !== "runtime_only" && (
                <ul className="mt-2 space-y-1 text-[12px]">
                  {r.checks.map((k) => (
                    <li key={k.name} className={k.pass ? "text-ink" : "text-red-700"}>
                      {k.pass ? "✓" : "✗"} {k.name}
                      <span className="block pl-4 text-ink-soft">
                        mong: {k.expected} · thật: {k.actual}
                      </span>
                    </li>
                  ))}
                  <li className="text-ink-soft">{r.ms} ms</li>
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
