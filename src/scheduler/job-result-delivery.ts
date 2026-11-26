/**
 * Bizcity Central Brain - giao kết quả việc nền của site vào chat 1-1 của đúng người đã giao (job_result, AX-2.4 / AX-2.5).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-11-14 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B3 (R-VAULT-FIRST) — user-facing "Bộ não thứ hai" ⇒ "Kho tri thức" in this file (files go Vault-first, S149-C3)
import { ThreadType, type API } from "zca-js";
import { bizcitySendImageOrLink, MEDIA_OUT_MAX_SEND } from "../agent/tools/site-media.js"; // PHASE-0.98 S98-M4
import { guiFileKemCaption } from "../agent/tools/send-attachment-with-caption.js";
import type { ChannelJobInbound } from "../agent/channel-turn.js";
import { listAccountsOfTenant, type AccountConfig } from "../config/account-store.js";
import { botTimeZone } from "../config/runtime-tuning-settings.js";
import { appendMessage } from "../conversation/history-store.js";
import { getThreadType, listThreadsForAccount, type ThreadRow } from "../conversation/thread-store.js";
import { bizcityGuestHash, bizcityValidGuestHash } from "../brain-core/mcp/guest-hash.js";
import { isWebHomeAccountId } from "../conversation/web-home-store.js";
import { createLogger } from "../shared/logger.js";
import { getRunningAccountApi } from "../zalo/account-manager.js";
import { dinhDangNeuBat } from "../zalo/prepare-outgoing-text.js";
import { sendScheduledReplyInParts, type ReplyResult, type ReplyTarget } from "../zalo/send-reply-in-parts.js";
import {
  checkAccountAndThreadReady,
  recordProactiveSend,
  refundProactiveSlot,
  reserveCapNotice,
  reserveProactiveSlot,
  revertCapNotice,
  type GuardResult,
  type PreflightResult,
} from "./proactive-send-guard.js";
import { bizcityComposeJobResult } from "./job-result-compose.js";
import { deliverProactively } from "./proactive-send-queue.js";
// [2026-10-09 04:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G5 — outcome muộn `ordered` của vết tư vấn (doc 70 §4.1)
import { contactOut, personIdOfRole } from "../agent/contact-ref.js";
import { bizcityMarkConsultOrdered } from "../conversation/consult-trace-store.js";
import { recordJobStepRows } from "./job-step-ledger.js";
import { bizcityAutoSummarize } from "./auto-summary.js"; // [2026-10-24 09:56 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — tự tóm tắt sau biên nhận 1-1
import type { SiteToolScope } from "../brain-core/mcp/site-tools.js";
import { bizcityQueueEntryMeta, entryMetaItemsOf, extractEntryMetaNow } from "../brain-api/entry-meta-receipt.js"; // [2026-10-24 06:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-V3 — đọc lúc lưu (nền)
import { registerBatchDrain } from "../brain-api/entry-meta-sweep.js"; // [2026-10-27 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B7 — xả lô
import type { AutoSummaryDoc } from "./auto-summary.js";
// [2026-10-25 10:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B15 — the book offer after a file is read (book-intent@1): at the end of the 📝 summary, or its own card for an image
import { bizcityIntentsOf, bizcityOfferAfterRead, bizcityOfferSuffix, bizcityRememberOffer, type OfferCtx, type OfferDeps } from "./book-offer-after-read.js";
import type { EntryMetaResult } from "../brain-api/entry-meta-extract.js";
import type { BookIntent } from "../brain-api/book-intent.js";

/**
 * [2026-10-24 06:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-V3 (agreed with web-76) — ONE model call per text document: the auto-summary waits for the read-at-save result of
 * each document (≤ AUTO_SUMMARY_META_WAIT_MS) and sends its about + points; done, or a failed site write that still read the text ⇒ used; anything else ⇒ the cell's own call.
 */
export const AUTO_SUMMARY_META_WAIT_MS = 60_000;
export async function withEntryMeta(
  docs: readonly AutoSummaryDoc[],
  read: (doc: AutoSummaryDoc) => Promise<{ status: string; about?: string; points?: string[]; code?: string }>,
  waitMs = AUTO_SUMMARY_META_WAIT_MS,
): Promise<AutoSummaryDoc[]> {
  return Promise.all(
    docs.map(async (d) => {
      if (d.summary?.trim()) return d; // a duplicate the cell summarised before: resent from the row
      const timer = new Promise<null>((res) => setTimeout(() => res(null), waitMs).unref?.());
      const m = await Promise.race([read(d).catch(() => null), timer]);
      const usable = !!m && (m.status === "done" || m.code === "meta_set_failed") && !!(m.about?.trim() || m.points?.length);
      return usable ? { ...d, fromMeta: { about: m!.about ?? "", points: m!.points ?? [] } } : d;
    }),
  );
}

// [2026-10-05 05:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-NAMING — hàm/class mới của phase dùng prefix BizCity (hàm bizcityXxx, class BizCityXxx) theo rule đặt tên của BizCity
const log = createLogger("job-result");

/**
 * [2026-10-05 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-2.4 — giao một thư `job_result` (channel-inbound@1.1,
 * hợp đồng automation-scenario@1 §5) vào chat Zalo 1-1 của người đã giao việc.
 *
 * Route `POST /wp/channel/inbound` đã kiểm khoá cấm, hình dạng, tenant, kênh `scheduler` và giành khoá idem; hàm này chạy
 * ĐÚNG MỘT LẦN cho mỗi thư mới và trả về thứ route ghi vào ack. Thứ tự:
 *   1. `contact.platform_uid` (= user_hash người giao) ⇒ owner hoặc staff của MỘT số Zalo thuộc tenant này.
 *      Không ai khớp ⇒ ném `BizCityJobResultRefusal` 409 `principal_unknown` (không bao giờ gửi cho người khác).
 *      Khớp chỉ ở web home (chủ chưa có số Zalo) ⇒ `no_zalo_chat`: site tự làm đường lui TwinChat + dòng Lịch (D91-18).
 *   2. Account chạy + thread có thật + `bot_enabled = 1` (KHÔNG có "giờ yên lặng") ⇒ không thì `skip_reason`, không im lặng.
 *   3. Giành 1 suất trần ngày NGUYÊN TỬ. Hết suất ⇒ D91-26: đúng MỘT tin tổng/ngày (`reserveCapNotice`), sau đó im.
 *   4. Gửi qua `deliverProactively`, ghi history, đếm phần tin còn lại; gửi hỏng ⇒ hoàn suất rồi NÉM (route trả 502, nhả
 *      khoá idem, site thử lại có lùi dần) - không bao giờ báo "đã giao" khi chưa giao.
 *   5. Ghi `run_id` + `event_id` vào log (truy ngược về dòng Lịch của site).
 */

export type JobResultDelivery = {
  delivered: boolean;
  /** why nothing was sent (always set when `delivered` is false) */
  skip_reason?: string;
  /** how it was delivered: the result itself, or the once-a-day cap summary (D91-26) */
  via?: "message" | "cap_summary" | "group"; // [2026-10-23 10:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — "group": a second-brain receipt posted into the group that asked
};

/** [2026-10-05 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-2.4 — giữ cho test cũ/seam cũ: tên mã lý do trước khi có AX-2.4 */
export const JOB_RESULT_DELIVERY_PENDING = "delivery_pending_ax_2_4";

/** [2026-10-05 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-2.4 — từ chối có mã: route đổi thành lỗi bốn trường (R-ERROR-UX) */
export class BizCityJobResultRefusal extends Error {
  constructor(
    readonly status: 409,
    readonly code: string,
    message: string,
    readonly hint: string,
  ) {
    super(message);
    this.name = "BizCityJobResultRefusal";
  }
}

/**
 * Người nhận đã phân giải: số Zalo + UID của người đó trên số ấy.
 * [2026-10-06 10:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-3/BC-7 — thêm `customer` (khách đã nhắn 1-1 giao việc, theo guest hash) và `contact`
 * (`job.deliver_to` - một contact CRM nhận `data.text` nguyên văn). Hai vai này chỉ đi vào thread 1-1 ĐÃ CÓ.
 */
export type JobResultRecipient = { account: AccountConfig; uid: string; role: "owner" | "staff" | "customer" | "contact" };

/** [2026-10-06 10:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-3 — thread 1-1 (không phải nhóm; -1 = dòng backfill chưa rõ loại, chỉ sinh từ tin 1-1 cũ) */
function bizcityIsOneToOne(threadType: number | undefined): boolean {
  return threadType !== undefined && threadType !== ThreadType.Group;
}

/** [2026-10-06 10:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-3 — số Zalo thật của tenant (bỏ web home), số ưu tiên trước rồi số đang chạy */
function bizcityZaloNumbersInOrder(accounts: readonly AccountConfig[], isRunning: (accountId: string) => boolean, preferId?: string): AccountConfig[] {
  return accounts
    .filter((a) => !isWebHomeAccountId(a.id))
    .map((a, i) => ({ a, i }))
    .sort((x, y) => Number(y.a.id === preferId) - Number(x.a.id === preferId) || Number(isRunning(y.a.id)) - Number(isRunning(x.a.id)) || x.i - y.i)
    .map((x) => x.a);
}

/**
 * [2026-10-06 10:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-3 — khách (không phải chủ/nhân sự) đã giao việc từ chat 1-1: tìm thread 1-1 ĐÃ CÓ trên các số của
 * tenant mà UID cho ra đúng guest hash (`bizcityGuestHash`, cùng công thức cell gửi kèm lượt khách). Không có ⇒ null.
 */
export async function bizcityFindGuestThread(
  tenantId: number,
  guestHash: string,
  accounts: readonly AccountConfig[],
  isRunning: (accountId: string) => boolean,
  listThreads: (accountId: string) => Promise<ThreadRow[]> = listThreadsForAccount,
): Promise<JobResultRecipient | null> {
  const h = bizcityValidGuestHash(guestHash);
  if (!h || tenantId <= 0) return null;
  for (const acc of bizcityZaloNumbersInOrder(accounts, isRunning)) {
    const rows = await listThreads(acc.id);
    const hit = rows.find((t) => bizcityIsOneToOne(t.threadType) && t.threadId !== "" && bizcityGuestHash(tenantId, t.threadId) === h);
    if (hit) return { account: acc, uid: hit.threadId, role: "customer" };
  }
  return null;
}

/**
 * [2026-10-06 10:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-7 — `job.deliver_to`: thread 1-1 ĐÃ CÓ với UID đó trên các số của tenant (`channel_ref` trước).
 * Không bao giờ mở chat mới (no cold outreach): không thấy thread ⇒ null ⇒ ack `no_thread`.
 */
export async function bizcityFindContactThread(
  uid: string,
  accounts: readonly AccountConfig[],
  isRunning: (accountId: string) => boolean,
  preferAccountId?: string,
  threadTypeOf: (accountId: string, threadId: string) => Promise<number | undefined> = getThreadType,
): Promise<JobResultRecipient | null> {
  const u = uid.trim();
  if (!u) return null;
  for (const acc of bizcityZaloNumbersInOrder(accounts, isRunning, preferAccountId)) {
    if (bizcityIsOneToOne(await threadTypeOf(acc.id, u))) return { account: acc, uid: u, role: "contact" };
  }
  return null;
}

/**
 * [2026-10-05 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-2.4 — tìm người giao việc trong các số Zalo của tenant (THUẦN).
 * Ưu tiên số đang chạy; giữa các số cùng trạng thái, vai owner trước staff. Web home không phải số Zalo nên không bao giờ là đích.
 */
export function bizcityResolveJobResultRecipient(
  userHash: string,
  accounts: readonly AccountConfig[],
  isRunning: (accountId: string) => boolean,
): JobResultRecipient | null {
  const h = userHash.trim().toLowerCase();
  if (!h) return null;
  const found: JobResultRecipient[] = [];
  for (const acc of accounts) {
    if (isWebHomeAccountId(acc.id) || !acc.ownerAgent?.enabled) continue;
    const owner = acc.ownerAgent.principal;
    const ownerUid = (acc.ownerUserId ?? "").trim();
    if (owner && owner.userHash.toLowerCase() === h && ownerUid) found.push({ account: acc, uid: ownerUid, role: "owner" });
    for (const s of acc.ownerAgent.staff ?? []) {
      if (s.userHash.toLowerCase() === h && s.uid.trim()) found.push({ account: acc, uid: s.uid.trim(), role: "staff" });
    }
  }
  found.sort((a, b) => Number(isRunning(b.account.id)) - Number(isRunning(a.account.id)) || (a.role === b.role ? 0 : a.role === "owner" ? -1 : 1));
  return found[0] ?? null;
}

/** true khi user_hash là chủ của web home (chủ dùng TwinWeb/TwinChat nhưng chưa có số Zalo) */
// [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — export: job_due (job-due-turn.ts) dùng lại
export function bizcityIsWebHomeOwner(userHash: string, home: AccountConfig): boolean {
  const p = home.ownerAgent?.enabled ? home.ownerAgent.principal : null;
  return Boolean(p && p.userHash.toLowerCase() === userHash.trim().toLowerCase());
}

const MAX_TEXT = 3_000;

/** [2026-10-09 05:40 PM Johnny Chu - Chu Hoàng Anh] R-AF-13 T5 — log từng bước (nhãn · xong/lỗi/bỏ qua · thời gian · lý do lỗi); "" khi site không gửi */
export function bizcityJobStepLog(job: ChannelJobInbound["job"]): string {
  const STEP_WORD = { done: "xong", failed: "lỗi", skipped: "bỏ qua", denied: "thiếu quyền" } as const;
  const lines = (job.progress?.steps ?? []).map((st) => {
    // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.97 S97-L13 — block_cap_denied: the step stopped for a missing permission, not a crash
    const word = st.code === "block_cap_denied" ? STEP_WORD.denied : STEP_WORD[st.status];
    const secs = typeof st.ms === "number" && st.ms > 0 ? ` (${Math.max(1, Math.round(st.ms / 1000))} giây)` : "";
    const note = st.note ? `: ${st.note}` : "";
    return `${st.step}. ${st.label || st.block} — ${word}${secs}${note}`;
  });
  return lines.length > 0 ? `\nLog các bước:\n${lines.join("\n")}` : "";
}

/**
 * [2026-10-05 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-2.4 — câu người giao nhận (THUẦN, D91-21 + D91-36).
 * Xong ⇒ câu của kịch bản (hoặc câu mẫu) + "xong k/n bước" + tối đa 3 link. Lỗi ⇒ "dừng ở bước k/n" + lý do + số bước đã xong.
 * `compose:true` ⇒ `bizcityComposeJobResult` (job-result-compose.ts) soạn trước; câu này là đường nguyên văn khi không soạn được.
 */
export function bizcityJobResultText(job: ChannelJobInbound["job"]): string {
  const label = job.scenario ? `«${job.scenario}»${job.workflow_id ? ` (#${job.workflow_id})` : ""}` : `việc #${job.event_id}`;
  const p = job.progress;
  const said = job.data.text.trim();
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.98 S98-M4 (media-out@1) — artifact `image` (https) đi thành ẢNH sau tin này, không lặp thành link
  const links = job.data.artifacts.filter((a) => !bizcityIsImageArtifact(a)).slice(0, 3).map((a) => `- ${a.title ? `${a.title}: ` : ""}${a.url}`);
  let head: string;
  if (job.status === "failed") {
    const at = p?.failed_step ? `dừng ở bước ${p.failed_step}/${p.total}${p.failed_block ? ` (${p.failed_block})` : ""}` : "chưa chạy xong";
    const done = p ? ` · đã xong ${p.failed_step ? Math.max(0, p.failed_step - 1) : p.ok} bước` : "";
    head = `⚠️ Kế hoạch ${label} ${at}: ${said || "lỗi không rõ"}${done}.`;
  } else {
    const steps = p && p.total > 0 ? ` (xong ${p.ok}/${p.total} bước)` : "";
    head = said ? `${said}${steps ? `\n✅ Kế hoạch ${label}${steps}.` : ""}` : `✅ Đã xong kế hoạch ${label}${steps}.`;
  }
  const log = bizcityJobStepLog(job);
  const text = (links.length > 0 ? `${head}\n${links.join("\n")}` : head) + log;
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text;
}

/** [2026-10-05 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-2.5 — tin tổng khi chạm trần (D91-26), gửi một lần/ngày */
export function bizcityCapSummaryText(job: ChannelJobInbound["job"]): string {
  const label = job.scenario ? `«${job.scenario}»` : `#${job.event_id}`;
  return `Hôm nay mình đã nhắn đủ số tin chủ động cho bạn. Việc ${label} vừa ${job.status === "failed" ? "gặp lỗi" : "xong"} và các việc xong tiếp theo trong ngày sẽ nằm trên Lịch của trang quản trị - mình không nhắn thêm hôm nay.`;
}

/** [2026-10-09 04:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G5 — job_result đặt hàng thành công (kịch bản woo_order_close hoặc tool order.create) */
export const CONSULT_ORDER_EVENTS: ReadonlySet<string> = new Set(["woo_order_close", "order.create"]);

export function bizcityIsOrderSuccess(job: Pick<ChannelJobInbound["job"], "status" | "event_type" | "scenario">): boolean {
  return job.status === "done" && (CONSULT_ORDER_EVENTS.has(job.event_type) || CONSULT_ORDER_EVENTS.has(job.scenario ?? ""));
}

/** Băm của người nhận trên số đó (cùng công thức ContactOut của lượt): platform_ref luôn có; person_ref khi là chủ/nhân sự có person_id */
export function bizcityOrderPersonRefs(tenantId: number, who: JobResultRecipient, userHash: string): string[] {
  const role = who.role === "owner" || who.role === "staff" ? who.role : "customer";
  const personId = personIdOfRole(who.account.ownerAgent, role, userHash);
  const c = contactOut(tenantId, "zalo", who.account.id, who.uid, personId);
  return [c.platform_ref, c.person_ref ?? ""].filter(Boolean);
}

/** Phụ thuộc tiêm được (test): mặc định là module thật */
export type JobResultDeliveryDeps = {
  /** [2026-10-24 09:56 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — tests: the automatic summary after a 1-1 receipt (default bizcityAutoSummarize, detached unless awaitAutoSummary) */
  autoSummarize?: typeof bizcityAutoSummarize;
  awaitAutoSummary?: boolean;
  /** [2026-10-24 06:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-V3 — tests: the read-at-save queue and the awaited read of one row */
  queueEntryMeta?: typeof bizcityQueueEntryMeta;
  entryMetaNow?: typeof extractEntryMetaNow;
  /** [2026-10-25 10:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B15 — tests: the book-offer deps (intent / model / find / remember / site mark); `null` = no offer at all */
  offer?: OfferDeps | null;
  /** [2026-10-16 07:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L2 (test thay được) */
  recordSteps?: typeof recordJobStepRows;
  now?: Date;
  /** [2026-10-09 04:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G5 — ghi `ordered` (mặc định store consult_traces) */
  markOrdered?: (tenantId: number, personRefs: string[], now: Date) => Promise<unknown>;
  timeZone?: string;
  listAccountsOfTenant?: (tenantId: number) => Promise<AccountConfig[]>;
  getApi?: (accountId: string) => API | undefined;
  checkReady?: (accountId: string, threadId: string) => Promise<PreflightResult>;
  reserveSlot?: (accountId: string, threadId: string, tz: string, now: Date) => Promise<GuardResult>;
  refundSlot?: (accountId: string, threadId: string, tz: string, now: Date) => Promise<void>;
  recordSend?: (accountId: string, threadId: string, tz: string, count: number, now: Date) => Promise<void>;
  reserveNotice?: (accountId: string, threadId: string, tz: string, now: Date) => Promise<boolean>;
  revertNotice?: (accountId: string, threadId: string, tz: string, now: Date) => Promise<void>;
  send?: (target: ReplyTarget, text: string) => Promise<ReplyResult>;
  /** B-1.3b: soạn lại khi `compose:true`; null = giao nguyên văn */
  compose?: (job: ChannelJobInbound["job"], account: AccountConfig, uid: string, api: API) => Promise<string | null>;
  /** [2026-10-06 10:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-3 — thread của một số (tìm khách theo guest hash) */
  listThreads?: (accountId: string) => Promise<ThreadRow[]>;
  /** [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.98 S98-M4 — gửi một ảnh (artifact image) sau tin chữ; mặc định tải + guiFileKemCaption, hỏng ⇒ link */
  sendMedia?: (target: ReplyTarget, url: string, caption: string) => Promise<"image" | "text">;
  /** [2026-10-06 10:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-7 — loại thread (undefined = chưa từng có) */
  threadTypeOf?: (accountId: string, threadId: string) => Promise<number | undefined>;
  /** [2026-10-18 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A2-3 (I-5) — tests: the Sheet mirror of the register rows */
  mirrorRegisterRows?: (c: { tenantId: number; accountId: string; userHash: string; rows: unknown; traceId?: string }) => Promise<unknown>;
  /** [2026-10-22 01:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.129 W2 — tests: sends the fixed "Bản đồ não" link sentence (default: straight into the same 1-1 thread) */
  sendPanelLink?: (target: ReplyTarget, text: string) => Promise<void>;
  /** PHASE-0.129 W2 — tests: the history note (never the URL) */
  appendHistory?: (accountId: string, uid: string, content: string) => Promise<void>;
  /** [2026-10-23 10:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — tests: may this number post into group `gid`. [2026-10-25 09:58 AM Johnny Chu - Chu Hoàng Anh] chủ: default is now YES for any group (the save was asked in that group); only a test, or a future mute switch, answers false */
  groupFollowed?: (account: AccountConfig, gid: string) => boolean;
  /** [2026-10-27 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B7 — tests: register the drain of a batch receipt (default registerBatchDrain); null = never */
  registerDrain?: ((input: Parameters<typeof registerBatchDrain>[0]) => boolean) | null;
};

/** [2026-10-27 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B7 — THUẦN: a second-brain receipt of one capture batch (carries batch_ref) to the owner / staff ⇒ exempt from the daily proactive cap */
export function bizcityIsBatchReceipt(job: Pick<ChannelJobInbound["job"], "event_type" | "batch_ref">, role: JobResultRecipient["role"]): boolean {
  return job.event_type === "second_brain.stored" && typeof job.batch_ref === "string" && /^CB-[0-9a-f]{6}$/.test(job.batch_ref) && (role === "owner" || role === "staff");
}

/**
 * [2026-10-22 07:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.129 reflect #3 — a site panel ticket (BizCity_Panel_Gate::ticket_url): https, `bzpanel=pl1_<40–60>`,
 * nothing else in the query, no credentials / fragment. THUẦN.
 */
export function bizcityIsPanelTicketUrl(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.hash) return false;
  const keys = Array.from(u.searchParams.keys());
  return keys.length === 1 && keys[0] === "bzpanel" && /^pl1_[A-Za-z0-9_-]{40,60}$/.test(u.searchParams.get("bzpanel") ?? "");
}

/**
 * [2026-10-22 01:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.129 W2 (brain-map@1 receipt_link) — after the receipt is OUT, the one-time "Bản đồ não"
 * link goes as the cell's own fixed sentence (panelLinkText, same words as open_panel); the history keeps only a note without the URL (R-PL-8).
 * Only to the owner / staff it was issued for; a failure never turns "delivered" into "not delivered". Returns true when the link went.
 */
/**
 * [2026-10-24 01:57 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — owner 24/10 01:5x: a file saved from a GROUP also reaches the owner in private: which group, which files (TL- codes), then the one-time
 * Second Brain link. One fixed message (no model words); the URL is the owner's own ticket and never goes to the group. Pure.
 */
export function groupSavedPrivateText(groupName: string, receipt: string, url: string, until: string): string {
  const name = groupName.replace(/\s+/g, " ").trim().slice(0, 80);
  return [
    name ? `📁 Nhóm "${name}" vừa có tài liệu được lưu vào Kho tri thức của Boss:` : "📁 Một nhóm Zalo vừa có tài liệu được lưu vào Kho tri thức của Boss:",
    receipt.trim(),
    "",
    `Boss bấm link này để mở xem Second Brain nhé${until ? ` (hết hạn ${until}, chỉ dùng một lần)` : " (chỉ dùng một lần)"}:`,
    url,
    "Lỡ gửi link cho người khác thì nhắn em \"đổi khoá\".",
  ].join("\n");
}

// [2026-10-25 01:47 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.137 S137-A12 (D137-2) — one receipt link per person per 15 minutes: five files in a row used to send five one-time links (owner screenshot); the
// first link opens the panel, whose "Bản đồ não" already follows the newest file. In memory (a restart only means one extra link). The group variant is never limited (it names the group).
const PANEL_LINK_EVERY_MS = 15 * 60_000;
const lastPanelLinkAt = new Map<string, number>();
/** THUẦN: may a receipt link go to `key` now? Records the send time when it may. */
export function bizcityPanelLinkMayGo(key: string, now: number, store: Map<string, number> = lastPanelLinkAt): boolean {
  const last = store.get(key);
  if (last !== undefined && now - last < PANEL_LINK_EVERY_MS) return false;
  store.set(key, now);
  if (store.size > 500) {
    for (const [k, t] of store) if (now - t >= PANEL_LINK_EVERY_MS) store.delete(k);
  }
  return true;
}

export async function bizcitySendReceiptPanelLink(
  job: ChannelJobInbound["job"],
  who: JobResultRecipient,
  target: ReplyTarget,
  deps: Pick<JobResultDeliveryDeps, "sendPanelLink" | "appendHistory"> = {},
  group?: { name: string; receipt: string },
): Promise<boolean> {
  const pl = job.panel_link;
  // [2026-10-22 07:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.129 reflect #3 — the trusted "Bảng nhanh" sentence carries ONLY a second-brain receipt's own panel ticket
  if (!pl || job.event_type !== "second_brain.stored" || !bizcityIsPanelTicketUrl(pl.url) || (who.role !== "owner" && who.role !== "staff")) return false;
  if (!group && !bizcityPanelLinkMayGo(`${who.account.id}:${who.uid}`, Date.now())) return false; // sent already within 15 min — the ticket in that message still opens the map
  const { panelLinkText, panelLinkHistoryNote, hhmm } = await import("../agent/tools/owner-tools/open-panel-tool.js");
  const label = pl.label || "Bản đồ não";
  try {
    // [2026-10-22 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.129 reflect — same per-thread chain as the receipt (deliverProactively), so no other message lands between them
    await (deps.sendPanelLink ?? ((t: ReplyTarget, text: string) => deliverProactively(t.threadKey, async () => void (await t.api.sendMessage(text, t.threadId, t.threadType)))))(target, group ? groupSavedPrivateText(group.name, group.receipt, pl.url, hhmm(pl.expires_at)) : panelLinkText(label, pl.url, pl.expires_at, pl.panel));
  } catch (err) {
    log.warn({ event_id: job.event_id, panel: pl.panel, err: err instanceof Error ? err.message : String(err) }, "Gửi link Bản đồ não sau biên nhận lỗi - bỏ qua (biên nhận đã giao)");
    return false;
  }
  await (deps.appendHistory ?? (async (a: string, u: string, c: string) => void (await appendMessage(a, u, { role: "assistant", content: c }))))(who.account.id, who.uid, panelLinkHistoryNote(label, pl.expires_at)).catch(() => {});
  return true;
}

/** [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.98 S98-M4 — một ảnh vào đúng thread kết quả (cùng hàng đợi gửi của thread) */
export async function bizcitySendJobImage(target: ReplyTarget, url: string, caption: string): Promise<"image" | "text"> {
  return bizcitySendImageOrLink(url, caption, {
    sendImage: (p, c) => guiFileKemCaption(target.api, target.threadKey, target.threadId, target.threadType, p, c),
    sendText: async (text) => void (await target.api.sendMessage(text, target.threadId, target.threadType)),
  }, { tool: "job_result" });
}

// [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — export: job_due (job-due-turn.ts) dùng lại
export async function bizcitySendJobResultMessage(target: ReplyTarget, text: string): Promise<ReplyResult> {
  return deliverProactively(target.threadKey, async () => {
    const { text: chuGui, styles } = dinhDangNeuBat(text);
    return sendScheduledReplyInParts(target, chuGui, styles);
  });
}

/** Lý do chặn ⇒ mã ngắn ghi vào ack (site hiện trên Lịch) */
// [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — export: job_due (job-due-turn.ts) dùng lại
export function bizcitySkipCodeOf(reason: string): string {
  if (/không chạy|chưa đăng nhập|bị dừng/i.test(reason)) return "account_stopped";
  if (/Bot đang tắt/i.test(reason)) return "bot_disabled";
  if (/chưa từng ghi nhận/i.test(reason)) return "no_thread";
  return "not_ready";
}

/** [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.98 S98-M4 — THUẦN: artifact là ảnh gửi được (kind image + https) */
export function bizcityIsImageArtifact(a: { kind: string; url: string }): boolean {
  return a.kind === "image" && a.url.toLowerCase().startsWith("https://");
}

/** [2026-10-09 04:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-C7 — THUẦN: `done` + chữ rỗng (sau trim) + không artifact ⇒ không có tin nào để gửi */
export function bizcityJobResultEmptyOk(job: Pick<ChannelJobInbound["job"], "status" | "data">): boolean {
  return job.status === "done" && job.data.text.trim() === "" && job.data.artifacts.length === 0;
}

/** [2026-10-05 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-2.4 — giao một thư job_result (xem chú thích đầu file) */
export async function bizcityDeliverJobResult(letter: ChannelJobInbound, home: AccountConfig, deps: JobResultDeliveryDeps = {}): Promise<JobResultDelivery> {
  const now = deps.now ?? new Date(); // MỘT mốc cho cả lượt: giành suất và hoàn suất phải cùng ngày (xem proactive-send-guard.ts)
  const tz = deps.timeZone ?? botTimeZone();
  const job = letter.job;
  const userHash = letter.contact.platform_uid;
  const getApi = deps.getApi ?? getRunningAccountApi;
  const trace = { run_id: job.run_id ?? null, event_id: job.event_id, event_type: job.event_type, status: job.status };
  // [2026-10-09 04:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-C7 — xong mà không có gì để nói (chữ rỗng, không link; vd crm_signal → return_to_cell "") ⇒ không nhắn, không tốn suất
  if (bizcityJobResultEmptyOk(job)) {
    log.info({ ...trace, skip: "empty_ok" }, "Kết quả việc rỗng (xong, không chữ, không link) - không nhắn");
    return { delivered: false, skip_reason: "empty_ok" };
  }

  const accounts = await (deps.listAccountsOfTenant ?? listAccountsOfTenant)(home.tenantId);
  const isRunning = (id: string) => Boolean(getApi(id));
  let who: JobResultRecipient | null;
  if (job.deliver_to) {
    // [2026-10-06 10:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-7 — EV-3: gửi `data.text` nguyên văn cho contact CRM, chỉ vào thread 1-1 đã có
    if (!job.data.text.trim()) return { delivered: false, skip_reason: "empty_text" };
    who = await bizcityFindContactThread(job.deliver_to.platform_uid, accounts, isRunning, job.deliver_to.channel_ref, deps.threadTypeOf);
    if (!who) {
      log.info({ ...trace, skip: "no_thread" }, "deliver_to: contact chưa có chat 1-1 với số nào - không nhắn lạnh");
      return { delivered: false, skip_reason: "no_thread" };
    }
  } else {
    who = bizcityResolveJobResultRecipient(userHash, accounts, isRunning);
  }
  if (!who) {
    if (bizcityIsWebHomeOwner(userHash, home)) {
      log.info({ ...trace, skip: "no_zalo_chat" }, "Người giao chưa có chat Zalo - site giữ đường lui TwinChat + Lịch");
      return { delivered: false, skip_reason: "no_zalo_chat" };
    }
    // [2026-10-06 10:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-3 — khách giao việc từ chat 1-1 (origin zalo_1_1): trả về đúng thread đó; hash lạ, không thread ⇒ 409 như cũ
    if (job.origin_surface === "zalo_1_1") who = await bizcityFindGuestThread(home.tenantId, userHash, accounts, isRunning, deps.listThreads);
    if (!who) throw new BizCityJobResultRefusal(409, "principal_unknown", "Người giao việc không còn là chủ/nhân sự của số nào", "Kết quả không được gửi cho ai khác; kiểm tra Bot Studio (chủ / nhân sự của số).");
  }
  // [2026-10-18 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A2-3 (I-5) — sổ tài liệu: gương Google Sheet của NGƯỜI GỬI (nếu họ có sổ docs_v1). Chạy nền, không chặn và không đổi việc giao tin.
  if (job.register_rows?.length && (who.role === "owner" || who.role === "staff")) {
    const mirrorRows = deps.mirrorRegisterRows ?? (async (c: Parameters<typeof import("../sheets/docs-mirror.js").bizcityMirrorRegisterRows>[0]) => (await import("../sheets/docs-mirror.js")).bizcityMirrorRegisterRows(c));
    void mirrorRows({ tenantId: home.tenantId, accountId: who.account.id, userHash, rows: job.register_rows, traceId: `sb:${job.event_id}` }).catch((err: unknown) => log.warn({ ...trace, err: err instanceof Error ? err.message : String(err) }, "Gương sổ tài liệu lỗi - bỏ qua"));
  }
  // [2026-10-09 04:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G5 — đặt hàng thành công ⇒ phiên tư vấn 24 h của người này `ordered` (trước mọi cổng gửi: trần/chưa sẵn sàng vẫn là đã đặt)
  if (bizcityIsOrderSuccess(job)) {
    await (deps.markOrdered ?? bizcityMarkConsultOrdered)(home.tenantId, bizcityOrderPersonRefs(home.tenantId, who, userHash), now).catch((err) => log.warn({ ...trace, err }, "Ghi ordered cho vết tư vấn lỗi - bỏ qua"));
  }
  const accountId = who.account.id;
  const ready = await (deps.checkReady ?? checkAccountAndThreadReady)(accountId, who.uid);
  if (!ready.ok) {
    const skip = bizcitySkipCodeOf(ready.reason);
    log.info({ ...trace, accountId, skip }, "Không giao được kết quả việc: chưa sẵn sàng");
    return { delivered: false, skip_reason: skip };
  }
  const api = getApi(accountId);
  if (!api) return { delivered: false, skip_reason: "account_stopped" };
  const target: ReplyTarget = { api, threadKey: `${accountId}:${who.uid}`, threadId: who.uid, threadType: ThreadType.User };
  const send = deps.send ?? bizcitySendJobResultMessage;

  // [2026-10-23 10:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — chủ 22:3x: the receipt of a group file someone ASKED to save is answered IN that group, not in a private
  // chat. Text only into the group (file names + TL- codes the group itself sent); the one-time "Bản đồ não" link is the owner's ticket and still goes to the owner's 1-1 only.
  // Only a group this number FOLLOWS (secretary on); any failure falls back to the 1-1 receipt below, so the receipt is never lost.
  if (job.deliver_group && job.event_type.startsWith("second_brain.") && (who.role === "owner" || who.role === "staff")) {
    const gid = String(job.deliver_group.gid ?? "");
    // [2026-10-25 09:58 AM Johnny Chu - Chu Hoàng Anh] chủ ("nhắn luôn trong group, để hai bên đều nhìn thấy"): a receipt of a save asked IN a group is posted in that group whether or not the secretary follows it; the owner's 1-1 still gets the full
    // notice (which group · the files · the one-time link). Any failure still falls back to the 1-1 receipt below.
    const followed = /^[0-9]{3,30}$/.test(gid) && (deps.groupFollowed ?? (() => true))(who.account, gid);
    if (followed) {
      const groupTarget: ReplyTarget = { api, threadKey: `${accountId}:${gid}`, threadId: gid, threadType: ThreadType.Group };
      const gr = await send(groupTarget, bizcityJobResultText(job)).catch((err: unknown) => ({ deliveredText: "", sentParts: 0, error: err }) as ReplyResult);
      if (gr.deliveredText) {
        await appendMessage(accountId, gid, { role: "assistant", content: gr.deliveredText }).catch(() => {});
        const mapLink = await bizcitySendReceiptPanelLink(job, who, target, deps, { name: String(job.deliver_group.name ?? ""), receipt: bizcityJobResultText(job) });
        log.info({ ...trace, accountId, role: who.role, via: "group", mapLink }, "Đã giao biên nhận Kho tri thức vào nhóm (link Bản đồ não vào chat riêng của chủ)");
        return { delivered: true, via: "group" };
      }
      log.warn({ ...trace, accountId, err: gr.error instanceof Error ? gr.error.message : String(gr.error ?? "") }, "Gửi biên nhận vào nhóm lỗi - gửi vào chat riêng");
    } else {
      log.info({ ...trace, accountId, skip: "group_not_followed" }, "Nhóm không theo dõi - biên nhận vào chat riêng");
    }
  }

  // [2026-10-27 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B7 (D145-03, doc 90 §3) — the receipt of ONE capture batch answers the owner's own action: it does NOT use the daily
  // proactive cap (before: past the cap the rest of a 10-file send only showed in the day's summary, "chỉ nhận 1"). Owner / staff only; every other letter keeps the cap.
  const batchReceipt = bizcityIsBatchReceipt(job, who.role);
  const slot: GuardResult = batchReceipt ? { ok: true } : await (deps.reserveSlot ?? reserveProactiveSlot)(accountId, who.uid, tz, now);
  if (!slot.ok) {
    // D91-26: chạm trần ⇒ một tin tổng/ngày (giành quyền NGUYÊN TỬ trước khi gửi), sau đó im tới hôm sau
    // [2026-10-06 10:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-3/BC-7 — tin tổng nói tới "Lịch của trang quản trị": chỉ hợp với chủ/nhân sự; khách/contact thì im
    const staffSide = who.role === "owner" || who.role === "staff";
    if (staffSide && slot.notifyCapHitOnce && (await (deps.reserveNotice ?? reserveCapNotice)(accountId, who.uid, tz, now))) {
      const r = await send(target, bizcityCapSummaryText(job));
      if (r.deliveredText) {
        await appendMessage(accountId, who.uid, { role: "assistant", content: r.deliveredText }).catch(() => {});
        log.info({ ...trace, accountId, via: "cap_summary" }, "Chạm trần - đã gửi tin tổng của ngày");
        return { delivered: true, via: "cap_summary" };
      }
      await (deps.revertNotice ?? revertCapNotice)(accountId, who.uid, tz, now);
    }
    log.info({ ...trace, accountId, skip: "cap_reached" }, "Chạm trần tin chủ động - kết quả chỉ nằm trên Lịch");
    return { delivered: false, skip_reason: "cap_reached" };
  }

  // [2026-10-05 05:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-B-1.3b — đã giành suất mới soạn (chạm trần thì không tốn token); soạn hỏng ⇒ nguyên văn
  // [2026-10-06 10:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-7 — deliver_to: luôn nguyên văn `data.text` (không soạn, không thêm nhãn kế hoạch)
  const verbatimContact = who.role === "contact";
  const composed = !verbatimContact && job.compose && job.status === "done" ? await (deps.compose ?? bizcityComposeJobResult)(job, who.account, who.uid, api).catch(() => null) : null;
  const outText = verbatimContact ? (job.data.text.length > MAX_TEXT ? `${job.data.text.slice(0, MAX_TEXT - 1)}…` : job.data.text) : (composed ? `${composed}${bizcityJobStepLog(job)}` : bizcityJobResultText(job)); // R-AF-13: a composed answer keeps the step log
  const r = await send(target, outText);
  if (!r.deliveredText) {
    if (!batchReceipt) await (deps.refundSlot ?? refundProactiveSlot)(accountId, who.uid, tz, now);
    throw new Error(`Gửi kết quả qua Zalo thất bại: ${r.error instanceof Error ? r.error.message : String(r.error ?? "không rõ")}`);
  }
  // Tin ĐÃ ra Zalo: từ đây không lỗi nào được biến "đã giao" thành "chưa giao" (bài học scheduled-job-send.ts)
  await appendMessage(accountId, who.uid, { role: "assistant", content: r.deliveredText }).catch((err) => log.error({ ...trace, err }, "Ghi history sau khi giao bị lỗi"));
  if (r.sentParts > 1 && !batchReceipt) await (deps.recordSend ?? recordProactiveSend)(accountId, who.uid, tz, r.sentParts - 1, now).catch(() => {});
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.98 S98-M4 — ảnh của kết quả (ảnh bài vừa đăng, ảnh vừa tạo…) gửi thẳng; lỗi ảnh không biến "đã giao" thành chưa
  const images = verbatimContact ? [] : job.data.artifacts.filter(bizcityIsImageArtifact).slice(0, MEDIA_OUT_MAX_SEND);
  let imagesSent = 0;
  for (const a of images) {
    try {
      const via = await (deps.sendMedia ?? bizcitySendJobImage)(target, a.url, a.title);
      if (via === "image") imagesSent++;
    } catch (err) {
      log.warn({ ...trace, accountId, err: err instanceof Error ? err.message : String(err) }, "Gửi ảnh của kết quả việc lỗi - bỏ qua (chữ đã giao)");
    }
  }
  // [2026-10-22 01:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.129 W2 — second-brain receipt ⇒ the "Bản đồ não" link right after it (never a contact / customer)
  const mapLink = verbatimContact ? false : await bizcitySendReceiptPanelLink(job, who, target, deps);
  log.info({ ...trace, accountId, role: who.role, parts: r.sentParts, images: images.length, imagesSent, mapLink }, "Đã giao kết quả việc vào chat 1-1");
  // [2026-10-24 09:56 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — chủ: lưu xong ⇒ TỰ tóm tắt file chữ gửi ngay sau biên nhận (chỉ chat riêng) + ghi tóm tắt vào sổ.
  // After the receipt is out; detached so a slow model never holds the letter (tests await it). Owner / staff whose number keeps files only.
  // [2026-10-24 06:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-V3 — every row just kept ⇒ read-at-save in the background (queue, never awaited, never fails the letter)
  // [2026-10-24 06:31 PM Johnny Chu - Chu Hoàng Anh] S133-V3 — moved BEFORE the auto-summary: the summary joins these jobs (same key) instead of calling the model a second time
  const keepsFiles = !verbatimContact && job.event_type === "second_brain.stored" && (who.role === "owner" || who.role === "staff") && who.account.ownerAgent?.capture?.files !== false;
  const metaScope: SiteToolScope = { keyId: who.account.tenantId ?? home.tenantId, accountId, principalHash: userHash, turnId: `sb-${job.event_id}` };
  if (keepsFiles) (deps.queueEntryMeta ?? bizcityQueueEntryMeta)(job, metaScope, { accountId, threadId: who.uid });
  // [2026-10-27 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B7 — a batch receipt ⇒ drain that batch's reads every 60 s and send ONE "đọc xong lô" at the end (that message IS
  // proactive: it keeps the ready check + the daily cap; a full day ⇒ no end message, the reads still finish)
  if (keepsFiles && batchReceipt && job.batch_ref && deps.registerDrain !== null) {
    const items = entryMetaItemsOf(job);
    const notify = async (text: string): Promise<boolean> => {
      const at = new Date();
      if (!(await (deps.checkReady ?? checkAccountAndThreadReady)(accountId, who.uid)).ok) return false;
      const liveApi = getApi(accountId);
      if (!liveApi) return false;
      if (!(await (deps.reserveSlot ?? reserveProactiveSlot)(accountId, who.uid, tz, at)).ok) return false;
      const sent = await send({ ...target, api: liveApi }, text).catch((err: unknown) => ({ deliveredText: "", sentParts: 0, error: err }) as ReplyResult);
      if (!sent.deliveredText) {
        await (deps.refundSlot ?? refundProactiveSlot)(accountId, who.uid, tz, at);
        return false;
      }
      await appendMessage(accountId, who.uid, { role: "assistant", content: sent.deliveredText }).catch(() => {});
      return true;
    };
    (deps.registerDrain ?? registerBatchDrain)({ batchRef: job.batch_ref, scope: metaScope, who: { accountId, threadId: who.uid }, items, ...(job.batch_total !== undefined ? { total: job.batch_total } : {}), notify });
  }
  // [2026-10-25 10:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B15 — what read-at-save understood decides ONE book offer (doc 30 §1): owner / staff only (BI-3), never a contact
  const offerCtx: OfferCtx = { scope: metaScope, accountId, threadId: who.uid, senderRole: who.role === "owner" || who.role === "staff" ? who.role : "other", ...(who.account.label ? { ownerName: who.account.label } : {}) };
  const offers = keepsFiles && deps.offer !== null;
  const remember = (text: string): Promise<void> => appendMessage(accountId, who.uid, { role: "assistant", content: text }).then(() => undefined);
  if (keepsFiles && job.summarize?.length) {
    const read = deps.entryMetaNow ?? extractEntryMetaNow;
    const got = new Map<string, EntryMetaResult>();
    const run = withEntryMeta(job.summarize, (d) => read(metaScope, { ref: d.doc_code, title: d.title, kind: "document" }, { accountId, threadId: who.uid }).then((r) => (got.set(r.ref, r), r))).then(async (docs) => {
      // a document's offer rides at the END of its 📝 summary (one message, not two in a row); asked once per (merged) card
      const cards = offers ? await bizcityIntentsOf([...got.values()], offerCtx, deps.offer ?? {}).catch(() => [] as BookIntent[]) : [];
      const byRef = new Map<string, BookIntent>();
      for (const c of cards.filter((x) => x.offer)) for (const r of [c.ref, ...c.lines.map((l) => l.src ?? "")].filter(Boolean)) byRef.set(r, c);
      const asked = new Set<BookIntent>();
      const summarisedRefs = new Set<string>();
      const sendWithOffer = async (text: string): Promise<boolean> => {
        const ref = /Tóm tắt (TL-\d{1,12})/.exec(text)?.[1];
        const card = ref ? byRef.get(ref) : undefined;
        if (!card || asked.has(card)) {
          const ok = Boolean((await send(target, text)).deliveredText);
          if (ok && ref) summarisedRefs.add(ref);
          return ok;
        }
        const ok = Boolean((await send(target, `${text}\n\n${bizcityOfferSuffix(card)}`)).deliveredText);
        if (ok) {
          if (ref) summarisedRefs.add(ref);
          asked.add(card);
          await bizcityRememberOffer(card, offerCtx, deps.offer ?? {});
        }
        return ok;
      };
      const first = await (deps.autoSummarize ?? bizcityAutoSummarize)(docs, metaScope, { accountId, uid: who.uid }, sendWithOffer, remember);
      // [2026-10-25 11:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B26 (D140-17 "kết quả cuối bắt buộc") — a long scan outlives the summary's wait (OCR page by page): its summary was
      // skipped above (no text yet). Wait for read-at-save itself (same key, no time limit, no second model call) and send ONE final summary (+ the offer) — never end in silence.
      let late = 0;
      for (const d of docs) {
        const ref = d.doc_code.toUpperCase();
        if (d.fromMeta || summarisedRefs.has(ref) || d.summary?.trim()) continue; // only the files whose reading was NOT ready for the first pass
        const r = await read(metaScope, { ref, title: d.title, kind: "document" }, { accountId, threadId: who.uid }).catch(() => null);
        if (!r || r.status !== "done" || !(r.about?.trim() || r.points?.length)) continue;
        if (offers && r.doc && !byRef.has(ref)) for (const c of (await bizcityIntentsOf([r], offerCtx, deps.offer ?? {}).catch(() => [] as BookIntent[])).filter((x) => x.offer)) byRef.set(ref, c);
        late += await (deps.autoSummarize ?? bizcityAutoSummarize)([{ ...d, fromMeta: { about: r.about ?? "", points: r.points ?? [] } }], metaScope, { accountId, uid: who.uid }, sendWithOffer, remember);
      }
      return first + late;
    });
    if (deps.awaitAutoSummary) await run.catch(() => 0);
    else void run.catch((err: unknown) => log.warn({ ...trace, err: err instanceof Error ? err.message : String(err) }, "Tự tóm tắt lỗi - bỏ qua"));
  }
  // [2026-10-25 10:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B15 — the other saved files (photos of bills, receipts, business cards, scans not summarised): read-at-save is awaited
  // through the SAME queue (no second model call) and a book-related one gets its own "📄 … Ghi vào sổ không Boss?" card (merged for several files, ≤ 5 lines)
  if (offers) {
    const summarised = new Set((job.summarize ?? []).map((s) => s.doc_code.toUpperCase()));
    const items = entryMetaItemsOf(job).filter((it) => !summarised.has(it.ref)).slice(0, 5);
    if (items.length) {
      const readNow = deps.entryMetaNow ?? extractEntryMetaNow;
      const runImg = Promise.all(items.map((it) => readNow(metaScope, it, { accountId, threadId: who.uid }))).then((results) =>
        bizcityOfferAfterRead(results, offerCtx, async (text) => Boolean((await send(target, text)).deliveredText), remember, deps.offer ?? {}),
      );
      if (deps.awaitAutoSummary) await runImg.catch(() => 0);
      else void runImg.catch((err: unknown) => log.warn({ ...trace, err: err instanceof Error ? err.message : String(err) }, "Mời ghi sổ sau khi đọc lỗi - bỏ qua"));
    }
  }
  // [2026-10-16 07:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L2: SAU khi bàn giao ⇒ cell ghi hàng sổ cho các bước tốn LLM / ảnh (site không gửi token)
  if (job.run_id) await (deps.recordSteps ?? recordJobStepRows)({ tenantId: home.tenantId, accountId, runId: job.run_id, steps: job.progress?.steps }).catch((err) => log.warn({ ...trace, err }, "Ghi sổ các bước của kịch bản lỗi - bỏ qua"));
  return { delivered: true, via: "message" };
}
