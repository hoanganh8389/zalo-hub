// [2026-10-26 10:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B14 (D141-16, doc 50 §3.2) — `schedule_task` action='create_many': PURE helpers (merge same-job cron items, batch ref, name tag).
// No DB, no env. The batch ref lives in the job `name` ("… [SB-4F2K]") — no new column / table (R-TABLE-FREEZE).

export const MAX_BATCH_ITEMS = 10;
export const BATCH_REF_RE = /^SB-[A-Z0-9]{3,8}$/;
const TAG_RE = /\s*\[(SB-[A-Z0-9]{3,8})\]\s*$/;

/** "SB-" + 4 base-36 chars from the clock; the batch is told apart in one chat by the tag in the job name, the job id stays the key */
export function newBatchRef(now = Date.now()): string {
  return `SB-${(now % 1_679_616).toString(36).toUpperCase().padStart(4, "0")}`;
}

export function tagName(name: string, ref: string, max: number): string {
  const tag = ` [${ref}]`;
  return name.replace(TAG_RE, "").slice(0, Math.max(1, max - tag.length)).trim() + tag;
}

export function batchRefOf(name: string): string | null {
  return TAG_RE.exec(name)?.[1] ?? null;
}

export type BatchItem = { name: string; kind: "message" | "agent"; payload: string; schedule: { kind: string; expr?: string; [k: string]: unknown }; [k: string]: unknown };

const HOURS_RE = /^\d{1,2}(,\d{1,2})*$/;

/** PURE — two items of the SAME job at different hours of the same days ("0 8 * * *" + "0 13 * * *") become ONE cron "0 8,13 * * *". Returns the merged list and which input indexes were merged. */
export function mergeCronItems<T extends BatchItem>(items: readonly T[]): { items: T[]; merged: number[][] } {
  const out: { item: T; from: number[] }[] = [];
  items.forEach((it, i) => {
    const key = `${it.kind}\u0000${String(it.payload).trim()}`;
    const f = it.schedule.kind === "cron" && typeof it.schedule.expr === "string" ? it.schedule.expr.trim().split(/\s+/) : null;
    if (f && f.length === 5 && /^\d{1,2}$/.test(f[0]!) && HOURS_RE.test(f[1]!)) {
      const hit = out.find((o) => {
        const g = o.item.schedule.kind === "cron" && typeof o.item.schedule.expr === "string" ? o.item.schedule.expr.trim().split(/\s+/) : null;
        return g && g.length === 5 && `${o.item.kind}\u0000${String(o.item.payload).trim()}` === key && g[0] === f[0] && g[2] === f[2] && g[3] === f[3] && g[4] === f[4] && HOURS_RE.test(g[1]!);
      });
      if (hit) {
        const g = hit.item.schedule.expr!.trim().split(/\s+/);
        const hours = [...new Set([...g[1]!.split(","), ...f[1]!.split(",")].map(Number))].sort((a, b) => a - b);
        g[1] = hours.join(",");
        hit.item = { ...hit.item, schedule: { ...hit.item.schedule, expr: g.join(" ") } };
        hit.from.push(i);
        return;
      }
    }
    out.push({ item: it, from: [i] });
  });
  return { items: out.map((o) => o.item), merged: out.filter((o) => o.from.length > 1).map((o) => o.from) };
}
