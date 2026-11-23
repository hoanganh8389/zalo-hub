import { getDb } from "../../db/index.js";
import { drainBrainApiTrace } from "../../brain-api/trace.js"; // [2026-10-24 01:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B4
import { brainLogger } from "../log.js";

const log = brainLogger("trace");

/**
 * A4.2 (C-7, R-BC-9/R-BC-10) - trace nguồn của một lượt, lưu `agent_turns.meta` (JSON). CHỈ nguồn, số đếm, phiên bản,
 * thời gian - không bao giờ văn bản prompt/instruction/chunk. Đọc lại ở `/wp/brain/traces/:turn`.
 */

export type GuruSource = "profile" | "bundle" | "cell_default" | "none";
export type ContextFetched = "prefetch" | "late" | "none";
export type TraceReplyKind = "agent" | "fallback_error" | "silent";

export type TurnMeta = {
  reply_kind?: TraceReplyKind;
  /** `ai_denied:*` / `circuit_open` / `mode_manual`… khi lượt im lặng */
  denied?: string;
  guru?: { source: GuruSource; ref: string; etag: string; instruction_chars: number };
  /** [2026-10-25 01:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.136 S136-S3b — this turn ran in the chat's "xem như khách" view (the number's Guru, not the Quản gia) */
  view?: "as_customer";
  context?: { blocks: number; contact: boolean; fetched: ContextFetched; wait_ms: number };
  /** PHASE-0.91 M-1: `source` = mcp | cache | local_copy | mcp_denied (absent on traces before M-1) */
  knowledge?: { hits: number; notebooks: Record<string, string>; retrieve_ms: number; source?: "mcp" | "cache" | "local_copy" | "mcp_denied" };
  llm?: { provider: string; model: string; purpose: string; cost_usd: number | null; http: number | null; source?: string; reasoning_effort?: string };
  spans?: Record<string, number>;
  // ── PHASE-0.87 BC-12 (R-TAA-11): bằng chứng trục - không bao giờ có UID/user_hash/nội dung ──
  axis?: "twin-agent-axis@1";
  surface?: "zalo_personal" | "twinchat" | "gpt" | "channel";
  role?: "owner" | "staff" | "customer";
  modes?: string[];
  blocks?: string[];
  packs_read?: { kind: string; version: string; as_of: string }[];
  /** số item owner-capture đã ghi outbox trong lượt (file + ghi nhớ) */
  captured?: number;
  trace_id?: string;
  /** PHASE-0.88 (@mcp bizcity-mcp-standard@1): one row per site MCP call - canonical tool name, ms, ok, degraded (pack fallback) */
  // [2026-10-12 12:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P26 — + masked args / result summary (never the body)
  mcp_calls?: { tool: string; ms: number; ok: boolean; degraded: boolean; args?: Record<string, unknown>; items?: number; bytes?: number; code?: string; as_of?: string }[];
  /** PHASE-0.90 (R-CONTACT-ID, ContactOut): who the turn was for - platform + hashes only, never a raw uid / person id */
  contact?: ContactOutTrace;
  /** PHASE-0.89 S89-R4 (turn-route@1): Zalo owner/staff turns run the router in SHADOW only - what it said vs the tools the turn really used. No content, no ids. */
  /** PHASE-0.91 R-MEMORY-5-95 (M-8c, Q91-27): answer grounded in a site MCP result; null/absent = no knowledge used. No content. */
  grounded?: boolean | null;
  grounded_reason?: "no_mcp_call" | "mcp_unreachable" | "mcp_denied";
  // [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — lượt mở bởi thư job_due: id dòng Lịch site (truy ngược), không nội dung
  job?: { kind: "job_due"; run_id: string; event_id: number; workflow_id?: number; publish_scenario?: string; scenario_runs: number };
  // [2026-10-08 12:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-B5 — quyết định kịch bản của lượt (D94-21): slug/điểm/độ mạnh/trạng thái, dự đoán `would`, kênh người nhắn gọi tên. Không câu, không id.
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B2/B3 — skill ghim của lượt (K1): tên, bản, độ mạnh khớp, kế hoạch do model hay luật cứng. Không câu, không thân.
  /** [2026-10-18 03:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A4-1 (S121-M1) — thang trả lời của lượt có sổ tài liệu: bậc cao nhất đã dùng (T1 sổ đủ · T2 tìm theo mã · T3 đọc file · T4 tìm rộng · T5 gửi file) + số mục sổ. Không nội dung. */
  answer_ladder?: { rung: "T1" | "T2" | "T3" | "T4" | "T5"; docs: number };
  /** [2026-10-20 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 B1 — skill khớp theo từ nhưng KHÔNG ghim (model router không xác nhận / không có model) */
  skill_dropped?: { name: string; strength: string; reason: string };
  /** [2026-10-21 10:18 PM Johnny Chu - Chu Hoàng Anh] skill-probe@1 — discovery (catalog size) · best match · confirm · loaded / dropped(reason) · stale plans. Names + codes only. */
  skill_probe?: import("../../skills/skill-probe.js").SkillProbe;
  /** [2026-11-23 06:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K3 — always-skills loaded this turn: name@v, how many were only named (over budget), bytes, how many were considered. Never the text. */
  standing?: { loaded: string[]; named_only: number; bytes: number; considered: number };
  /** [2026-10-24 01:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B4 — brain-api@1 calls of the chat turn (fn · tool · ms · rows · source · door · gate), next to skill_probe (AC-16). Codes and counts only. */
  brain_api?: import("../../brain-api/types.js").BrainApiTraceEntry[];
  /** [2026-10-24 03:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B7 (TC-11) — the redacted Turn Context diagnostic of the chat turn: counts, codes, truncated, source_checks, route. Never message text; dropped after DIAG_RETENTION_H. */
  turn_context?: import("../../agent/turn-context/types.js").TurnContextDiag;
  skill_pinned?: { name: string; version: number; strength: string; by: string; /** S102-B5: made | forced | failed | unavailable */ file?: string; blocked_fetch?: number; dropped_rows?: number; /** T102-2: lần đọc được chỉ vì người dùng tự dán URL/tên miền ngoài `sources` của skill */ user_supplied_source?: number };
  scenario_hint?: { pack_version: string; would: string; publish_intent: boolean; channels: string[]; matches: { slug: string; score: number; strength: string; status: string }[] };
  // [2026-10-08 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-2 — thang tóm tắt của lượt: ký tự đã nạp, tầng có mặt, tầng bị bỏ vì ngân sách. Không nội dung.
  ladder?: { chars: number; levels: Record<string, boolean>; dropped: string[] };
  // [2026-10-08 01:54 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-MEM-H3 — số điều ghi nhớ lâu dài đọc từ client (memory.recall) trong lượt. Không nội dung.
  memory_site?: number;
  route?: { mode: "shadow"; ms: number; needs?: string[]; confidence?: number; reason_code?: string; action?: boolean; skipped?: string; missed?: string[]; unused?: string[] };
  // [2026-10-09 04:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-CU2 — bước "Tư vấn" của lượt (luật bác sĩ R-BCB-9): miền, bước đạt tới, ứng viên/điểm/ngưỡng, món đã gợi ý. Không câu hỏi/đáp, không UID.
  consult?: ConsultMetaTrace;
  /** [2026-10-11 11:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G3 fix — lượt có mở commerce.search_products không (vì sao product_lookup còn/rút) */
  search_offered?: boolean;
  /** [2026-10-21 09:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B3 — vì sao tool vắng khỏi lượt: một dòng mỗi cổng (số tool + ≤ 5 tên tool gốc). Không tên tool site. */
  tool_drops?: { gate: string; n: number; keys: string[] }[];
  /** [2026-10-26 10:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B16 (D141-17) — tool-fit@1: yêu cầu ⇒ tool mong đợi ⇒ tool đã gọi ⇒ điểm 0–100 bằng mã. Câu hỏi đã che số dài, cắt 200. */
  fit?: import("../../ops/tool-fit.js").ToolFit;
  /** [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B11 — the pinned skill's tools that are outside the frame of this turn (record only) */
  skill_frame?: { skill: string; out_of_frame: string[] };
  /** [2026-10-21 09:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B2 — tokens of the orchestration calls of the turn (router layers, planner), part of the turn total. Counts only. */
  orch?: Partial<Record<"router" | "plan", { in: number; out: number; calls: number }>>;
  /** [2026-10-21 09:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B10 — job-request@1 of the turn: kind, decision, slots, session — counts and kinds only, never the words */
  request?: import("../../agent/intake/job-request.js").JobRequest;
  /** [2026-10-21 09:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B24 — a new session opened by this turn (idle ≥ N h / command) + the one notice line put in front of the reply */
  session?: { signal: "idle" | "command"; hours?: number; compact: boolean; notice?: string };
  /**
   * [2026-10-24 09:08 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-4 — the background-job door of this turn: open / closed and WHY (the "Cổng việc nền" log line, kept in the
   * DB because the logs of a container are gone after an image swap — the 2026-10-23 22:31 case could not be read the next morning). Codes only.
   */
  door?: { open: boolean; why: string[]; source: string; kind: string | null; conf: number | null; tasks: number; /** W6-4b: no intent ⇒ why (router_not_ready · not_worth · model_unparsed · model_low_conf · model_error · model_breaker · …+heuristic_null) and how many tools the turn could rank */ intent_miss?: string; tools?: number; /** S136-S3b: the router said "xem như khách" (as_customer) / "thôi vai đó" (self) on this message */ view?: "as_customer" | "self"; /** W6-16: the door was open but no job started: "no_plan" (the planner gave none / refused) or "error:<message>" */ plan_miss?: string };
  /** W6-4 — what the job inbox did with this message: the job it met, whether that job was live, and the road taken (codes only) */
  inbox?: { job_id: string; status: string; live: boolean; why: string; idle_min: number; road: "gate" | "status" | "note" | "closed_stale" | "passed" };
  /**
   * W6-6 (mạch hội thoại) — this turn ENDED WITH A QUESTION about the owner's request (chat road): the next short reply is joined to that request before the intent layer.
   * Kinds and counts only — the words stay in `messages`.
   */
  open_ask?: { at: string; kind: string; groups: string[]; q_chars: number };
};

/** [2026-10-09 04:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-CU2 — `meta.consult` (lane CU §3): step 1 Hỏi · 2 Hiểu · 3 Tìm · 4 Khớp · 5 Gợi ý */
export type ConsultMetaTrace = {
  domain: string;
  step_reached: 1 | 2 | 3 | 4 | 5;
  questions_asked: number;
  restated: boolean;
  tool: string;
  ms: number;
  candidates: { ref: string; score: number; basis: string; excluded: boolean }[];
  threshold: number;
  picked: string[];
  /** [2026-10-11 12:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G2b (R-BCB-9 ngoại lệ gọi đúng tên) — ref chọn VÌ khách gọi đúng tên (không áp ngưỡng) */
  named?: string[];
  next_tool: string;
  /** [2026-10-12 12:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B3 — độ hiểu đo trước tool (doc 20 §3 U5); không giá trị need (R-CID-11) */
  understanding?: UnderstandingTrace;
};

/** [2026-10-12 12:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B3 — `meta.consult.understanding`: điểm, ngưỡng, trường thiếu, vòng hỏi, nguồn từng trường biết */
export type UnderstandingTrace = { score: number; threshold: number; missing: string[]; round: number; basis: Record<string, string>; tool: string; pack: string; decision: "ask" | "run" | "run_out_of_rounds" };

export type ContactOutTrace = { platform: string; platform_ref: string; person_ref?: string };

export type AxisTraceView = Pick<TurnMeta, "axis" | "surface" | "role" | "modes" | "blocks" | "packs_read" | "captured" | "trace_id" | "mcp_calls" | "contact">;

/** Trích phần bằng chứng trục cho danh sách trace (lượt cũ trước PHASE-0.87 ⇒ object rỗng) */
export function axisOfMeta(meta: TurnMeta | null): AxisTraceView {
  if (!meta?.axis) return {};
  return {
    axis: meta.axis,
    surface: meta.surface,
    role: meta.role,
    modes: meta.modes ?? [],
    blocks: meta.blocks ?? [],
    packs_read: meta.packs_read ?? [],
    captured: meta.captured ?? 0,
    trace_id: meta.trace_id,
    // PHASE-0.88: only when the turn called the site over MCP (older turns keep their exact shape)
    ...(meta.mcp_calls?.length ? { mcp_calls: meta.mcp_calls } : {}),
    ...(meta.contact ? { contact: meta.contact } : {}),
  };
}

/** Ánh xạ `AgentReplyKind` của agent-loop sang `reply_kind` của C-7 */
export function traceReplyKind(kind: string | undefined): TraceReplyKind {
  return kind === "agent" ? "agent" : kind ? "fallback_error" : "silent";
}

export async function saveTurnMeta(turnId: number, meta: TurnMeta): Promise<void> {
  try {
    // [2026-10-24 01:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B4 — the brain-api lines of this turn (kept per trace id by brain-api/trace.ts) ride into the meta, then leave memory
    if (meta.trace_id && !meta.brain_api) {
      const lines = drainBrainApiTrace(meta.trace_id);
      if (lines.length) meta.brain_api = lines;
    }
    await getDb().run("UPDATE agent_turns SET meta = ? WHERE id = ?", [JSON.stringify(meta), turnId]);
  } catch (err) {
    // Trace là phụ: lỗi ghi không được làm hỏng lượt đã trả lời
    log.warn({ turnId, err: err instanceof Error ? err.message : String(err) }, "Không ghi được trace meta của lượt");
  }
}

export async function getTurnMeta(turnId: number): Promise<TurnMeta | null> {
  const row = await getDb().get<{ meta: string | null }>("SELECT meta FROM agent_turns WHERE id = ?", [turnId]);
  if (!row?.meta) return null;
  try {
    return JSON.parse(row.meta) as TurnMeta;
  } catch {
    return null;
  }
}
