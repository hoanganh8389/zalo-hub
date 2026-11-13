/**
 * Bizcity Central Brain - `POST /wp/owner-claim` (owner-uid-claim@1, fixture `taa/owner-uid-claim.json`, doc 71 §4.7).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-07 01:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-23 — Hub → cell, op open | status | cancel; mã không bao giờ tới cell, chỉ sha256
import { Hono } from "hono";
import { z } from "zod";
import {
  bizcityCancelOwnerClaim,
  bizcityGetOwnerClaim,
  bizcityOpenOwnerClaim,
  bizcityOwnerClaimIso,
} from "../../agent/owner-claim-store.js";
import { fail } from "../errors.js";
import { accountOfTenant, logWp, notFoundAccount, type WpEnv } from "../middleware.js";
import { wpRuntime } from "../runtime.js";

export const OWNER_CLAIM_MAX_AHEAD_MS = 15 * 60_000;
/** Lệch đồng hồ site ↔ cell được chịu thêm, site luôn đặt đúng 15 phút */
export const OWNER_CLAIM_CLOCK_SKEW_MS = 60_000;

const baseSchema = z.object({
  contract: z.string().regex(/^owner-uid-claim@1\.\d+\.\d+$/),
  op: z.enum(["open", "status", "cancel"]),
  account_id: z.union([z.string().min(1).max(64), z.number().int().min(1).transform(String)]),
  claim_id: z.string().regex(/^oc_[a-f0-9]{16}$/),
});

const openSchema = z.object({
  role: z.enum(["owner", "staff"]),
  code_sha256: z.string().regex(/^[a-f0-9]{64}$/i).transform((v) => v.toLowerCase()),
  site_name: z
    .string()
    .transform((v) => v.replace(/[\u0000-\u001f\u007f]+/g, " ").trim())
    .pipe(z.string().min(1).max(80)),
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.97 S97-B5 — 1.1.0 (cộng thêm): câu chào site soạn; thiếu ⇒ "" ⇒ văn bản cố định như 1.0
  greeting: z
    .string()
    .transform((v) => v.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim())
    .pipe(z.string().max(400))
    .optional()
    .default(""),
  expires_at: z.string().max(40),
});

const invalid = (c: Parameters<typeof fail>[0]) =>
  fail(c, 400, "invalid_payload", "Thân owner-claim không hợp lệ", "Gửi đúng owner-uid-claim@1 (op, account_id, claim_id; open thêm role, code_sha256, site_name, expires_at ≤ 15 phút).");

export const ownerClaimRoutes = new Hono<WpEnv>().post("/owner-claim", async (c) => {
  const raw = (await c.req.json().catch(() => null)) as unknown;
  const base = baseSchema.safeParse(raw);
  if (!base.success) return invalid(c);
  const b = base.data;

  let open: z.infer<typeof openSchema> | null = null;
  let expiresAt = "";
  if (b.op === "open") {
    const o = openSchema.safeParse(raw);
    if (!o.success) return invalid(c);
    const exp = Date.parse(o.data.expires_at);
    const now = Date.now();
    if (!Number.isFinite(exp) || exp <= now || exp - now > OWNER_CLAIM_MAX_AHEAD_MS + OWNER_CLAIM_CLOCK_SKEW_MS) return invalid(c);
    open = o.data;
    expiresAt = bizcityOwnerClaimIso(exp);
  }

  const acc = await accountOfTenant(c, b.account_id);
  if (!acc) return notFoundAccount(c);
  const tenantId = c.get("tenant").keyId;

  if (b.op === "status") {
    const row = await bizcityGetOwnerClaim(tenantId, acc.id, b.claim_id);
    if (!row) return c.json({ ok: true, claim_id: b.claim_id, status: "unknown" });
    if (row.status === "claimed") return c.json({ ok: true, claim_id: b.claim_id, status: row.status, uid: row.uid, claimed_at: row.claimed_at });
    return c.json({ ok: true, claim_id: b.claim_id, status: row.status });
  }

  if (b.op === "cancel") {
    const status = await bizcityCancelOwnerClaim(tenantId, acc.id, b.claim_id);
    logWp(c, "owner_claim.cancel", { claimId: b.claim_id, status: status ?? "unknown" });
    return c.json({ ok: true, claim_id: b.claim_id, status: status ?? "unknown" });
  }

  const running = acc.enabled ? wpRuntime().getRunningAccountApi(acc.id) : undefined;
  if (!running) return fail(c, 409, "account_not_ready", "Số đang tắt hoặc chưa đăng nhập trên cell", "Bật và đăng nhập lại số rồi lấy mã mới.");

  const o = open as z.infer<typeof openSchema>;
  const r = await bizcityOpenOwnerClaim({
    tenantId,
    accountId: acc.id,
    claimId: b.claim_id,
    role: o.role,
    codeSha256: o.code_sha256,
    siteName: o.site_name,
    greeting: o.greeting,
    expiresAt,
  });
  if (r.kind === "claim_open") return fail(c, 409, "claim_open", "Số đang có một mã khác chờ nhận", "Huỷ mã cũ (op cancel) rồi mở mã mới.");
  logWp(c, "owner_claim.open", { claimId: b.claim_id, status: r.row.status, duplicate: r.kind === "same" }); // không mã, không hash
  return c.json({ ok: true, claim_id: b.claim_id, status: r.row.status, expires_at: r.row.expires_at });
});
