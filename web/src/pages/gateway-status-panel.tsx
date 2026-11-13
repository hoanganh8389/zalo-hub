import { useEffect, useState } from "react";
import type { GatewayAreaStatus } from "../dashboard-api-client";
import { api } from "../dashboard-api-client";
import { Badge } from "../shared/ui-bits";

// [2026-10-13 07:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C11 — bảng chỉ đọc "Cổng cell: trạng thái các công cụ" (có/không + mục cần điền); không bí mật, giao diện sáng
export function GatewayStatusPanel({ refreshKey }: { refreshKey: unknown }) {
  const [areas, setAreas] = useState<GatewayAreaStatus[] | null>(null);
  useEffect(() => {
    let alive = true;
    api
      .platformGatewayStatus()
      .then((r) => alive && setAreas(r.areas))
      .catch(() => alive && setAreas(null));
    return () => {
      alive = false;
    };
  }, [refreshKey]);
  if (!areas) return null;
  const ok = areas.filter((a) => a.ready).length;
  return (
    <div className="gc-card mb-6 px-5 py-3.5" data-testid="gateway-status-panel">
      <div className="flex items-center gap-2">
        <span className="text-[14px] font-medium text-ink">Cổng cell: trạng thái các công cụ</span>
        <Badge tone={ok === areas.length ? "blue" : "amber"} dot={false}>
          {ok}/{areas.length} sẵn sàng
        </Badge>
      </div>
      <ul className="mt-2 divide-y divide-line">
        {areas.map((a) => (
          <li key={a.area} className="flex flex-wrap items-baseline gap-x-3 py-1.5 text-[13px]">
            <span className="w-32 shrink-0 font-medium text-ink">{a.label}</span>
            <span className={a.ready ? "font-medium text-emerald-700" : "font-medium text-red-600"}>{a.ready ? "Có" : "Không"}</span>
            {!a.ready && <span className="text-[12px] text-ink-soft">Cần điền: {a.fill}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
