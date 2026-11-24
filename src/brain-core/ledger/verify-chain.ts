/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 01:54 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B9 — kiểm chuỗi băm sổ cái của một tenant (T107-11)
//
// Tính lại băm từng hàng từ CỘT (không tin `row_hash` đã lưu) và so với `prev_hash` / `row_hash` đã lưu, theo lô 5.000 hàng,
// chỉ SELECT (không khoá bảng). Mỏ neo của hàng đầu khoảng: seq 1 ⇒ genesis; còn lại ⇒ băm của hàng seq-1, hoặc `last_hash`
// của ngày chốt có `last_seq = seq-1` khi các ngày cũ đã xoá theo hạn 400 ngày (B15, D107-21).
// `first_bad_seq` = seq đầu tiên sai: thiếu seq (hàng bị xoá tay), prev_hash lệch, hay băm tính lại khác băm lưu (hàng bị sửa).
import { getDb } from "../../db/index.js";
import { canonicalOf, GENESIS_HASH, rowHash, type LedgerDbRow } from "./ledger-math.js";
import { LEDGER_COLUMNS } from "./ledger-store.js";

export const VERIFY_BATCH = 5_000;

export type VerifyResult = {
  ok: boolean;
  tenant_id: number;
  from_seq: number | null;
  to_seq: number | null;
  checked: number;
  first_bad_seq: number | null;
  reason: "seq_gap" | "prev_hash" | "row_hash" | "anchor_missing" | "head_mismatch" | null;
  anchor: "genesis" | "row" | "close" | "none";
};

export async function verifyChain(tenantId: number, fromSeq?: number | null, toSeq?: number | null): Promise<VerifyResult> {
  const db = getDb();
  const span = await db.get<{ lo: number | null; hi: number | null }>("SELECT MIN(seq) AS lo, MAX(seq) AS hi FROM token_ledger WHERE tenant_id = ?", [tenantId]);
  const base: VerifyResult = { ok: true, tenant_id: tenantId, from_seq: null, to_seq: null, checked: 0, first_bad_seq: null, reason: null, anchor: "none" };
  if (span?.lo === null || span?.lo === undefined) return base;
  const from = Math.max(Number(span.lo), Math.trunc(fromSeq ?? Number(span.lo)));
  const to = Math.min(Number(span.hi), Math.trunc(toSeq ?? Number(span.hi)));
  if (to < from) return { ...base, from_seq: from, to_seq: to };
  const out: VerifyResult = { ...base, from_seq: from, to_seq: to };

  let prev: string;
  if (from <= 1) {
    prev = GENESIS_HASH;
    out.anchor = "genesis";
  } else {
    const r = await db.get<{ row_hash: string }>("SELECT row_hash FROM token_ledger WHERE tenant_id = ? AND seq = ?", [tenantId, from - 1]);
    const c = r ? null : await db.get<{ last_hash: string }>("SELECT last_hash FROM token_ledger_closes WHERE tenant_id = ? AND last_seq = ? ORDER BY day DESC LIMIT 1", [tenantId, from - 1]);
    if (r) {
      prev = r.row_hash;
      out.anchor = "row";
    } else if (c) {
      prev = c.last_hash;
      out.anchor = "close";
    } else {
      return { ...out, ok: false, first_bad_seq: from, reason: "anchor_missing" };
    }
  }

  let expect = from;
  while (expect <= to) {
    const rows = await db.all<LedgerDbRow>(`SELECT ${LEDGER_COLUMNS} FROM token_ledger WHERE tenant_id = ? AND seq >= ? AND seq <= ? ORDER BY seq ASC LIMIT ${VERIFY_BATCH}`, [tenantId, expect, to]);
    if (rows.length === 0) return { ...out, ok: false, first_bad_seq: expect, reason: "seq_gap" };
    for (const r of rows) {
      const seq = Number(r.seq);
      if (seq !== expect) return { ...out, ok: false, first_bad_seq: expect, reason: "seq_gap" };
      if (r.prev_hash !== prev) return { ...out, ok: false, first_bad_seq: seq, reason: "prev_hash" };
      if (rowHash(prev, canonicalOf(r)) !== r.row_hash) return { ...out, ok: false, first_bad_seq: seq, reason: "row_hash" };
      prev = r.row_hash;
      out.checked++;
      expect++;
    }
  }
  // Đầu sổ phải trỏ đúng hàng cuối khi kiểm tới cuối sổ (chặn trường hợp xoá tay hàng cuối cùng)
  if (to === Number(span.hi)) {
    const head = await db.get<{ last_seq: number; last_hash: string }>("SELECT last_seq, last_hash FROM token_ledger_heads WHERE tenant_id = ?", [tenantId]);
    if (head && (Number(head.last_seq) !== to || head.last_hash !== prev)) return { ...out, ok: false, first_bad_seq: Math.min(Number(head.last_seq), to + 1), reason: "head_mismatch" };
  }
  return out;
}
