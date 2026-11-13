/**
 * Bizcity Central Brain - kho owner_claims (owner-uid-claim@1): mã BIZ ###### một lần để site biết UID Zalo cá nhân của chủ/nhân sự một số.
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-07 01:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-23 — DB là sự thật (sống qua restart); hết hạn tính lười lúc đọc
import { getDb } from "../db/index.js";

export type OwnerClaimRole = "owner" | "staff";
export type OwnerClaimStatus = "pending" | "claimed" | "expired" | "burned" | "cancelled";

export type OwnerClaimRow = {
  claim_id: string;
  tenant_id: number;
  account_id: string;
  role: OwnerClaimRole;
  code_sha256: string;
  site_name: string;
  /** [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.97 S97-B5 — owner-uid-claim@1.1.0: câu chào site soạn ("" = dùng văn bản cố định) */
  greeting: string;
  status: OwnerClaimStatus;
  attempts: number;
  uid: string | null;
  expires_at: string;
  claimed_at: string | null;
  created_at: string;
  updated_at: string;
};

export const OWNER_CLAIM_WRONG_ATTEMPTS_MAX = 5;
export const OWNER_CLAIM_PURGE_AFTER_MS = 60 * 60_000;
export const OWNER_CLAIM_CODE_RE = /^BIZ[0-9]{6}$/;

/** ISO giây (`2026-10-07T07:10:00Z`) - cùng dạng fixture, so chuỗi = so thời gian */
export function bizcityOwnerClaimIso(d: Date | number): string {
  return new Date(d).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** 'biz 482-915' ⇒ 'BIZ482915' (chuẩn hoá của fixture: in hoa, chỉ giữ A–Z0–9) */
export function bizcityNormalizeOwnerClaimCode(text: string): string {
  return text.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

const COLS = "claim_id, tenant_id, account_id, role, code_sha256, site_name, greeting, status, attempts, uid, expires_at, claimed_at, created_at, updated_at";

function toRow(r: Record<string, unknown> | undefined): OwnerClaimRow | null {
  if (!r) return null;
  return {
    ...(r as unknown as OwnerClaimRow),
    tenant_id: Number(r.tenant_id),
    greeting: r.greeting == null ? "" : String(r.greeting),
    attempts: Number(r.attempts),
    uid: r.uid == null ? null : String(r.uid),
    claimed_at: r.claimed_at == null ? null : String(r.claimed_at),
  };
}

async function expireIfDue(row: OwnerClaimRow | null, now: Date): Promise<OwnerClaimRow | null> {
  if (!row || row.status !== "pending" || row.expires_at > bizcityOwnerClaimIso(now)) return row;
  const at = bizcityOwnerClaimIso(now);
  await getDb().run("UPDATE owner_claims SET status = 'expired', updated_at = ? WHERE claim_id = ? AND status = 'pending'", [at, row.claim_id]);
  return { ...row, status: "expired", updated_at: at };
}

/** Dòng của claim trong đúng tenant + số; khác tenant/số ⇒ null (= unknown, không lộ tồn tại) */
export async function bizcityGetOwnerClaim(tenantId: number, accountId: string, claimId: string, now = new Date()): Promise<OwnerClaimRow | null> {
  const row = toRow(await getDb().get(`SELECT ${COLS} FROM owner_claims WHERE claim_id = ? AND tenant_id = ? AND account_id = ?`, [claimId, tenantId, accountId]));
  return expireIfDue(row, now);
}

/** Claim đang chờ (chưa hết hạn) của số - đường intake */
export async function bizcityPendingOwnerClaim(accountId: string, now = new Date()): Promise<OwnerClaimRow | null> {
  return toRow(
    await getDb().get(`SELECT ${COLS} FROM owner_claims WHERE account_id = ? AND status = 'pending' AND expires_at > ? ORDER BY created_at DESC LIMIT 1`, [
      accountId,
      bizcityOwnerClaimIso(now),
    ]),
  );
}

export type OpenOwnerClaimInput = {
  tenantId: number;
  accountId: string;
  claimId: string;
  role: OwnerClaimRole;
  codeSha256: string;
  siteName: string;
  /** 1.1.0, tuỳ chọn: ≤ 400 ký tự đã làm sạch ở route */
  greeting?: string;
  expiresAt: string;
};

export type OpenOwnerClaimResult = { kind: "opened" | "same"; row: OwnerClaimRow } | { kind: "claim_open" };

/** Một claim chờ mỗi số: claim khác đang chờ ⇒ claim_open; cùng claim_id ⇒ trả dòng sẵn có (idempotent) */
export async function bizcityOpenOwnerClaim(input: OpenOwnerClaimInput, now = new Date()): Promise<OpenOwnerClaimResult> {
  const db = getDb();
  await bizcityPurgeOwnerClaims(now);
  const byId = toRow(await db.get(`SELECT ${COLS} FROM owner_claims WHERE claim_id = ?`, [input.claimId]));
  if (byId) {
    if (byId.tenant_id !== input.tenantId || byId.account_id !== input.accountId) return { kind: "claim_open" };
    return { kind: "same", row: (await expireIfDue(byId, now)) as OwnerClaimRow };
  }
  if (await bizcityPendingOwnerClaim(input.accountId, now)) return { kind: "claim_open" };
  const at = bizcityOwnerClaimIso(now);
  const ins =
    db.dialect === "sqlite"
      ? `INSERT OR IGNORE INTO owner_claims (${COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0, NULL, ?, NULL, ?, ?)`
      : `INSERT IGNORE INTO owner_claims (${COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0, NULL, ?, NULL, ?, ?)`;
  const r = await db.run(ins, [input.claimId, input.tenantId, input.accountId, input.role, input.codeSha256, input.siteName, input.greeting ?? "", input.expiresAt, at, at]);
  if (r.changes === 0) return bizcityOpenOwnerClaim(input, now); // đua cùng claim_id ⇒ đọc lại
  const row = toRow(await db.get(`SELECT ${COLS} FROM owner_claims WHERE claim_id = ?`, [input.claimId])) as OwnerClaimRow;
  return { kind: "opened", row };
}

/** Huỷ claim đang chờ; trả trạng thái sau huỷ (null = không có claim này) */
export async function bizcityCancelOwnerClaim(tenantId: number, accountId: string, claimId: string, now = new Date()): Promise<OwnerClaimStatus | null> {
  await getDb().run(
    "UPDATE owner_claims SET status = 'cancelled', updated_at = ? WHERE claim_id = ? AND tenant_id = ? AND account_id = ? AND status = 'pending'",
    [bizcityOwnerClaimIso(now), claimId, tenantId, accountId],
  );
  return (await bizcityGetOwnerClaim(tenantId, accountId, claimId, now))?.status ?? null;
}

/** Khớp mã ⇒ claimed + uid; false nếu claim vừa hết hạn / bị huỷ / đã có người nhận trước */
export async function bizcityMarkOwnerClaimClaimed(claimId: string, uid: string, now = new Date()): Promise<boolean> {
  const at = bizcityOwnerClaimIso(now);
  const r = await getDb().run(
    "UPDATE owner_claims SET status = 'claimed', uid = ?, claimed_at = ?, updated_at = ? WHERE claim_id = ? AND status = 'pending' AND expires_at > ?",
    [uid, at, at, claimId, at],
  );
  return r.changes > 0;
}

/** Mã sai: attempts+1, chạm trần ⇒ burned. Gán status TRƯỚC attempts: MySQL đọc giá trị đã gán ở vế trước, SQLite đọc giá trị cũ */
export async function bizcityBumpOwnerClaimAttempt(claimId: string, now = new Date()): Promise<OwnerClaimStatus | null> {
  await getDb().run(
    "UPDATE owner_claims SET status = CASE WHEN attempts + 1 >= ? THEN 'burned' ELSE status END, attempts = attempts + 1, updated_at = ? WHERE claim_id = ? AND status = 'pending'",
    [OWNER_CLAIM_WRONG_ATTEMPTS_MAX, bizcityOwnerClaimIso(now), claimId],
  );
  const r = await getDb().get<{ status: OwnerClaimStatus }>("SELECT status FROM owner_claims WHERE claim_id = ?", [claimId]);
  return r?.status ?? null;
}

/** Dọn dòng đã xong / hết hạn quá 1 giờ */
export async function bizcityPurgeOwnerClaims(now = new Date()): Promise<number> {
  const cutoff = bizcityOwnerClaimIso(now.getTime() - OWNER_CLAIM_PURGE_AFTER_MS);
  const r = await getDb().run("DELETE FROM owner_claims WHERE (status <> 'pending' AND updated_at < ?) OR expires_at < ?", [cutoff, cutoff]);
  return r.changes;
}
