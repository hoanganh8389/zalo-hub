import { getDb, nowIso } from "../db/index.js";
import { intParam, likeParam } from "../db/sql.js";
import { getTuning } from "../config/runtime-tuning-settings.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";

export type MemoryFact = {
  id: number;
  accountId: string;
  subjectId: string;
  content: string;
  learnedInThreadId: string;
  learnedInGroup: boolean;
  createdAt: string;
};

export type KetQuaGhiNho =
  | { ghi: true; id: number }
  /** Đã có sẵn một fact y hệt - không ghi bản thứ hai */
  | { ghi: false; lyDo: "trung" };

/**
 * So khớp TRÙNG KHÍT (sau khi cắt khoảng trắng hai đầu), không chuẩn hóa gì
 * thêm. Học Hermes (`memory_tool.py`: `if content in entries` -> "Entry already
 * exists"). Cố ý không bỏ dấu hay hạ chữ thường để so: hai câu chỉ khác dấu
 * trong tiếng Việt thường là hai câu khác nghĩa, mà chặn nhầm ở đây nghĩa là
 * người dùng dặn một điều mới và bot im lặng không nhớ.
 */
export async function saveMemoryFact(params: {
  accountId: string;
  subjectId: string;
  content: string;
  learnedInThreadId: string;
  learnedInGroup: boolean;
}): Promise<KetQuaGhiNho> {
  const db = getDb();
  const noiDung = params.content.trim();
  const trung = await db.get<{ id: number }>(
    "SELECT id FROM memories WHERE account_id = ? AND subject_id = ? AND content = ? LIMIT 1",
    [params.accountId, params.subjectId, noiDung],
  );
  if (trung) return { ghi: false, lyDo: "trung" };

  const r = await db.run(
    `INSERT INTO memories (tenant_id, account_id, subject_id, content, learned_in_thread_id, learned_in_group, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantIdOf(params.accountId),
      params.accountId,
      params.subjectId,
      noiDung,
      params.learnedInThreadId,
      params.learnedInGroup ? 1 : 0,
      nowIso(),
    ],
  );
  // Giữ N fact mới nhất mỗi subject - cùng pattern prune của history-store
  const moc = await db.get<{ id: number }>(
    "SELECT id FROM memories WHERE account_id = ? AND subject_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?",
    [params.accountId, params.subjectId, getTuning("MEMORY_MAX_FACTS_PER_SUBJECT")],
  );
  if (moc) {
    await db.run("DELETE FROM memories WHERE account_id = ? AND subject_id = ? AND id <= ?", [
      params.accountId,
      params.subjectId,
      moc.id,
    ]);
  }
  return { ghi: true, id: r.lastInsertId };
}

// Quy tắc inject BẤT ĐỐI XỨNG (user đã chốt): private không bao giờ chảy ra public.
// - Chat riêng với A: mọi fact về A (kể cả học trong group - chuyện nói trước nhóm
//   không còn là bí mật) + fact về chính thread DM.
// - Group X, A đang nói: fact về group X + fact về A NHƯNG CHỈ fact học TRONG
//   ĐÚNG GROUP X. Fact học ở DM tuyệt đối không xuất hiện trong prompt ở group,
//   và fact học ở group KHÁC cũng không xuất hiện ở group này.
export type MemoryContext = { subjectId: string; content: string }[];

export async function getMemoriesForContext(params: {
  accountId: string;
  threadId: string;
  senderId: string;
  isGroup: boolean;
}): Promise<MemoryContext> {
  type Row = { id: number; subject_id: string; content: string; created_at: string };
  const rows = params.isGroup
    ? await getDb().all<Row>(
        `SELECT id, subject_id, content, created_at FROM memories
         WHERE account_id = ?
           AND (subject_id = ? OR (subject_id = ? AND learned_in_group = 1 AND learned_in_thread_id = ?))
         ORDER BY id`,
        [params.accountId, params.threadId, params.senderId, params.threadId],
      )
    : await getDb().all<Row>(
        `SELECT id, subject_id, content, created_at FROM memories
         WHERE account_id = ? AND (subject_id = ? OR subject_id = ?)
         ORDER BY id`,
        [params.accountId, params.senderId, params.threadId],
      );

  // DM: senderId và threadId trùng nhau -> dedupe theo id
  const seen = new Set<number>();
  return rows
    .filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)))
    .map((r) => ({ subjectId: r.subject_id, content: r.content }));
}

// ===== Cho dashboard / brain: xem + xóa fact =====

type FactRow = {
  id: number;
  account_id: string;
  subject_id: string;
  content: string;
  learned_in_thread_id: string;
  learned_in_group: number;
  created_at: string;
};

const toFact = (r: FactRow): MemoryFact => ({
  id: Number(r.id),
  accountId: r.account_id,
  subjectId: r.subject_id,
  content: r.content,
  learnedInThreadId: r.learned_in_thread_id,
  learnedInGroup: r.learned_in_group === 1,
  createdAt: r.created_at,
});

/** accountId bỏ trống = mọi account */
export async function listMemories(params: {
  accountId?: string;
  query?: string;
  limit?: number;
  offset?: number;
}): Promise<MemoryFact[]> {
  const acc = params.accountId ?? "";
  const like = likeParam(params.query);
  const rows = await getDb().all<FactRow>(
    `SELECT id, account_id, subject_id, content, learned_in_thread_id, learned_in_group, created_at
     FROM memories WHERE (? = '' OR account_id = ?) AND (subject_id LIKE ? OR content LIKE ?)
     ORDER BY id DESC LIMIT ? OFFSET ?`,
    [acc, acc, like, like, intParam(params.limit, 50), intParam(params.offset, 0)],
  );
  return rows.map(toFact);
}

/** Toàn bộ fact của 1 account, KHÔNG phân trang - dùng cho Export, không phải màn Memory */
export async function listAllMemoriesForAccount(accountId: string): Promise<MemoryFact[]> {
  const rows = await getDb().all<FactRow>(
    `SELECT id, account_id, subject_id, content, learned_in_thread_id, learned_in_group, created_at
     FROM memories WHERE account_id = ? ORDER BY id`,
    [accountId],
  );
  return rows.map(toFact);
}

export async function deleteMemoryFact(accountId: string, id: number): Promise<boolean> {
  const r = await getDb().run("DELETE FROM memories WHERE account_id = ? AND id = ?", [accountId, id]);
  return r.changes > 0;
}
