/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 06:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B55/B56 — lõi tác vụ BẤT ĐỒNG BỘ của cổng cell (video · PiAPI): tạo → task_id → hỏi trạng thái
//
// TẠO (202): idempotency (RAM đang chạy + `gateway_tasks` sau khi khởi động lại; cùng khoá khác thân ⇒ 409) → ngân sách 402 → sẵn sàng 503 → 1 chỗ đồng thời 429 →
// gửi nhà cung cấp → ghi `gateway_tasks` → MỘT hàng sổ `tool` ngay khi gửi THÀNH CÔNG (callKey = task_id ⇒ INSERT trùng bị bỏ ⇒ không bao giờ tính hai lần) → x_bizcity.
// HỎI TRẠNG THÁI (200): KHÔNG tính tiền, không kiểm ngân sách, không chiếm chỗ đồng thời; tenant khác ⇒ 403, id lạ ⇒ 404. Nếu hàng đã ghi mà chưa tính tiền (cell sập giữa
// hai bước) thì lần hỏi đầu tiên tính bù đúng một lần (idempotent theo task_id).
// HOÀN TIỀN: nhà cung cấp (PiAPI / OpenRouter) KHÔNG báo hoàn tiền khi tác vụ thất bại ⇒ cell KHÔNG ghi `reversal`; trạng thái `failed` + `billed:true` được trả để Hub tự quyết
// (tặng lại / bỏ qua) theo chính sách ví của Hub. Nếu sau này nhà cung cấp báo hoàn thì thêm hàng `reversal` ở đây (một chỗ).
import type { Unit } from "../../brain-core/usage/tool-usage.js";
import { brainLogger } from "../../brain-core/log.js";
import { acquireSlot, accountFor, gate, replayHit, replayPut, type CallCtx, type Stored } from "../gateway.js";
import { OpsError, billTool, toResult, xTool, type OpResult } from "./common.js";
import { findByIdem, findTask, idemHashOf, insertTask, markBilled, setStatus, type TaskRow } from "./tasks-store.js";
import { randomBytes } from "node:crypto";

const log = brainLogger("llm-gateway-tasks");

export type CreateSpec = {
  area: "video" | "piapi";
  /** tên thao tác để tách không gian idempotency, vd `video.generate` */
  op: string;
  tool: string;
  unit: Unit;
  units: number;
  provider: string;
  model: string;
  /** băm của yêu cầu (đã chuẩn hoá) - cùng khoá idempotency khác băm ⇒ 409 */
  requestHash: string;
  /** mã 503 khi chưa sẵn sàng (`video_not_ready` · `piapi_not_ready`) */
  notReadyCode: string;
  ready: () => boolean;
  submit: () => Promise<{ task_id: string; status: string }>;
  /** trường thêm ở thân trả lời (model · operation) */
  extra: Record<string, unknown>;
};

export const TASK_ID_RE = /^[A-Za-z0-9._:-]{1,120}$/;

const rowXTool = (r: Pick<TaskRow, "op" | "tool" | "unit" | "units" | "provider" | "model" | "ledger_seq">, requestId: string | null, billed: boolean) =>
  xTool({ seq: r.ledger_seq === null ? null : Number(r.ledger_seq), requestId }, { op: r.op, tool: r.tool, unit: r.unit as Unit, units: Number(r.units), provider: r.provider, model: r.model, billed });

async function createCore(spec: CreateSpec, ctx: CallCtx, caller: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const idemHash = idemHashOf(ctx.keyId, ctx.idempotencyKey);
  if (idemHash) {
    const prev = await findByIdem(ctx.keyId, spec.op, idemHash);
    if (prev) {
      if (prev.request_hash !== spec.requestHash) throw new OpsError(409, "idempotency_conflict", "Idempotency-Key đã dùng cho yêu cầu khác", { hint: "Tạo khoá mới rồi thử lại" });
      return { status: 200, body: { ...(JSON.parse(prev.response_json) as Record<string, unknown>), idempotency_replayed: true } };
    }
  }
  await gate(ctx.keyId);
  if (!spec.ready()) throw new OpsError(503, spec.notReadyCode, "Cell chưa cấu hình khoá nhà cung cấp cho tác vụ này");
  const account = await accountFor(ctx.keyId);
  const release = acquireSlot(ctx.keyId);
  const startedAt = Date.now();
  try {
    let created: { task_id: string; status: string };
    try {
      created = await spec.submit();
    } catch (err) {
      // gửi hỏng ⇒ không tính tiền; MỘT hàng lỗi (units 0) để đếm minh bạch
      await billTool({ keyId: ctx.keyId, account, caller, callKey: `${spec.op}|err|${randomBytes(6).toString("hex")}`, tool: spec.tool, provider: spec.provider, model: spec.model, unit: spec.unit, units: 0, startedAt, ok: false, errorCode: err instanceof OpsError ? err.code : "provider_error" });
      throw err;
    }
    const b = await billTool({ keyId: ctx.keyId, account, caller, callKey: `task:${created.task_id}`, tool: spec.tool, provider: spec.provider, model: spec.model, unit: spec.unit, units: spec.units, startedAt, ok: true });
    const row = { op: spec.op, tool: spec.tool, unit: spec.unit, units: spec.units, provider: spec.provider, model: spec.model, ledger_seq: b.seq };
    const response: Record<string, unknown> = {
      success: true,
      task_id: created.task_id,
      status: created.status,
      ...spec.extra,
      idempotency_replayed: false,
      x_bizcity: rowXTool(row, b.requestId, b.seq !== null),
    };
    try {
      await insertTask({
        task_id: created.task_id, tenant_id: ctx.keyId, area: spec.area, op: spec.op, provider: spec.provider, model: spec.model, tool: spec.tool, unit: spec.unit, units: spec.units,
        idem_hash: idemHash, request_hash: spec.requestHash, response_json: JSON.stringify(response), status: created.status, caller, billed: b.seq !== null ? 1 : 0, ledger_seq: b.seq,
      });
    } catch (err) {
      // đã tính tiền + nhà cung cấp đã có tác vụ mà không ghi được chủ sở hữu: trả task_id (khách không mất tác vụ), poll sẽ 404 ⇒ ghi log để vận hành xử lý
      log.error({ tenantId: ctx.keyId, op: spec.op, err: err instanceof Error ? err.message : String(err) }, "Không ghi được gateway_tasks sau khi gửi nhà cung cấp");
    }
    return { status: 202, body: response };
  } finally {
    release();
  }
}

/** Tạo một tác vụ bất đồng bộ. Không ném. 202 = mới tạo, 200 = replay. */
export async function runCreate(spec: CreateSpec, ctx: CallCtx): Promise<OpResult> {
  try {
    const rctx: CallCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ? `${spec.op}|${spec.requestHash.slice(0, 16)}|${ctx.idempotencyKey}` : "" };
    const hit = replayHit(rctx);
    if (hit) {
      const v = await hit.value;
      if (v?.kind === "json") return { status: 200, body: { ...(v.body as Record<string, unknown>), idempotency_replayed: true }, headers: {} };
    }
    const value = createCore(spec, ctx, ctx.caller || spec.op);
    const forget = rctx.idempotencyKey ? replayPut(rctx, value.then((r): Stored => ({ kind: "json", status: 200, body: r.body })).catch(() => null)) : null;
    try {
      const r = await value;
      return { status: r.status, body: r.body, headers: {} };
    } catch (err) {
      forget?.();
      throw err;
    }
  } catch (err) {
    return toResult(err, ctx.keyId, spec.op);
  }
}

export type StatusFn = (row: TaskRow) => Promise<{ status: string } & Record<string, unknown>>;

/** Hỏi trạng thái - chỉ chủ tạo. Không tính tiền (trừ tính bù một lần nếu hàng sổ còn thiếu). Không ném. */
export async function runStatus(taskId: string, ctx: CallCtx, poll: StatusFn): Promise<OpResult> {
  try {
    if (!TASK_ID_RE.test(taskId)) throw new OpsError(422, "invalid_request", "task_id không hợp lệ");
    let row = await findTask(taskId);
    if (!row) throw new OpsError(404, "task_not_found", "Không tìm thấy tác vụ", { hint: "Tác vụ không do cell này tạo hoặc đã hết hạn" });
    if (Number(row.tenant_id) !== ctx.keyId) throw new OpsError(403, "permission_denied", "Tác vụ không thuộc khoá này");
    let requestId: string | null = null;
    if (Number(row.billed) === 0) {
      const account = await accountFor(ctx.keyId);
      const b = await billTool({ keyId: ctx.keyId, account, caller: row.caller, callKey: `task:${row.task_id}`, tool: row.tool, provider: row.provider, model: row.model, unit: row.unit as Unit, units: Number(row.units), startedAt: Date.now(), ok: true });
      if (b.seq !== null) {
        await markBilled(row.task_id, b.seq);
        row = { ...row, billed: 1, ledger_seq: b.seq };
      }
      requestId = b.requestId;
    }
    const s = await poll(row);
    if (s.status !== row.status) await setStatus(row.task_id, s.status);
    return {
      status: 200,
      body: { ...s, success: true, task_id: row.task_id, operation: row.op, x_bizcity: rowXTool(row, requestId, Number(row.billed) === 1) },
      headers: {},
    };
  } catch (err) {
    return toResult(err, ctx.keyId, "task.status");
  }
}
