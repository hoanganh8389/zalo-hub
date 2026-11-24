// @axis twin-agent-axis@1 surface channel
import { bizcityComposioDeliverReply, bizcityComposioSendChannelExtras } from "../composio/composio-service.js"; // [2026-10-15 07:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B6
import { bizcityGetComposioPage } from "../composio/composio-store.js";
import { createHash } from "node:crypto";
import { bizcityPersistChannelAnswer, bizcityMarkChannelAnswerUnsent, channelMessageOf, channelSenderId, channelThreadId, runChannelTurn, type ChannelInbound, type ChannelTurnDeps } from "../agent/channel-turn.js";
import { getAccount, type AccountConfig } from "../config/account-store.js";
import { getTuningForAccount } from "../config/runtime-tuning-settings.js";
import { ensureTenantGuruAgent, ensureWebHomeAccount } from "../conversation/web-home-store.js";
import { clearJournal, loadJournal, MAX_REPLAY_AGE_MS } from "../middleware/batch-journal.js";
import { enqueueMessage } from "../middleware/message-batcher.js";
import { enqueueOutboxOnce } from "../hub-sink/outbox-store.js";
import { hubSinkEnabled, kickOutbox } from "../hub-sink/hub-sink.js";
import type { ChannelRecordEvent } from "../hub-sink/events.js";
import { createLogger } from "../shared/logger.js";
import { claimOutbound, completeOutbound, failOutbound } from "../wp-surface/outbound-idempotency-store.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";
import { getContactByKey } from "../conversation/contact-store.js";
import { bizcityGetConnection, bizcityTouchConnectionIn, MESSENGER, type ChannelConnection } from "./channel-store.js";
import { bizcityRecordTrace } from "./channel-trace-store.js";
import { bizcityEffectiveToolsOff } from "./channel-tool-groups.js";
import { bizcityAutoQueueKhoPhotos } from "../agent/tools/channel-media-tool.js"; // [2026-10-28 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 golden G
import { bizcityGraphProfile, bizcitySendAction, bizcitySendCards, bizcitySendPayment, bizcitySendText, bizcitySplitMessengerText, type GraphError } from "./fb-graph.js";
import { bizcityFbIdem, bizcityFbToInbound, type FbCustomerMessage } from "./fb-webhook-parse.js";

const log = createLogger("channel-care");

/**
 * PHASE-0.109 S109-B2/B8/B10/B11/B12 — the cell answers a Messenger customer by ITSELF (round 2, doc 60).
 *
 *   accept   (in the webhook request, fast)  claim idem -> mark_seen + typing_on -> enqueue into the Zalo message batcher (journal first)
 *   run      (after the batcher closes the cluster)  one turn for the whole cluster -> Graph send -> only THEN the answer enters the history
 *   record   channel_record events (in / out / handoff) go to the site CRM through the Hub outbox
 *
 * Money stays where it was: `runChannelTurn` writes the usage line, the Hub outbox batch carries it (R-TOKEN-LEDGER-CELL).
 */
// [2026-10-14 07:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B2/B8/B10/B11/B12

export type FbRunnerDeps = {
  /** passed to `runChannelTurn` (tests inject the model) */
  turn?: Pick<ChannelTurnDeps, "run" | "resolveModel" | "abortSignal" | "now">;
  now?: () => number;
  /** keep-typing period while a turn runs (default 15 s, at most 3 beats) */
  typingEveryMs?: number;
  /** batcher overrides (tests); default = the account's MESSAGE_BATCH_* tuning, same as Zalo */
  debounceMs?: number;
  maxWaitMs?: number;
};

export type AcceptOutcome = "accepted" | "duplicate" | "disabled" | "no_tenant";

type ChannelRaw = { channel: { inbound: ChannelInbound; claimId: number; recvAt?: number } };

const hashOf = (b: ChannelInbound): string => createHash("sha256").update(JSON.stringify({ i: b.idem, m: b.message.id, c: b.contact.platform_uid, t: b.message.text, p: b.message.parts })).digest("hex");

function channelOf(m: ParsedMessage): ChannelRaw["channel"] | null {
  const c = (m.rawData as Partial<ChannelRaw>).channel;
  return c && c.inbound && typeof c.claimId === "number" ? c : null;
}

/* ---------------- record events (site CRM) ---------------- */

async function emitRecord(tenantId: number, homeId: string, ev: Omit<ChannelRecordEvent, "event" | "contract">): Promise<void> {
  if (!hubSinkEnabled() || tenantId <= 0) return;
  try {
    const id = await enqueueOutboxOnce(tenantId, homeId, { event: "channel_record", contract: "channel-record@1.0.0", ...ev });
    if (id) kickOutbox();
  } catch (err) {
    log.error({ err, tenantId }, "Không ghi được channel_record vào outbox");
  }
}

const recordKey = (dir: ChannelRecordEvent["direction"], b: ChannelInbound, mid: string): string => `cr:${dir}:${b.contact.platform}:${b.channel.channel_ref}:${mid}`.slice(0, 190);

/* ---------------- customer name (S109-B17) ---------------- */

const namePending = new Map<number, Promise<void>>();

/** [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-LC2 — Graph said no (permission / no field): do not ask again for a few hours (it cost up to 2.5 s on every message). key → retry-after ms */
const NAME_RETRY_MS = 6 * 3600_000;
const nameFailed = new Map<string, { until: number; reason: string }>();
export const bizcityNameFailure = (pageId: string, psid: string, now = Date.now()): string | null => {
  const f = nameFailed.get(`${pageId}:${psid}`);
  return f && f.until > now ? f.reason : null;
};
export const bizcityResetNameFailures = (): void => nameFailed.clear();

/**
 * The customer's public name, ONCE: a contact the cell already knows keeps the name it has (no Graph call at all); a new one is asked from Graph with a short
 * timeout, in parallel with the gather window, so it never delays the answer. Best effort: no name = the session is labelled "Messenger · khách" as before.
 */
async function resolveCustomerName(conn: ChannelConnection, inbound: ChannelInbound, m: FbCustomerMessage): Promise<void> {
  try {
    const row = await getContactByKey(conn.tenantId, { platform: "messenger", channelRef: m.pageId, platformUid: m.psid });
    if (row?.displayName) {
      inbound.contact.display_name = row.displayName;
      return;
    }
    if (bizcityNameFailure(m.pageId, m.psid)) return;
    const got = await bizcityGraphProfile(conn.pageToken, m.psid);
    if (got.name) inbound.contact.display_name = got.name;
    else {
      if (nameFailed.size > 5000) nameFailed.clear();
      nameFailed.set(`${m.pageId}:${m.psid}`, { until: Date.now() + NAME_RETRY_MS, reason: got.reason ?? "unknown" });
      log.info({ pageId: m.pageId, reason: got.reason }, "Messenger: không lấy được tên khách - không hỏi lại trong 6 giờ");
    }
  } catch {
    /* the turn goes on without a name */
  }
}

/* ---------------- accept ---------------- */

/**
 * One verified customer message -> the batcher. Called AFTER the webhook signature and the page lookup; the tenant is the page's
 * (from `channel_connections`, set by the Hub-signed config), never from the body.
 */
export async function bizcityAcceptFbMessage(conn: ChannelConnection, m: FbCustomerMessage, deps: FbRunnerDeps = {}): Promise<AcceptOutcome> {
  if (!conn.enabled) return "disabled";
  if (conn.tenantId <= 0) return "no_tenant";
  const inbound = bizcityFbToInbound(m, conn.tenantId);
  const home = await ensureWebHomeAccount(conn.tenantId);
  const claim = await claimOutbound(conn.tenantId, home.id, inbound.idem ?? bizcityFbIdem(m.pageId, m.mid), hashOf(inbound));
  if (claim.status !== "claimed") return "duplicate"; // a retry of a message this cell already took (answered, or still being answered)

  void bizcityTouchConnectionIn(MESSENGER, m.pageId, new Date((deps.now ?? Date.now)()).toISOString()).catch(() => undefined);
  // the customer sees "seen" + "typing" at once; best effort, never blocks the turn
  if (conn.pageToken) {
    void bizcitySendAction(conn.pageToken, m.psid, "mark_seen").then(() => bizcitySendAction(conn.pageToken, m.psid, "typing_on")).catch(() => undefined);
  }
  void emitRecord(conn.tenantId, home.id, {
    idempotency_key: recordKey("in", inbound, m.mid),
    direction: "in",
    platform: MESSENGER,
    channel_ref: m.pageId,
    platform_uid: m.psid,
    text: (m.text || (m.imageUrls.length ? "[Khách gửi ảnh]" : "")).slice(0, 8000),
    mid: m.mid,
    trace_id: inbound.trace_id,
    at: inbound.message.sent_at ?? new Date(m.at).toISOString(),
  });

  if (conn.pageToken) {
    const p = resolveCustomerName(conn, inbound, m).finally(() => namePending.delete(claim.id));
    namePending.set(claim.id, p);
  }
  const threadId = channelThreadId(MESSENGER, m.pageId, m.psid);
  const pm = channelMessageOf(inbound, home.id, threadId, channelSenderId(MESSENGER, m.pageId, m.psid));
  pm.rawData = { channel: { inbound, claimId: claim.id, recvAt: (deps.now ?? Date.now)() } } satisfies ChannelRaw;
  const debounce = deps.debounceMs ?? getTuningForAccount(home.id, "MESSAGE_BATCH_DEBOUNCE_MS");
  const maxWait = deps.maxWaitMs ?? getTuningForAccount(home.id, "MESSAGE_BATCH_MAX_WAIT_MS");
  const queued = enqueueMessage(`${home.id}:${threadId}`, pm, (batch) => bizcityRunFbBatch(batch, deps), debounce, maxWait);
  if (!queued) {
    // cluster cap reached: the message is NOT lost from the conversation (the cap only bounds memory), but it will not be answered separately
    await completeOutbound(claim.id, { status: "capped" });
  }
  return "accepted";
}

/* ---------------- run ---------------- */

type SendSummary = { sent: string[]; mids: string[]; failed?: GraphError };

async function sendAll(token: string, psid: string, texts: string[]): Promise<SendSummary> {
  const sum: SendSummary = { sent: [], mids: [] };
  for (const text of texts) {
    const r = await bizcitySendText(token, psid, text);
    if (!r.ok) {
      sum.failed = r.error;
      return sum;
    }
    sum.sent.push(text);
    sum.mids.push(typeof r.data.message_id === "string" ? r.data.message_id : "");
  }
  return sum;
}

const handoffReasonOf = (e: GraphError): NonNullable<ChannelRecordEvent["reason"]> => (e.kind === "window_closed" ? "window_closed" : e.kind === "token" || e.kind === "permission" ? "token_invalid" : "send_failed");

/** The account that answers: the tenant's web home, wearing the Guru picked for THIS page (the home row itself is not changed) */
export async function answeringAccount(conn: ChannelConnection, home: AccountConfig): Promise<AccountConfig> {
  const agentId = await ensureTenantGuruAgent(conn.tenantId, conn.guruId).catch(() => null);
  const fresh = (await getAccount(home.id)) ?? home;
  return agentId ? { ...fresh, agentId } : fresh;
}

/** The batcher's handler: one turn for the whole cluster (messages oldest first), then deliver */
export async function bizcityRunFbBatch(batch: ParsedMessage[], deps: FbRunnerDeps = {}): Promise<void> {
  const items = batch.map(channelOf).filter((x): x is ChannelRaw["channel"] => x !== null);
  if (items.length === 0) return;
  await Promise.all(items.map((i) => namePending.get(i.claimId)).filter((x): x is Promise<void> => !!x));
  const bodies = items.map((i) => i.inbound);
  const last = bodies[bodies.length - 1];
  const claimIds = items.map((i) => i.claimId);
  const page = last.channel.channel_ref;
  const psid = last.contact.platform_uid;
  const finish = (res: Record<string, unknown>): Promise<unknown> => Promise.all(claimIds.map((id) => completeOutbound(id, res)));
  const abort = (): Promise<unknown> => Promise.all(claimIds.map((id) => failOutbound(id)));
  let typing: ReturnType<typeof setInterval> | undefined;
  // S109-B16: where the time went. The clock starts at the FIRST message of the cluster (that is when the customer began waiting).
  const clock = deps.now ?? Date.now;
  const tStart = clock();
  const tFirst = Math.min(...items.map((i) => i.recvAt ?? tStart));
  const trace = { turnMs: 0, sendMs: 0, result: "failed", tenantId: 0 };
  try {
    const conn = await bizcityGetConnection(MESSENGER, page);
    if (!conn || !conn.enabled || conn.tenantId !== last.tenant.key_id) {
      await finish({ status: "skipped", reason: "disabled" });
      return;
    }
    trace.tenantId = conn.tenantId;
    const home = await ensureWebHomeAccount(conn.tenantId);
    const account = await answeringAccount(conn, home);

    if (conn.pageToken) {
      let beats = 0;
      typing = setInterval(() => {
        if (++beats > 3) return void (typing && clearInterval(typing));
        void bizcitySendAction(conn.pageToken, psid, "typing_on");
      }, deps.typingEveryMs ?? 15_000);
      typing.unref?.();
    }

    const tTurn = clock();
    const { out, axis: turnAxis } = await runChannelTurn(last, account, {
      ...deps.turn,
      earlier: bodies.slice(0, -1),
      toolsOff: bizcityEffectiveToolsOff(conn, MESSENGER),
      deferAnswer: true,
    });
    trace.turnMs = clock() - tTurn;
    // [2026-10-28 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 golden G — the poster / price list of the Kho note the answer came from rides after the text, even when the model did not queue it
    if (out.status !== "skip") {
      const auto = bizcityAutoQueueKhoPhotos(turnAxis, `${page}|${psid}`);
      log.info({ event: "kho_photos", tenantId: conn.tenantId, media: turnAxis?.siteMedia?.length ?? 0, modelQueued: (turnAxis?.outboundCards?.length ?? 0) - auto, queued: auto }, "Messenger: xếp ảnh Kho gửi kèm câu trả lời");
    }

    const handoff = async (reason: NonNullable<ChannelRecordEvent["reason"]>): Promise<void> => {
      await emitRecord(conn.tenantId, home.id, {
        idempotency_key: recordKey("handoff", last, last.message.id ?? last.trace_id),
        direction: "handoff",
        platform: MESSENGER,
        channel_ref: page,
        platform_uid: psid,
        text: "",
        mid: "",
        trace_id: last.trace_id,
        at: new Date((deps.now ?? Date.now)()).toISOString(),
        reason,
      });
      trace.result = `handoff:${reason}`;
      await finish({ status: "handoff", reason });
    };

    if (out.status !== "reply") {
      // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 R-CCC-3: the cell chose NOT to answer (bot_off / no_agent / turn_failed / llm_not_configured ...): this used to leave no trace at all
      log.warn({ tenantId: conn.tenantId, pageId: page, reason: out.skip_reason ?? "unknown" }, "Messenger: cell không trả lời lượt này (handoff)");
      // bot_off = a person took over the thread (the bot stays silent on purpose); anything else = the bot could not answer
      await handoff(out.skip_reason === "bot_off" ? "bot_off" : "bot_error");
      return;
    }
    const text = out.parts.map((p) => p.text).join("\n\n");
    const until = out.constraints.window_24h_until ? Date.parse(out.constraints.window_24h_until) : 0;
    if (until > 0 && (deps.now ?? Date.now)() > until) {
      // outside the 24 h window: never send, a person follows up (C9) - decided at SEND time, not receive time
      await bizcityMarkChannelAnswerUnsent(account, last);
      await handoff("window_closed");
      return;
    }
    // [2026-10-15 07:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B6 — plan B: a page the cell only POLLS has no page token and no Graph door; its reply leg is Composio (a draft, or a send when auto + COMPOSIO_AUTO_SEND)
    if (conn.delivery === "composio") {
      const mode = (await bizcityGetComposioPage(conn.tenantId, page))?.automationMode ?? "manual";
      if (mode === "manual") {
        await bizcityMarkChannelAnswerUnsent(account, last);
        trace.result = "skipped:manual";
        await finish({ status: "skipped", reason: "manual" });
        return;
      }
      const tComposio = clock();
      const rep = await bizcityComposioDeliverReply(conn.tenantId, page, psid, text, last.message.text ?? "", mode);
      trace.sendMs = clock() - tComposio;
      if (rep.kind === "sent") {
        // [2026-10-15 09:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B23: product cards + payment of this turn (order.place, send_product_card, send_order_payment) as text / image / link
        let note = "";
        const qCards = turnAxis?.outboundCards ?? [];
        const qPay = turnAxis?.outboundPayment;
        if (qCards.length > 0 || qPay) {
          const ex = await bizcityComposioSendChannelExtras(conn.tenantId, page, psid, { cards: qCards, ...(qPay ? { payment: qPay } : {}) }, last.message.text ?? "");
          if (ex.cardsSent > 0) note += `\n[đã gửi ${ex.cardsSent} thẻ sản phẩm: ${ex.cardTitles.join(", ")}]`;
          if (ex.paymentSent && qPay) note += `\n[đã gửi thông tin thanh toán đơn #${qPay.number}]`;
        }
        await bizcityPersistChannelAnswer(account, last, text + note);
        await emitRecord(conn.tenantId, home.id, {
          idempotency_key: recordKey("out", last, rep.mid || last.trace_id),
          direction: "out",
          platform: MESSENGER,
          channel_ref: page,
          platform_uid: psid,
          text: text.slice(0, 8000),
          mid: rep.mid,
          trace_id: last.trace_id,
          at: new Date((deps.now ?? Date.now)()).toISOString(),
        });
        trace.result = "replied";
        await finish({ status: "replied", via: "composio" });
        return;
      }
      // a draft is NOT an answer: it stays out of the history until a person sends it (C7), and the CRM already has the "in" row
      await bizcityMarkChannelAnswerUnsent(account, last);
      if (rep.kind === "drafted") {
        trace.result = "drafted";
        await finish({ status: "drafted", action: rep.actionId });
        return;
      }
      await handoff(rep.kind === "failed" ? rep.reason : "send_failed");
      return;
    }
    if (!conn.pageToken) {
      await bizcityMarkChannelAnswerUnsent(account, last);
      await handoff("no_token");
      return;
    }

    const tSend = clock();
    const sum = await sendAll(conn.pageToken, psid, bizcitySplitMessengerText(text));
    // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-2: the product cards the model queued go right AFTER the text (the customer reads the reason, then sees the cards); only when the whole text was accepted
    let cardNote = "";
    const queued = turnAxis?.outboundCards ?? [];
    if (queued.length > 0 && sum.sent.length > 0 && !sum.failed) {
      const cs = await bizcitySendCards(conn.pageToken, psid, queued);
      log.info({ tenantId: conn.tenantId, queued: queued.length, sent: cs.sent, via: cs.via, kind: cs.failed?.kind, code: cs.failed?.code }, "Messenger: gửi thẻ sản phẩm");
      if (cs.sent > 0) cardNote = `\n[đã gửi ${cs.sent} thẻ sản phẩm: ${queued.slice(0, cs.sent).map((x) => x.title).join(", ")}]`;
      else if (cs.failed) sum.failed = cs.failed;
    }
    // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-3b: payment of the order the customer just placed (QR + button) after the cards; the history keeps only a note (never the account, amount or pay link)
    const pay = turnAxis?.outboundPayment;
    if (pay && sum.sent.length > 0 && !sum.failed) {
      const ps = await bizcitySendPayment(conn.pageToken, psid, pay);
      log.info({ tenantId: conn.tenantId, orderId: pay.orderId, sent: ps.sent, qr: ps.qr, button: ps.button, kind: ps.failed?.kind, code: ps.failed?.code }, "Messenger: gửi thông tin thanh toán");
      if (ps.sent > 0) cardNote += `\n[đã gửi thông tin thanh toán đơn #${pay.number}]`;
      else if (ps.failed) sum.failed = ps.failed;
    }
    trace.sendMs = clock() - tSend;
    if (sum.sent.length > 0) {
      // C7: only what Meta accepted enters the history (a half-sent answer keeps just the sent parts)
      await bizcityPersistChannelAnswer(account, last, sum.sent.join("\n\n") + cardNote);
      await emitRecord(conn.tenantId, home.id, {
        idempotency_key: recordKey("out", last, sum.mids[0] || last.trace_id),
        direction: "out",
        platform: MESSENGER,
        channel_ref: page,
        platform_uid: psid,
        text: sum.sent.join("\n\n").slice(0, 8000),
        mid: sum.mids[0] ?? "",
        trace_id: last.trace_id,
        at: new Date((deps.now ?? Date.now)()).toISOString(),
      });
    } else {
      await bizcityMarkChannelAnswerUnsent(account, last);
    }
    if (sum.failed) {
      log.warn({ tenantId: conn.tenantId, kind: sum.failed.kind, code: sum.failed.code, subcode: sum.failed.subcode }, "Graph không nhận câu trả lời");
      await handoff(handoffReasonOf(sum.failed));
      return;
    }
    trace.result = "replied";
    await finish({ status: "replied", parts: sum.sent.length });
  } catch (err) {
    // the turn itself never throws (runChannelTurn); this is a storage / wiring fault: free the claims so Meta's retry can run it again
    log.error({ err }, "Lượt kênh chăm sóc hỏng ngoài dự kiến");
    await abort().catch(() => undefined);
  } finally {
    if (typing) clearInterval(typing);
    if (trace.tenantId > 0) {
      const end = clock();
      await bizcityRecordTrace(trace.tenantId, { platform: MESSENGER, channelRef: page, psid, msgs: items.length, gatherMs: tStart - tFirst, turnMs: trace.turnMs, sendMs: trace.sendMs, totalMs: end - tFirst, result: trace.result }, end).catch(() => undefined);
    }
  }
}

/* ---------------- restart ---------------- */

/**
 * After a restart: messages the batcher had journaled for a channel thread run again (fresh), older than MAX_REPLAY_AGE_MS they are kept in
 * the conversation only (answering a 15-minute-old question as if just asked is wrong). The Zalo replay leaves these rows alone: their
 * account is the tenant web home, which is never a running Zalo listener.
 */
export async function bizcityReplayChannelJournal(deps: FbRunnerDeps = {}): Promise<{ replayed: number; expired: number }> {
  const out = { replayed: 0, expired: 0 };
  const rows = await loadJournal();
  const now = (deps.now ?? Date.now)();
  for (const row of rows) {
    const item = channelOf(row.message);
    if (!item) continue;
    await clearJournal([row.id]); // enqueue journals the message again - drop the old row so it never doubles
    if (now - Date.parse(row.createdAt) > MAX_REPLAY_AGE_MS) {
      await completeOutbound(item.claimId, { status: "expired" });
      out.expired++;
      continue;
    }
    const debounce = deps.debounceMs ?? getTuningForAccount(row.accountId, "MESSAGE_BATCH_DEBOUNCE_MS");
    const maxWait = deps.maxWaitMs ?? getTuningForAccount(row.accountId, "MESSAGE_BATCH_MAX_WAIT_MS");
    enqueueMessage(`${row.accountId}:${row.threadId}`, row.message, (batch) => bizcityRunFbBatch(batch, deps), debounce, maxWait);
    out.replayed++;
  }
  if (out.replayed || out.expired) log.info(out, "Đã nạp lại journal kênh chăm sóc sau khởi động");
  return out;
}
