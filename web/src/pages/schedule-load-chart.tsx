/**
 * PHASE-0.91 doc 61 SP-D3 - runs in the next 24 hours by hour of the bot time zone (R-SCALE-7: where jobs pile up).
 * The highest bar is marked; a click filters the tree to that hour, a second click clears it.
 */
export function ScheduleLoadChart({ load, hour, onHour }: { load: number[]; hour: number | null; onHour: (h: number | null) => void }) {
  const max = Math.max(1, ...load);
  const peak = load.indexOf(Math.max(...load));
  const total = load.reduce((s, n) => s + n, 0);
  return (
    <section className="gc-card grid gap-2.5 px-4 py-3.5" aria-label="Lượt chạy 24 giờ tới">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
        <span>
          <b className="font-semibold">Lượt chạy 24 giờ tới</b> <span className="text-ink-soft">· theo giờ, mọi client · {total.toLocaleString("vi-VN")} lượt</span>
        </span>
        {total > 0 && (
          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[12px] font-semibold text-amber-700">
            Giờ dồn {String(peak).padStart(2, "0")}:00 · {load[peak]!.toLocaleString("vi-VN")} lượt
          </span>
        )}
      </div>
      <div className="grid h-20 items-end gap-[3px]" style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}>
        {load.map((v, h) => (
          <button
            key={h}
            type="button"
            title={`${String(h).padStart(2, "0")}:00 · ${v.toLocaleString("vi-VN")} lượt`}
            aria-label={`${String(h).padStart(2, "0")}:00, ${v} lượt`}
            aria-pressed={hour === h}
            onClick={() => onHour(hour === h ? null : h)}
            className={`min-h-[3px] rounded-t-[3px] border-t-2 ${
              hour === h
                ? "border-brand-500 bg-brand-500"
                : h === peak && v > 0
                  ? "border-amber-500 bg-amber-50"
                  : "border-brand-500 bg-brand-50"
            }`}
            style={{ height: `${Math.max(3, Math.round((v / max) * 80))}px` }}
          />
        ))}
      </div>
      <div className="grid text-center text-[10px] text-ink-soft" style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}>
        {load.map((_, h) => (
          <span key={h}>{h % 3 === 0 ? String(h).padStart(2, "0") : ""}</span>
        ))}
      </div>
    </section>
  );
}
