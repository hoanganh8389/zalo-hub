import type { StepTrace } from "../agent/agent-step-trace.js";
import { env } from "../config/env.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";

/**
 * PHASE-0.81 S81-X1a (0.80/23 R1, P0) - dashboard vận hành của cell là công cụ NỘI BỘ của BizCity ops, một mật khẩu cho
 * cả cell. Trước đây nó hiện nguyên văn hội thoại, memory, tên khách, trace của MỌI tenant (vi phạm R-GURU-PRIVATE nếu lộ).
 * `DASHBOARD_TENANT_REDACT` (mặc định BẬT) ẩn NỘI DUNG của số thuộc tenant (key_id > 0) - chỉ còn số liệu (đếm, token,
 * thời điểm, mã lý do). Tenant xem nội dung của mình qua Bot Studio (brain relay, đúng key). Số cell-local (tenant 0)
 * không đổi. Tắt (`DASHBOARD_TENANT_REDACT=false`) chỉ khi chẩn đoán có người chịu trách nhiệm - đường lùi đã ghi ở runbook.
 */

export const AN_NOI_DUNG = "[ẩn - dữ liệu riêng của tenant, xem qua Bot Studio]";
export const AN_TEN = "(khách của tenant)";

export function tenantRedactOn(): boolean {
  return env.DASHBOARD_TENANT_REDACT;
}

/** Account này có bị ẩn nội dung trên dashboard không */
export function anCuaAccount(accountId: string | null | undefined): boolean {
  return tenantRedactOn() && !!accountId && tenantIdOf(accountId) > 0;
}

export function redactThread<T extends { accountId: string; displayName: string; lastSenderName: string | null }>(t: T & { summary?: string }): T & { summary?: string; redacted?: true } {
  if (!anCuaAccount(t.accountId)) return t;
  return { ...t, displayName: AN_TEN, lastSenderName: t.lastSenderName ? AN_TEN : t.lastSenderName, ...(t.summary !== undefined ? { summary: t.summary ? AN_NOI_DUNG : "" } : {}), redacted: true };
}

export function redactMessage<T extends { content: string; senderName?: string; senderId?: string; images?: string[] }>(accountId: string, m: T): T & { redacted?: true } {
  if (!anCuaAccount(accountId)) return m;
  return { ...m, content: AN_NOI_DUNG, ...(m.senderName ? { senderName: AN_TEN } : {}), ...(m.senderId ? { senderId: "" } : {}), ...(m.images ? { images: [] } : {}), redacted: true };
}

export function redactMemory<T extends { accountId: string; content: string; subjectId: string; learnedInThreadId?: string }>(f: T): T & { redacted?: true } {
  if (!anCuaAccount(f.accountId)) return f;
  return { ...f, content: AN_NOI_DUNG, subjectId: "", ...(f.learnedInThreadId !== undefined ? { learnedInThreadId: "" } : {}), redacted: true };
}

export function redactContact<T extends { accountId: string; displayName: string; userId: string }>(c: T): T & { redacted?: true } {
  if (!anCuaAccount(c.accountId)) return c;
  // PHASE-0.90 (R-CID-11): the identity columns carry the same raw UID / person id - hide them with userId
  const id = "platformUid" in c ? { platformUid: "", personId: null } : {};
  return { ...c, displayName: AN_TEN, userId: "", ...id, redacted: true };
}

/** Dòng danh sách lượt (có `displayName` của thread) */
export function redactTurnRow<T extends { accountId: string; displayName?: string }>(t: T): T & { redacted?: true } {
  if (!anCuaAccount(t.accountId)) return t;
  return { ...t, ...(t.displayName !== undefined ? { displayName: AN_TEN } : {}), redacted: true };
}

/** Step trace: giữ số token, lý do dừng, tên tool; ẩn văn bản, suy nghĩ, tham số và kết quả tool */
export function redactSteps(accountId: string | undefined, steps: StepTrace[]): (StepTrace & { redacted?: true })[] {
  if (!anCuaAccount(accountId)) return steps;
  // Step tổng hợp (stepNumber 0, do cell tự viết khi lượt hỏng/bị chặn) không chứa nội dung khách - giữ để còn chẩn đoán
  return steps.map((s) => s.stepNumber === 0 ? s : ({
    ...s,
    text: s.text ? AN_NOI_DUNG : "",
    reasoning: s.reasoning ? AN_NOI_DUNG : "",
    toolCalls: (s.toolCalls ?? []).map((tc) => ({ ...tc, input: tc.input ? AN_NOI_DUNG : "" })),
    toolResults: (s.toolResults ?? []).map((tr) => ({ ...tr, output: tr.output ? AN_NOI_DUNG : "" })),
    toolErrors: (s.toolErrors ?? []).map((te) => ({ ...te, error: te.error ? AN_NOI_DUNG : "" })),
    redacted: true,
  }));
}

export function redactJob<T extends { accountId: string; name: string; payload: string }>(j: T): T & { redacted?: true } {
  if (!anCuaAccount(j.accountId)) return j;
  return { ...j, name: AN_NOI_DUNG, payload: AN_NOI_DUNG, redacted: true };
}

/**
 * PHASE-0.91 Q91-21 (doc 81 §2) - label of a session row: role + the last 4 characters of the thread id. Tells rows apart
 * and lets ops match a client's report, without the customer's name or full id.
 */
export function sessionLabel(role: string, threadId: string, isGroup: boolean): string {
  const tail = threadId.replace(/[^0-9A-Za-z]/g, "").slice(-4);
  const who = role === "owner" ? "Chủ" : role === "staff" ? "Người phụ trách" : isGroup ? "Nhóm khách" : "Khách";
  return tail ? `${who} · …${tail}` : who;
}
