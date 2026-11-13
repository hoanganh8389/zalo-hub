/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 09:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B31 — sự kiện nhãn `label-event@1` (doc 50 §3 DR-2): mỗi lần người xác nhận / sửa / từ chối /
// để hết hạn một đề xuất của máy ⇒ MỘT dòng `cell_label_events`. diff THEO TRƯỜNG (trước = máy, sau = người), chỉ trường có cấu trúc: chuỗi > 300 ký tự là chữ tự do ⇒ bỏ cả trường.
// Nhãn người không tạo lại được về sau ⇒ ghi ngay; nhưng ghi nhãn không bao giờ làm hỏng lượt chat (lỗi ⇒ log warn). Giữ 400 ngày.
import { getDb } from "../db/index.js";
import { createLogger } from "../shared/logger.js";

const log = createLogger("label-events");

export type LabelEvent = {
  tenantId: number;
  accountId: string;
  subjectRef: string;
  /** e.g. "book-intent@1" */
  contract: string;
  outcome: "ok" | "edit" | "reject" | "expire";
  diff: Record<string, { before: unknown; after: unknown }>;
  actorRole: "owner" | "staff";
  model: string;
  promptVersion: string;
  at?: string;
};

export const LABEL_EVENTS_RETENTION_DAYS = 400;
const TEXT_MAX = 300;
const MAX_FIELDS = 40;
const MAX_OBJ_KEYS = 20;
const MAX_ARRAY = 20;
const OUTCOMES = new Set(["ok", "edit", "reject", "expire"]);
const DROP = Symbol("drop");

type Scalar = string | number | boolean | null;
const scalar = (v: unknown): Scalar | typeof DROP => {
  if (v === null || v === undefined) return null;
  if (typeof v === "string") return v.length > TEXT_MAX ? DROP : v;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "boolean") return v;
  return DROP;
};

/** Một vế của diff: số / chuỗi ngắn / bool / null, mảng ngắn các giá trị đó, hoặc object PHẲNG nhỏ. Còn lại (lồng sâu, chữ dài) ⇒ DROP. Thuần. */
function sideOf(v: unknown): unknown {
  const s = scalar(v);
  if (s !== DROP) return s;
  if (Array.isArray(v)) {
    if (v.length > MAX_ARRAY) return DROP;
    const out = v.map(scalar);
    return out.includes(DROP) ? DROP : out;
  }
  if (v && typeof v === "object") {
    const e = Object.entries(v as Record<string, unknown>);
    if (e.length > MAX_OBJ_KEYS) return DROP;
    const out: Record<string, Scalar> = {};
    for (const [k, x] of e) {
      const y = scalar(x);
      if (y === DROP) return DROP;
      out[k.slice(0, 64)] = y;
    }
    return out;
  }
  return DROP;
}

/** diff chỉ giữ trường có cấu trúc (DR-2). Thuần, export cho test. */
export function bizcityCleanLabelDiff(diff: unknown): LabelEvent["diff"] {
  const out: LabelEvent["diff"] = {};
  if (!diff || typeof diff !== "object" || Array.isArray(diff)) return out;
  for (const [k, pair] of Object.entries(diff as Record<string, unknown>)) {
    if (Object.keys(out).length >= MAX_FIELDS) break;
    if (!pair || typeof pair !== "object") continue;
    const p = pair as { before?: unknown; after?: unknown };
    const before = sideOf(p.before);
    const after = sideOf(p.after);
    if (before === DROP || after === DROP) continue;
    out[k.slice(0, 64)] = { before, after };
  }
  return out;
}

let lastPrune = 0;

/** Ghi một sự kiện nhãn. Không bao giờ ném. */
export async function bizcityRecordLabelEvent(e: LabelEvent): Promise<void> {
  try {
    if (!OUTCOMES.has(e.outcome)) throw new Error(`outcome lạ: ${String(e.outcome)}`);
    const at = e.at && !Number.isNaN(Date.parse(e.at)) ? new Date(e.at).toISOString() : new Date().toISOString();
    await getDb().run(
      "INSERT INTO cell_label_events (created_at, tenant_id, account_id, subject_ref, contract, outcome, diff_json, actor_role, model, prompt_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [
        at,
        Math.max(0, Math.round(Number(e.tenantId)) || 0),
        String(e.accountId ?? "").slice(0, 64),
        String(e.subjectRef ?? "").slice(0, 96),
        String(e.contract ?? "").slice(0, 40),
        e.outcome,
        JSON.stringify(bizcityCleanLabelDiff(e.diff)),
        e.actorRole === "staff" ? "staff" : "owner",
        String(e.model ?? "").slice(0, 128),
        String(e.promptVersion ?? "").slice(0, 40),
      ],
    );
    const now = Date.now();
    if (now - lastPrune > 6 * 3600_000) {
      lastPrune = now;
      void bizcityPruneLabelEvents(now).catch(() => undefined);
    }
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err), contract: String(e?.contract ?? "").slice(0, 40) }, "Không ghi được sự kiện nhãn - bỏ qua");
  }
}

type Row = { created_at: string; tenant_id: number; account_id: string; subject_ref: string; contract: string; outcome: string; diff_json: string; actor_role: string; model: string; prompt_version: string };

/** Mọi sự kiện nhãn của một tệp (cũ trước) */
export async function bizcityLabelEventsOf(tenantId: number, subjectRef: string): Promise<LabelEvent[]> {
  const rows = await getDb().all<Row>(
    "SELECT created_at, tenant_id, account_id, subject_ref, contract, outcome, diff_json, actor_role, model, prompt_version FROM cell_label_events WHERE tenant_id = ? AND subject_ref = ? ORDER BY id ASC LIMIT 500",
    [Math.max(0, Math.round(Number(tenantId)) || 0), String(subjectRef ?? "").slice(0, 96)],
  );
  return rows.map((r) => {
    let diff: LabelEvent["diff"] = {};
    try {
      diff = JSON.parse(r.diff_json) as LabelEvent["diff"];
    } catch {
      /* dòng hỏng ⇒ diff rỗng */
    }
    return {
      tenantId: Number(r.tenant_id),
      accountId: r.account_id,
      subjectRef: r.subject_ref,
      contract: r.contract,
      outcome: (OUTCOMES.has(r.outcome) ? r.outcome : "ok") as LabelEvent["outcome"],
      diff,
      actorRole: r.actor_role === "staff" ? "staff" : "owner",
      model: r.model,
      promptVersion: r.prompt_version,
      at: r.created_at,
    };
  });
}

/** Xoá sự kiện quá 400 ngày. Trả số dòng đã xoá. */
export async function bizcityPruneLabelEvents(nowMs: number = Date.now()): Promise<number> {
  const cutoff = new Date(nowMs - LABEL_EVENTS_RETENTION_DAYS * 86_400_000).toISOString();
  return (await getDb().run("DELETE FROM cell_label_events WHERE created_at < ?", [cutoff])).changes;
}
