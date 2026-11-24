/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 03:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-C3/C4 — small pieces shared by the three tabs of /tuning/context: the URL state (R-ROUTE: tab + filters
// live in the query, F5 lands in the same place), the four-field error box (R-ERROR-UX), the route chip with its agent robot (R-AGENT-ICON), state pills (⑦).
import { useCallback } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import type { TcError } from "../turn-context-api";
import { AgentAvatar } from "../shared/agent-avatar";
import { Badge } from "../shared/ui-bits";
import { parseTcUrl, patchTcSearch, type TcPeriod, type TcUrl } from "./turn-context-url"; // [2026-10-25 12:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6

// [2026-10-24 05:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S4 (doc 35 §3) — tab `support` ("Tra lượt") + its URL keys q · from · to · fail · view · days
// [2026-10-25 12:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 — the types and the pure read / write moved to turn-context-url.ts (+ tab `scope`, keys date · lech · step)
export type { TcPeriod, TcStep, TcTab, TcUrl } from "./turn-context-url";

/** The page's location, read from and written to the URL only. A tab / a turn is a place (push); a filter replaces. */
export function useTcUrl(): [TcUrl, (patch: Partial<TcUrl>, mode?: "push" | "replace") => void] {
  const [sp, setSp] = useSearchParams();
  const url: TcUrl = parseTcUrl(sp);
  const set = useCallback(
    (patch: Partial<TcUrl>, mode: "push" | "replace" = "replace") => {
      setSp((prev) => patchTcSearch(prev, patch), { replace: mode === "replace" });
    },
    [setSp],
  );
  return [url, set];
}

/** [2026-10-25 12:07 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 (R-ROUTE) — a real link to another place of this page (tab / turn): the current query + a patch, pushes history */
export function TcLink({ patch, className, children, testid }: { patch: Partial<TcUrl>; className?: string; children: React.ReactNode; testid?: string }) {
  const loc = useLocation();
  return (
    <Link to={{ pathname: loc.pathname, search: `?${patchTcSearch(new URLSearchParams(loc.search), patch).toString()}` }} className={className} data-testid={testid}>
      {children}
    </Link>
  );
}

export function periodFrom(p: TcPeriod, now = Date.now()): string | undefined {
  if (p === "24h") return new Date(now - 86_400_000).toISOString();
  if (p === "7d") return new Date(now - 7 * 86_400_000).toISOString();
  return undefined;
}

/** R-ERROR-UX: code · message · hint · help_code, inside the screen (never an alert) */
export function TcErrorBox({ error, onRetry }: { error: TcError; onRetry?: () => void }) {
  return (
    <div role="alert" className="rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-[13px] leading-[1.6] text-red-700">
      <div className="font-semibold">{error.message}</div>
      <div>{error.hint}</div>
      <div className="mt-1 font-mono text-[11px] text-red-700/80">
        {error.code} · help: {error.help_code}
      </div>
      {onRetry && (
        <button type="button" onClick={onRetry} className="mt-2 rounded-lg border border-red-200 bg-surface px-3 py-1 text-[12px] font-medium text-red-700 hover:bg-red-50">
          Tải lại
        </button>
      )}
    </div>
  );
}

export const routeWorker = (route: string | null): string | null => (!route ? null : route === "planner" ? "researcher" : route.startsWith("direct") || route.startsWith("status") ? "executor" : null);

const ROUTE_LABEL: Record<string, string> = {
  "direct:read_document": "direct · read_document",
  "direct:schedule_task": "direct · schedule_task",
  "direct:send_document": "direct · journal_get → send_document",
  "status:journal_get": "direct · journal_get(JB-) + ledger",
  planner: "planner → trợ lý con",
  chat: "trò chuyện",
  preview: "xem trước",
};

export function RouteChip({ route }: { route: string | null }) {
  const w = routeWorker(route);
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-ink">
      {w && <AgentAvatar role={w} size={20} />}
      <span className={w === "executor" ? "font-semibold text-brand-600" : ""}>{route ? (ROUTE_LABEL[route] ?? route) : "—"}</span>
    </span>
  );
}

export function RefChips({ refs }: { refs: string[] }) {
  if (!refs.length) return <span className="text-ink-soft">—</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {refs.map((r) => (
        <span key={r} className="rounded-md border border-line bg-tile px-1.5 py-0.5 font-mono text-[11px] text-ink">
          {r}
        </span>
      ))}
    </span>
  );
}

/** ⑦ build status of one turn: invalid XML · truncated · job ledger not ready · ok */
export function BuildPills({ t }: { t: { valid: boolean; truncated: boolean; jobs_complete: boolean } }) {
  return (
    <span className="flex flex-wrap gap-1">
      {!t.valid && <Badge tone="red">XML không hợp lệ</Badge>}
      {t.truncated && <Badge tone="amber">đã cắt</Badge>}
      {!t.jobs_complete && <Badge tone="amber">sổ việc chưa sẵn sàng</Badge>}
      {t.valid && !t.truncated && t.jobs_complete && <Badge tone="green">ok</Badge>}
    </span>
  );
}

export const fmtTime = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" });
};

export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2" aria-busy="true" aria-label="Đang tải">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-4 animate-pulse rounded bg-tile" style={{ width: `${80 - i * 10}%` }} />
      ))}
    </div>
  );
}
