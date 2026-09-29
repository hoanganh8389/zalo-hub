/**
 * Bộ đếm/histogram nội bộ cho `/wp/metrics` (1c-5, 2c-4): latency lượt, hàng
 * chờ, outbox, lỗi Zalo, lỗi LLM - theo tenant khi có. Định dạng text kiểu
 * Prometheus để Network-admin/Hub cào; KHÔNG có nhãn chứa nội dung tin/prompt.
 * Sống trong bộ nhớ (reset khi restart) - đủ cho cảnh báo theo cửa sổ ngắn.
 */

const BUCKETS_MS = [250, 500, 1000, 2000, 4000, 8000, 15000, 30000, 60000, 120000, 300000];

type Hist = { buckets: number[]; sum: number; count: number };
const turnLatency = new Map<string, Hist>();
const counters = new Map<string, number>();

function hist(key: string): Hist {
  let h = turnLatency.get(key);
  if (!h) {
    h = { buckets: BUCKETS_MS.map(() => 0), sum: 0, count: 0 };
    turnLatency.set(key, h);
  }
  return h;
}

export function observeTurnLatency(tenantId: number, ms: number): void {
  const h = hist(String(tenantId));
  h.count++;
  h.sum += ms;
  for (let i = 0; i < BUCKETS_MS.length; i++) if (ms <= BUCKETS_MS[i]!) h.buckets[i]!++;
}

export function incCounter(name: string, labels: Record<string, string | number> = {}, by = 1): void {
  const key = `${name}{${Object.entries(labels)
    .map(([k, v]) => `${k}="${String(v).replace(/"/g, "'")}"`)
    .join(",")}}`;
  counters.set(key, (counters.get(key) ?? 0) + by);
}

export function metricsSnapshot(): { counters: Record<string, number>; turns: Record<string, Hist> } {
  return { counters: Object.fromEntries(counters), turns: Object.fromEntries(turnLatency) };
}

/** Text Prometheus exposition. `extra` = gauge tính lúc gọi (outbox, queue…). */
export function renderPrometheus(extra: { name: string; help: string; value: number; labels?: Record<string, string | number> }[]): string {
  const lines: string[] = [];
  lines.push("# HELP zalohub_turn_latency_ms Latency lượt agent (ms) theo tenant");
  lines.push("# TYPE zalohub_turn_latency_ms histogram");
  for (const [tenant, h] of turnLatency) {
    for (let i = 0; i < BUCKETS_MS.length; i++) {
      lines.push(`zalohub_turn_latency_ms_bucket{tenant="${tenant}",le="${BUCKETS_MS[i]}"} ${h.buckets[i]}`);
    }
    lines.push(`zalohub_turn_latency_ms_bucket{tenant="${tenant}",le="+Inf"} ${h.count}`);
    lines.push(`zalohub_turn_latency_ms_sum{tenant="${tenant}"} ${h.sum}`);
    lines.push(`zalohub_turn_latency_ms_count{tenant="${tenant}"} ${h.count}`);
  }
  const byName = new Map<string, string[]>();
  for (const [key, v] of counters) {
    const name = key.slice(0, key.indexOf("{"));
    const arr = byName.get(name) ?? [];
    arr.push(`${key} ${v}`);
    byName.set(name, arr);
  }
  for (const [name, arr] of byName) {
    lines.push(`# TYPE ${name} counter`);
    lines.push(...arr);
  }
  for (const g of extra) {
    lines.push(`# HELP ${g.name} ${g.help}`);
    lines.push(`# TYPE ${g.name} gauge`);
    const labels = g.labels
      ? `{${Object.entries(g.labels)
          .map(([k, v]) => `${k}="${v}"`)
          .join(",")}}`
      : "";
    lines.push(`${g.name}${labels} ${g.value}`);
  }
  return lines.join("\n") + "\n";
}

export function resetMetrics(): void {
  turnLatency.clear();
  counters.clear();
}
