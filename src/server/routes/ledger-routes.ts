/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 02:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C4/C5/C6/C7/C8 — `/api/ledger/*` cho trang "Sổ cái token" của dashboard cell
//
//   GET  summary?range=24h|7d|30d          5 thẻ: token thật · tính phí · giá vốn · doanh thu · lãi gộp (+ ₫ theo tỷ giá chụp từng hàng)
//   GET  missing-price?range=&tenant=&limit=  hàng llm thiếu giá vốn (cost_source = none, chưa được bù) - S107-B35
//   GET  by-client?range=                  bảng theo client (R-CLIENT-TREE clientRef), Σ = summary
//   GET  rows?tenant=&from_seq=&limit=&account=&actor_role=&actor=&thread=&kind=&subject_ref=   hàng sổ của một client (subject_ref: PHASE-0.140 S140-C5)
//   GET  panorama?range=                   Toàn cảnh domain › account (mockup ⑨)
//   GET  policies                          mốc chính sách (chung + từng tenant) + mốc đang áp theo tenant
//   POST policies                          tạo mốc mới (chỉ thêm) - {scope, tenant_id, markup_pct, usd_vnd_rate, note, follow_global}
//   GET  plan-floor                        giá sàn gói số Zalo đang đặt + gợi ý đơn giá + lần đẩy Hub gần nhất (PHASE-0.108 S108-B2)
//   POST plan-floor                        đặt giá sàn mới - {fee_per_number_month, vnd_per_mtok_billed, unlimited_reference_mtok?, effective_from?}; lưu rồi đẩy Hub ngay
//   GET  verify?tenant=&day= (hoặc from_day/to_day ≤ 31 ngày)   kiểm chuỗi băm
//   GET  closes?day= (hoặc from_day/to_day)                      chốt ngày + Hub ack
// Quyền: dashboard cell có MỘT mật khẩu quản trị (dashboard-auth.ts) - mọi phiên hợp lệ là admin; middleware `/api/*` đã chặn 401.
// Hình dạng phản hồi theo tools/PHASE-0.107-cell-ledger-selfcheck.js của phase.
import { Hono } from "hono";
import { botTimeZone } from "../../config/runtime-tuning-settings.js";
import { getDb } from "../../db/index.js";
import { dayStartUtc, nextDay, prevDay } from "../../brain-core/ledger/ledger-close.js";
import { ledgerByClient, ledgerCloses, ledgerPanorama, ledgerRows, ledgerSummary, rangeOf, seqRangeOfDays } from "../../brain-core/ledger/ledger-read.js";
import { heldPastRetention } from "../../brain-core/ledger/ledger-retention.js";
import { ledgerMissingPrice } from "../../brain-core/ledger/ledger-missing-price.js"; // [2026-10-13 08:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B35
import { createPolicy, loadPolicies, policyView, resolvePolicyFrom } from "../../brain-core/ledger/token-policy.js";
import { pushGlobalPolicy } from "../../brain-core/ledger/policy-push.js"; // [2026-10-14 Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-H35
import { currentUsdVndRate, DEFAULT_UNLIMITED_REF_MTOK, lastPlanFloorPush, loadPlanFloor, pushPlanFloor, REF_USD_PER_MTOK, savePlanFloor, suggestFloorPerMtok, validatePlanFloorInput } from "../../brain-core/ledger/plan-floor.js"; // [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.108 S108-B2
import { verifyChain } from "../../brain-core/ledger/verify-chain.js";
import { USAGE_SUBJECT_RE } from "../../brain-core/usage/subject-context.js"; // [2026-10-25 09:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-C5
import { todayKey } from "../../shared/zone-time.js";
import { clientRefs } from "../client-ref.js";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_VERIFY_DAYS = 31;

function daySpan(q: (k: string) => string | undefined): { from: string; to: string } | { error: string } {
  const tz = botTimeZone();
  const day = q("day");
  const from = q("from_day") ?? day ?? prevDay(todayKey(tz));
  const to = q("to_day") ?? day ?? from;
  if (!DAY_RE.test(from) || !DAY_RE.test(to) || to < from) return { error: "day / from_day / to_day phải là YYYY-MM-DD, to_day ≥ from_day" };
  let n = 0;
  for (let d = from; d < to; d = nextDay(d)) if (++n >= MAX_VERIFY_DAYS) return { error: `Tối đa ${MAX_VERIFY_DAYS} ngày mỗi lần kiểm` };
  return { from, to };
}

async function knownTenantIds(): Promise<number[]> {
  const db = getDb();
  const a = await db.all<{ id: number }>("SELECT key_id AS id FROM tenants WHERE status <> 'deleted'");
  const b = await db.all<{ id: number }>("SELECT tenant_id AS id FROM token_ledger_heads WHERE tenant_id > 0");
  return [...new Set([...a, ...b].map((r) => Number(r.id)))].sort((x, y) => x - y);
}

export const ledgerRoutes = new Hono()
  .get("/summary", async (c) => {
    const r = rangeOf(c.req.query("range"));
    const t = c.req.query("tenant");
    const tenant = t !== undefined && /^\d+$/.test(t) ? Number(t) : undefined;
    // [2026-10-13 08:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B35 (G6) — số hàng thiếu giá nằm ngay thẻ tổng để không bao giờ có "giá vốn 0" mà không ai thấy
    const miss = await ledgerMissingPrice(r.from, r.to, { tenantId: tenant, limit: 1 });
    return c.json({ ...r, ...(await ledgerSummary(r.from, r.to, tenant)), missing_price: { rows: miss.rows, real_tokens: miss.real_tokens } });
  })
  .get("/missing-price", async (c) => {
    const r = rangeOf(c.req.query("range"));
    const t = c.req.query("tenant");
    return c.json({ ...r, ...(await ledgerMissingPrice(r.from, r.to, { tenantId: t !== undefined && /^\d+$/.test(t) ? Number(t) : undefined, limit: Number(c.req.query("limit") ?? 50) || 50 })) });
  })
  .get("/by-client", async (c) => {
    const r = rangeOf(c.req.query("range"));
    return c.json({ ...r, rows: await ledgerByClient(r.from, r.to) });
  })
  .get("/rows", async (c) => {
    const tenant = Number(c.req.query("tenant"));
    if (!Number.isInteger(tenant) || tenant < 0) return c.json({ error: "Thiếu tenant (key_id)" }, 400);
    const fromSeq = c.req.query("from_seq");
    // [2026-10-25 09:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-C5 — ?subject_ref=TL-…|file:…: hàng sổ của MỘT tệp; sai dạng ⇒ 400 (không lặng lẽ trả cả sổ)
    const subjectRef = c.req.query("subject_ref") || undefined;
    if (subjectRef !== undefined && !USAGE_SUBJECT_RE.test(subjectRef)) return c.json({ error: "subject_ref không hợp lệ (TL-<số> hoặc file:<id>)" }, 400);
    const out = await ledgerRows({
      tenantId: tenant,
      ...(fromSeq && /^\d+$/.test(fromSeq) ? { fromSeq: Number(fromSeq) } : {}),
      limit: Number(c.req.query("limit") ?? 50) || 50,
      accountId: c.req.query("account") || undefined,
      actorRole: c.req.query("actor_role") || undefined,
      actor: c.req.query("actor") || undefined,
      threadId: c.req.query("thread") || undefined,
      kind: c.req.query("kind") || undefined,
      subjectRef,
      order: c.req.query("order") === "asc" ? "asc" : "desc",
    });
    const refs = await clientRefs([tenant]);
    return c.json({ tenant_id: tenant, client: refs.get(tenant), ...out });
  })
  .get("/panorama", async (c) => {
    const r = rangeOf(c.req.query("range"));
    return c.json({ ...r, domains: await ledgerPanorama(r.from, r.to) });
  })
  .get("/policies", async (c) => {
    const list = await loadPolicies(true);
    const now = new Date().toISOString();
    const ids = await knownTenantIds();
    const refs = await clientRefs(ids);
    const g = resolvePolicyFrom(list, 0, now);
    const eff = (p: ReturnType<typeof resolvePolicyFrom>) => ({
      source: p.source,
      policy_id: p.policyId,
      markup_pct: p.markupBp / 100,
      usd_vnd_rate: p.usdVndRateC === null ? null : p.usdVndRateC / 100,
      since: (p.source === "tenant" ? p.policy : (p.via ?? p.policy))?.effectiveFrom ?? null,
      follow_global: Boolean(p.via),
    });
    return c.json({
      policies: [...list].reverse().map(policyView),
      global: eff(g),
      tenants: ids.map((id) => ({ tenant_id: id, client: refs.get(id), effective: eff(resolvePolicyFrom(list, id, now)) })),
    });
  })
  .post("/policies", async (c) => {
    const b = (await c.req.json().catch(() => null)) as { scope?: string; tenant_id?: number; markup_pct?: number; usd_vnd_rate?: number; note?: string; follow_global?: boolean; effective_from?: string } | null;
    if (!b || typeof b !== "object") return c.json({ error: "Thân JSON không hợp lệ" }, 400);
    const tenantId = b.scope === "tenant" ? Number(b.tenant_id ?? 0) : 0;
    const label = tenantId > 0 ? ((await clientRefs([tenantId])).get(tenantId)?.label ?? "") : "";
    const r = await createPolicy({
      scope: String(b.scope ?? ""),
      tenantId,
      markupPct: b.markup_pct,
      usdVndRate: b.usd_vnd_rate,
      followGlobal: b.follow_global === true,
      effectiveFrom: b.effective_from ?? null,
      note: typeof b.note === "string" ? b.note : "",
      tenantLabel: label,
      createdBy: "dashboard",
    });
    if (!r.ok) return c.json({ error: r.message, code: r.code }, r.status);
    if (r.policy.scope === "global") void pushGlobalPolicy().catch(() => undefined); // tỷ giá cell → Hub ngay (nền, không chờ)
    return c.json({ ok: true, policy: policyView(r.policy) });
  })
  .get("/plan-floor", async (c) => {
    const rate = await currentUsdVndRate().catch(() => null);
    return c.json({
      config: loadPlanFloor(),
      suggestion: { vnd_per_mtok_billed: suggestFloorPerMtok(rate), ref_usd_per_mtok: REF_USD_PER_MTOK, usd_vnd_rate: rate },
      defaults: { unlimited_reference_mtok: DEFAULT_UNLIMITED_REF_MTOK },
      push: lastPlanFloorPush(),
    });
  })
  .post("/plan-floor", async (c) => {
    const b = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const v = validatePlanFloorInput(b, new Date().toISOString());
    if (!v.ok) return c.json({ error: v.message, code: "invalid_param" }, 400);
    const config = await savePlanFloor(v.value);
    const push = await pushPlanFloor(); // chờ kết quả để dashboard báo "Hub đã nhận" hay "chưa đẩy được" (tối đa 10 s)
    return c.json({ ok: true, config, push });
  })
  .get("/verify", async (c) => {
    const tenant = Number(c.req.query("tenant"));
    if (!Number.isInteger(tenant) || tenant < 0) return c.json({ error: "Thiếu tenant (key_id)" }, 400);
    const span = daySpan((k) => c.req.query(k));
    if ("error" in span) return c.json({ error: span.error }, 400);
    const tz = botTimeZone();
    const seqs = await seqRangeOfDays(tenant, span.from, span.to, (d) => dayStartUtc(d, tz), nextDay);
    if (seqs.from === null || seqs.to === null) return c.json({ ok: true, tenant_id: tenant, from_day: span.from, to_day: span.to, from_seq: null, to_seq: null, checked: 0, first_bad_seq: null, reason: null, anchor: "none" });
    return c.json({ from_day: span.from, to_day: span.to, ...(await verifyChain(tenant, seqs.from, seqs.to)) });
  })
  .get("/closes", async (c) => {
    const span = daySpan((k) => c.req.query(k));
    if ("error" in span) return c.json({ error: span.error }, 400);
    const r = await ledgerCloses(span.from, span.to);
    return c.json({ from_day: span.from, to_day: span.to, ...r, held_past_retention: await heldPastRetention(botTimeZone()) });
  });
