/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — luật tool của lượt `job_due` (doc 70 §7 bước 4), ép bằng mã chứ không chỉ bằng prompt
import { AUTOMATION_RUN_SCENARIO_TOOL, bizcityParseScenarioRef, type SiteToolScope } from "../../brain-core/mcp/site-tools.js";
import type { HubMcpResult } from "../../brain-core/mcp/hub-mcp-client.js";
import type { BizCityJobDueTurn } from "../turn-axis.js";
import { interpretMcpResult } from "./mcp-result.js";
import { ketQuaLoi, type KetQuaLoiTool } from "./tool-failure-result.js";

/**
 * Lượt job_due là lượt CHỦ bình thường (tool đọc/tạo theo luật chủ) trừ ba điều:
 *   1. "job không đẻ job": không tool nào hẹn việc / tạo nhắc / ghi lịch (`schedule_task`, site `booking.*` ghi, tên có lịch/nhắc/cron/job).
 *   2. `automation.run_scenario` chỉ khi thư có `publish_scenario`, chỉ ĐÚNG slug đó, tối đa MỘT lần, không hỏi lại
 *      (chủ đã uỷ quyền khi đặt lịch): cell tự gọi bản xem trước rồi xác nhận bằng `confirm_token` trong cùng lượt.
 *   3. Các tool ghi khác của nhóm automation (ngoài list/run_scenario) vắng.
 * Không có tin thật nào kích hoạt lượt này ⇒ `add_reaction` cũng vắng.
 */
export const BIZCITY_JOB_DUE_DENIED_NATIVE: ReadonlySet<string> = new Set(["schedule_task", "add_reaction", "request_harness"]); // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B7 — + request_harness: lượt lịch không đẻ việc nền (D102-5; harness từ lịch chỉ qua on_anomaly)

const SCHEDULING_NAME_RE = /(schedul|remind|cron|calendar|(^|[._])jobs?([._]|$)|sync_job)/i;

/** Tool gốc của cell có được vào lượt job_due không */
export function bizcityJobDueNativeAllowed(key: string): boolean {
  return !BIZCITY_JOB_DUE_DENIED_NATIVE.has(key) && !SCHEDULING_NAME_RE.test(key);
}

/** Tool MCP của website (tên chuẩn `nhom.ten`) có được vào lượt job_due không */
export function bizcityJobDueSiteToolAllowed(name: string, readOnly: boolean, jobDue: Pick<BizCityJobDueTurn, "publishScenario">): boolean {
  if (name === AUTOMATION_RUN_SCENARIO_TOOL) return Boolean(jobDue.publishScenario);
  if (readOnly) return true;
  if (name.startsWith("booking.") || name.startsWith("automation.")) return false;
  return !SCHEDULING_NAME_RE.test(name);
}

/**
 * [2026-10-10 12:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-W13 — D95-22: khối `job` gắn vào run_scenario của lượt theo lịch để site ghi vào dòng automation_run
 * (mã lần chạy cell + workflow + dòng neo). Chỉ lịch của site (có workflowId) mới có dòng neo thật; lịch đặt qua chat thì không. THUẦN.
 */
export function bizcityJobDueLink(jobDue: Pick<BizCityJobDueTurn, "runId" | "eventId" | "workflowId">): { run_id: string; workflow_id?: number; site_event_id?: number } {
  const wf = jobDue.workflowId ?? 0;
  return { run_id: jobDue.runId.slice(0, 64), ...(wf > 0 ? { workflow_id: wf, ...(jobDue.eventId > 0 ? { site_event_id: jobDue.eventId } : {}) } : {}) };
}

/** Câu tool trả model khi bị chặn (model đọc, không tới người dùng) */
export const BIZCITY_JOB_DUE_SCENARIO_LOCKED = "job_due_scenario_locked";

export type BizCityJobDueScenarioDeps = {
  call: (scope: SiteToolScope, name: string, args: Record<string, unknown>, seq: number) => Promise<HubMcpResult>;
};

/**
 * Chạy `automation.run_scenario` trong lượt job_due: kiểm slug + một lần, bỏ `confirm_token` model tự đặt, gọi xem trước;
 * site trả `needs_confirmation` kèm token ⇒ xác nhận ngay (chủ đã uỷ quyền). Trả kết quả cuối của site, hoặc lỗi tool.
 * `jobDue.scenarioRuns` tăng TRƯỚC lời gọi site: "tối đa một lần" là một lần THỬ, kể cả khi site lỗi.
 */
export async function bizcityRunJobDueScenario(
  jobDue: BizCityJobDueTurn,
  scope: SiteToolScope,
  input: Record<string, unknown>,
  seq: number,
  deps: BizCityJobDueScenarioDeps,
): Promise<{ ok: true; r: HubMcpResult; calls: number } | { ok: false; err: KetQuaLoiTool }> {
  const want = jobDue.publishScenario;
  if (!want) return { ok: false, err: ketQuaLoi(`${BIZCITY_JOB_DUE_SCENARIO_LOCKED}: việc theo lịch này không có kịch bản đăng - không chạy kịch bản nào.`) };
  if (jobDue.scenarioRuns >= 1) return { ok: false, err: ketQuaLoi(`${BIZCITY_JOB_DUE_SCENARIO_LOCKED}: kịch bản «${want}» đã chạy một lần trong việc theo lịch này - không chạy lại.`) };
  const raw = typeof input.scenario_ref === "string" && input.scenario_ref ? input.scenario_ref : typeof input.scenario === "string" ? input.scenario : "";
  const ref = bizcityParseScenarioRef(raw);
  if (!ref || ref.slug !== want || (ref.keyId !== null && ref.keyId !== scope.keyId)) {
    return { ok: false, err: ketQuaLoi(`${BIZCITY_JOB_DUE_SCENARIO_LOCKED}: việc theo lịch này chỉ được chạy kịch bản «${want}» (scenario: "${want}").`) };
  }
  jobDue.scenarioRuns += 1;
  const { confirm_token: _token, scenario_ref: _ref, job: _job, ...rest } = input;
  const args: Record<string, unknown> = { ...rest, scenario: want, job: bizcityJobDueLink(jobDue) }; // [2026-10-10 12:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-W13 — job do cell dựng, không lấy của model
  const first = await deps.call(scope, AUTOMATION_RUN_SCENARIO_TOOL, args, seq);
  const oc = interpretMcpResult(first);
  const token = oc.kind === "ok" && oc.data.status === "needs_confirmation" && typeof oc.data.confirm_token === "string" ? oc.data.confirm_token : "";
  if (!token) return { ok: true, r: first, calls: 1 };
  const second = await deps.call(scope, AUTOMATION_RUN_SCENARIO_TOOL, { ...args, confirm_token: token }, seq + 1);
  return { ok: true, r: second, calls: 2 };
}
