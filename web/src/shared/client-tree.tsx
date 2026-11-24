import { useCallback, useMemo, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import type { ClientRef, PlatformGroupKey } from "../tree-api-client";

/**
 * PHASE-0.91 R-CLIENT-TREE - shared pieces of the Client › platform group › channel › items pages (Sessions, Lịch hẹn,
 * Memory): one look for the client label, the platform group, the summary tiles and the filter chips, and filters kept
 * in the URL so a link opens the same view (R-CT-6).
 */

const GROUP_DOT: Record<PlatformGroupKey, string> = {
  zalo: "bg-ch-zalo",
  facebook: "bg-ch-facebook",
  web: "bg-ch-web",
  zalo_oa: "bg-ch-oa",
  tiktok_shop: "bg-neutral-500",
  shopee: "bg-neutral-500",
  other: "bg-neutral-400",
};

export const GROUP_LABEL: Record<PlatformGroupKey, string> = {
  zalo: "Zalo cá nhân",
  facebook: "Facebook",
  web: "Web",
  zalo_oa: "Zalo OA",
  tiktok_shop: "TikTok Shop",
  shopee: "Shopee",
  other: "Khác",
};

export function GroupDot({ group }: { group: PlatformGroupKey }) {
  return <span className={`inline-block h-2 w-2 shrink-0 rounded-[3px] ${GROUP_DOT[group] ?? GROUP_DOT.other}`} />;
}

export function GroupLabel({ group, label }: { group: PlatformGroupKey; label?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-0.5 text-[12px] font-semibold text-ink">
      <GroupDot group={group} />
      {label ?? GROUP_LABEL[group]}
    </span>
  );
}

export function ClientLabel({ client, tenantId }: { client?: ClientRef; tenantId: number }) {
  const key = client?.key ?? (tenantId > 0 ? `k-${tenantId}` : "cell");
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <span className="truncate font-semibold text-ink">{client?.domain || (tenantId > 0 ? "Chưa rõ domain" : "Số của cell")}</span>
      <span className="shrink-0 rounded-md border border-line bg-surface px-1.5 font-mono text-[11px] text-ink-soft">{key}</span>
    </span>
  );
}

export function SummaryTile({
  label,
  value,
  sub,
  active,
  danger,
  onClick,
}: {
  label: string;
  value: string;
  sub?: string;
  active?: boolean;
  danger?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`gc-card grid gap-1 px-4 py-3.5 text-left transition-shadow ${active ? "ring-2 ring-brand-500" : "hover:ring-1 hover:ring-line"}`}
    >
      <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">{label}</span>
      <span className={`text-[26px] font-bold leading-none tabular-nums ${danger ? "text-red-600" : "text-ink"}`}>{value}</span>
      {sub && <span className="text-[12px] text-ink-soft">{sub}</span>}
    </button>
  );
}

export function FilterChips<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T | "";
  options: { value: T | ""; label: ReactNode; count?: number }[];
  onChange: (v: T | "") => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={label}>
      <span className="mr-0.5 text-[12px] text-ink-soft">{label}</span>
      {options.map((o) => (
        <button
          key={o.value || "all"}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[13px] ${
            value === o.value ? "border-transparent bg-brand-50 font-semibold text-brand-700" : "border-line bg-surface text-ink-soft hover:bg-tile"
          }`}
        >
          {o.label}
          {o.count !== undefined && <span className="tabular-nums opacity-80">{o.count.toLocaleString("vi-VN")}</span>}
        </button>
      ))}
    </div>
  );
}

/** Filters in the URL: `get(key)` + `set({ key: value })` (empty value removes the key, page resets unless set) */
export function useUrlFilters() {
  const [params, setParams] = useSearchParams();
  const get = useCallback((k: string) => params.get(k) ?? "", [params]);
  const set = useCallback(
    (patch: Record<string, string | number | null | undefined>) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(patch)) {
            if (v === null || v === undefined || v === "") next.delete(k);
            else next.set(k, String(v));
          }
          if (!("page" in patch)) next.delete("page");
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );
  const all = useMemo(() => Object.fromEntries(params.entries()), [params]);
  // [2026-10-22 11:16 AM Johnny Chu - Chu Hoàng Anh] stable object: a page whose effect depends on `f` re-ran on EVERY render (ops "Việc hôm nay" fetched
  // /api/ops/jobs forever). Now `f` changes only when the URL query changes.
  return useMemo(() => ({ get, set, all }), [get, set, all]);
}

export const fmtNum = (n: number) => n.toLocaleString("vi-VN");

/** 1 234 567 ⇒ "1,2 tr" / "1,2 tỷ" for tiles */
export function fmtCompact(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toLocaleString("vi-VN", { maximumFractionDigits: 2 })} tỷ`;
  if (n >= 1e6) return `${(n / 1e6).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} tr`;
  return fmtNum(n);
}
