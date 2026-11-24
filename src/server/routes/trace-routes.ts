import { Hono } from "hono";
import {
  getRecentTurns,
  getRecentTurnsAllThreads,
  getTurnOwner,
  getTurnTrace,
} from "../../agent/agent-trace-store.js";
import { redactSteps, redactTurnRow } from "../tenant-redact.js";
// [2026-10-08 11:36 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C8 — Trace agent: bước "Gợi ý kịch bản" + "Gói đã đọc" + thang tóm tắt từ agent_turns.meta (không nội dung, không id)
import { getTurnMeta } from "../../brain-core/trace/turn-meta.js";
import { bizcityClientSyncLast } from "../../brain-core/packs/client-sync-log.js";
import { SITE_PACK_HASH } from "../../brain-core/packs/store.js";
import { getDb } from "../../db/index.js";
import { tenantIdOf } from "../../tenant/tenant-registry.js";

/** [2026-10-08 11:36 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C8 — phần meta trang Trace cần: scenario_hint, ladder, packs_read + bản gói automation số đang giữ và "site đã báo bản mới SAU lượt này" */
export async function bizcityTraceTurnMeta(turnId: number, accountId: string | undefined) {
  const meta = await getTurnMeta(turnId);
  if (!meta) return null;
  const out: Record<string, unknown> = {};
  if (meta.scenario_hint) out.scenario_hint = meta.scenario_hint;
  if (meta.ladder) out.ladder = meta.ladder;
  if (meta.packs_read?.length) out.packs_read = meta.packs_read;
  // [2026-10-09 04:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-CU2 — thẻ "Tư vấn": ref, điểm, basis, ngưỡng, bước - không câu chữ, không UID
  if (meta.consult) out.consult = meta.consult;
  // [2026-10-11 06:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B23 — việc nghiên cứu sâu mà lượt này đã mở (origin chat, origin_ref = trace_id); không nội dung
  if (meta.trace_id) {
    const hj = await getDb().all<{ job_id: string; status: string; kind: string; error_code: string }>(
      "SELECT job_id, status, kind, error_code FROM harness_jobs WHERE origin = 'chat' AND origin_ref = ? ORDER BY created_at ASC LIMIT 5",
      [meta.trace_id],
    ).catch(() => []);
    if (hj.length) out.harness_jobs = hj.map((j) => ({ job_id: j.job_id, status: j.status, kind: j.kind || null, code: j.error_code || null }));
  }
  // [2026-10-11 11:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G3 fix — vai + tool tìm có mở không: selfcheck lượt chat biết vì sao không vào vòng tư vấn (không UID, không chữ)
  if (meta.role) out.role = meta.role;
  if (typeof meta.search_offered === "boolean") out.search_offered = meta.search_offered;
  if (meta.scenario_hint && accountId) {
    const tenantId = tenantIdOf(accountId);
    const row = await getDb().get<{ version: string; synced_at: string }>(
      "SELECT version, synced_at FROM projection_packs WHERE tenant_id = ? AND account_id = ? AND kind = 'automation' AND user_hash = ?",
      [tenantId, accountId, SITE_PACK_HASH],
    );
    const turn = await getDb().get<{ created_at: string }>("SELECT created_at FROM agent_turns WHERE id = ?", [turnId]);
    const inv = tenantId > 0 ? bizcityClientSyncLast(tenantId, accountId).invalidate : undefined;
    out.scenario_pack = {
      version: row?.version ?? "",
      fetched_at: row?.synced_at ?? null,
      site_newer_after_turn: !!(inv && turn?.created_at && inv.at > turn.created_at),
      site_newer_at: inv && turn?.created_at && inv.at > turn.created_at ? inv.at : null,
    };
  }
  return Object.keys(out).length ? out : null;
}

/**
 * /api/traces - xem lại từng step của lượt agent.
 *
 * Chỉ ĐỌC, không có đường sửa hay xóa: trace là bằng chứng chẩn đoán, sửa được
 * thì hết giá trị. Dọn thì đã có tác vụ định kỳ theo AGENT_TRACE_RETENTION_DAYS.
 *
 * Phân trang bằng CON TRỎ (`?before=<id lượt cuối trang trước>`), không phải
 * offset: trang này sắp theo id giảm dần và lượt mới ghi vào liên tục, nên
 * offset sẽ trượt - bấm "Xem thêm" đúng lúc bot vừa trả lời là lặp lại vài lượt
 * vừa xem. Con trỏ theo id thì không trượt.
 */

/** Số lượt tối đa trả về mỗi lần - chính sách tự đặt, đủ để lần lại vài ngày gần đây */
const MAX_TURNS = 50;

function soLuong(raw: string | undefined): number {
  return Math.min(MAX_TURNS, Number(raw) || MAX_TURNS);
}

/**
 * Đọc `?before=`. Trả `undefined` khi không có, `null` khi có mà hỏng.
 *
 * Phân biệt hai ca đó vì con trỏ hỏng KHÔNG được rơi về trang đầu - client sẽ
 * nối thêm đúng những lượt vừa xem và cuộn mãi không tới đáy. Luật lấy từ
 * `list_sessions` của Hermes: "Unknown cursor -> empty page".
 */
function docConTro(raw: string | undefined): number | undefined | null {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * Lấy DƯ một lượt để biết còn dữ liệu phía sau mà không phải chạy thêm câu
 * COUNT trên bảng đang quét toàn phần. Cắt phần dư trước khi trả về.
 */
function catTrang<T extends { id: number }>(
  duLieu: T[],
  limit: number,
): { turns: T[]; nextCursor: number | null } {
  const conNua = duLieu.length > limit;
  const turns = conNua ? duLieu.slice(0, limit) : duLieu;
  return { turns, nextCursor: conNua ? (turns[turns.length - 1]?.id ?? null) : null };
}

export const traceRoutes = new Hono()

  // Lượt gần đây của MỌI thread - nguồn cho trang Trace ở sidebar.
  // Khai TRƯỚC "/:accountId/:threadId" để không bị route đó nuốt mất.
  .get("/", async (c) => {
    const before = docConTro(c.req.query("before"));
    if (before === null) return c.json({ turns: [], nextCursor: null });
    const limit = soLuong(c.req.query("limit"));
    const trang = catTrang(await getRecentTurnsAllThreads(limit + 1, before), limit);
    return c.json({ ...trang, turns: trang.turns.map(redactTurnRow) });
  })

  .get("/turn/:turnId", async (c) => {
    const turnId = Number(c.req.param("turnId"));
    // Chặn trước khi chạm DB: id rác vào prepare statement là lỗi khó đọc
    if (!Number.isInteger(turnId) || turnId <= 0) {
      return c.json({ error: "turnId phải là số nguyên dương" }, 400);
    }
    const owner = await getTurnOwner(turnId);
    // [2026-10-08 11:36 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C8 — thêm `meta` (null khi lượt cũ không có) - danh sách step giữ nguyên hình
    return c.json({ steps: redactSteps(owner?.accountId, await getTurnTrace(turnId)), meta: await bizcityTraceTurnMeta(turnId, owner?.accountId) });
  })

  .get("/:accountId/:threadId", async (c) => {
    const before = docConTro(c.req.query("before"));
    if (before === null) return c.json({ turns: [], nextCursor: null });
    const limit = soLuong(c.req.query("limit"));
    return c.json(
      catTrang(
        await getRecentTurns(c.req.param("accountId"), c.req.param("threadId"), limit + 1, before),
        limit,
      ),
    );
  });
