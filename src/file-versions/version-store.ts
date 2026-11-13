/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-18 04:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §13 (R-FILE-VERSION v1, FV-3) — sổ phiên bản BỀN của mọi file cell tạo (hợp đồng trước, mọi file sau).

/**
 * Hợp đồng `file-version@1` (nội bộ cell, `contracts/fixtures/file-version/`). Một "họ" (family) = một tài liệu qua các lần sửa:
 *   data/file-versions/<account>/<family>.json      { contract, family, root, ext, thread, created_at, updated_at, versions[] }
 *   data/file-versions/<account>/by-sha/<sha>.json  { family, v }   — nhận ra file theo BYTE (đổi tên vẫn nhận; sửa tay trong Word ⇒ byte khác ⇒ họ mới / hỏi chủ)
 * Mỗi phiên bản ghi: yêu cầu nguyên văn của chủ, cái MỚI (đổi từ → sang, đoạn thêm), cái BỎ, cái GIỮ, ghi chú (số do trợ lý tính, câu chưa sửa được…),
 * nguồn (chủ gửi / luồng cell / tool), đã gửi cho ai. Không UID, không SĐT, không đường dẫn. Hỏng ghi thì chỉ mất lịch sử, KHÔNG làm hỏng việc soạn/gửi.
 * Trên site, mỗi phiên bản là MỘT dòng sổ (journal) có ghi chú phiên bản (`cell-output@1.1.0` field `version`) — sổ web là nơi không bao giờ xoá.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const FILE_VERSION_CONTRACT = "file-version@1.0.0";
export const MAX_VERSIONS = 50;

export type VersionChange = { label: string; from: string; to: string };
/** `owner_edit` [2026-10-18 06:16 PM Johnny Chu - Chu Hoàng Anh] v1.1 FV-11: chủ tự sửa ngoài trợ lý (Word) rồi gửi lại, đã xác nhận là bản kế tiếp */
export type VersionOrigin = "owner_upload" | "cell_flow" | "tool" | "owner_edit";
export type VersionEntry = {
  v: number;
  parent_v: number | null;
  file_name: string;
  sha: string;
  at: string;
  origin: VersionOrigin;
  /** lời yêu cầu sửa của chủ, nguyên văn (≤ 500) */
  request: string;
  /** cái MỚI: đổi từ → sang (trường, câu điều khoản) */
  changed: VersionChange[];
  /** đoạn / điều khoản thêm mới */
  added: string[];
  /** đoạn bị bỏ */
  removed: string[];
  /** cái GIỮ (một câu tóm) */
  kept: string;
  /** ghi chú: số do trợ lý tính cần kiểm, câu chưa sửa được, lưu ý pháp lý… */
  notes: string[];
  sent_to: { name: string; at: string }[];
  /** [2026-10-19 11:43 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W4 (R-FILE-VERSION FV-13) — nguyên liệu của bản làm từ dữ liệu nhóm: dấu vân tay, khoảng tin đã đọc, ai yêu cầu (nhãn + bậc) */
  workpack?: VersionWorkpack;
};
export type VersionWorkpack = {
  hash: string;
  coverage: { msg_from: string; msg_to: string; pages: number; has_more: boolean };
  requested_by: { label: string; tier: 1 | 2 };
  facts: number;
};
/** PHASE-0.124 W4 (FV-12) — họ phiên bản thuộc MỘT nhóm Zalo: chỉ chủ + người được giao của nhóm đó sửa */
export type VersionGroup = { gid: string; ref: string; name: string };
export type FamilyRecord = {
  contract: typeof FILE_VERSION_CONTRACT;
  family: string;
  root: string;
  ext: string;
  /** cuộc trò chuyện tạo ra họ này (account:thread) — để "lịch sử sửa" tìm đúng tài liệu đang làm */
  thread: string;
  created_at: string;
  updated_at: string;
  versions: VersionEntry[];
  /** PHASE-0.124 W4 (FV-12) — vắng ⇒ họ không thuộc nhóm nào (như trước) */
  group?: VersionGroup;
};
export type NewVersion = Omit<VersionEntry, "v" | "sent_to"> & { sent_to?: VersionEntry["sent_to"] };

export type VersionStore = {
  bySha(sha: string): { family: string; v: number } | null;
  read(family: string): FamilyRecord | null;
  /** họ mới nhất cập nhật trong cuộc trò chuyện này (≤ maxAgeMs) */
  latestInThread(thread: string, nowMs: number, maxAgeMs?: number): FamilyRecord | null;
  /** phiên bản mang đúng tên file này (mới nhất) */
  byName(fileName: string): { family: FamilyRecord; entry: VersionEntry } | null;
  /** họ cùng TÊN GỐC + đuôi trong cuộc trò chuyện (cập nhật gần nhất, ≤ maxAgeMs) — để nối bản kế tiếp / nhận ra file chủ sửa tay */
  findRoot(thread: string, root: string, ext: string, nowMs: number, maxAgeMs?: number): FamilyRecord | null;
  start(input: { root: string; ext: string; thread: string; first: NewVersion; group?: VersionGroup }): FamilyRecord | null;
  append(family: string, entry: NewVersion): VersionEntry | null;
  markSent(sha: string, name: string, at: string): void;
};

const seg = (s: string): string => s.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) || "x";
const clip = (s: string, n: number): string => s.replace(/\s+/g, " ").trim().slice(0, n);

/** chuẩn hoá một phiên bản trước khi ghi: cắt độ dài, giới hạn số dòng (sổ nhỏ, đọc lại nhanh) */
export function normalizeEntry(e: NewVersion, v: number): VersionEntry {
  return {
    v,
    parent_v: e.parent_v,
    file_name: clip(e.file_name, 200),
    sha: e.sha,
    at: e.at,
    origin: e.origin,
    request: clip(e.request, 500),
    changed: e.changed.slice(0, 20).map((c) => ({ label: clip(c.label, 80), from: clip(c.from, 240), to: clip(c.to, 400) })),
    added: e.added.slice(0, 10).map((x) => clip(x, 400)),
    removed: e.removed.slice(0, 10).map((x) => clip(x, 400)),
    kept: clip(e.kept, 300),
    notes: e.notes.slice(0, 10).map((x) => clip(x, 240)),
    sent_to: (e.sent_to ?? []).slice(0, 20),
    ...(e.workpack ? { workpack: { hash: clip(e.workpack.hash, 80), coverage: { ...e.workpack.coverage, msg_from: clip(e.workpack.coverage.msg_from, 32), msg_to: clip(e.workpack.coverage.msg_to, 32) }, requested_by: { label: clip(e.workpack.requested_by.label, 60), tier: e.workpack.requested_by.tier === 1 ? 1 : 2 }, facts: Math.max(0, Math.trunc(e.workpack.facts)) } } : {}),
  };
}

export function createVersionStore(dir: string): VersionStore {
  const famPath = (f: string): string => path.join(dir, `${seg(f)}.json`);
  const shaPath = (sha: string): string => path.join(dir, "by-sha", `${seg(sha)}.json`);
  const readJson = <T>(p: string): T | null => {
    try {
      return JSON.parse(fs.readFileSync(p, "utf8")) as T;
    } catch {
      return null;
    }
  };
  const write = (p: string, v: unknown): boolean => {
    try {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, JSON.stringify(v));
      return true;
    } catch {
      return false;
    }
  };
  const read = (family: string): FamilyRecord | null => {
    const r = readJson<FamilyRecord>(famPath(family));
    return r && r.family === family && Array.isArray(r.versions) ? r : null;
  };
  const all = (): FamilyRecord[] => {
    let names: string[] = [];
    try {
      names = fs.readdirSync(dir).filter((n) => n.startsWith("fv_") && n.endsWith(".json"));
    } catch {
      return [];
    }
    return names.map((n) => read(n.slice(0, -5))).filter((x): x is FamilyRecord => !!x);
  };
  const save = (rec: FamilyRecord): boolean => {
    if (!write(famPath(rec.family), rec)) return false;
    const last = rec.versions[rec.versions.length - 1];
    if (last) write(shaPath(last.sha), { family: rec.family, v: last.v });
    return true;
  };
  return {
    bySha: (sha) => readJson<{ family: string; v: number }>(shaPath(sha)),
    read,
    latestInThread(thread, nowMs, maxAgeMs = 7 * 24 * 3600_000) {
      const list = all().filter((r) => r.thread === thread && nowMs - Date.parse(r.updated_at) <= maxAgeMs);
      return list.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))[0] ?? null;
    },
    findRoot(thread, root, ext, nowMs, maxAgeMs = 7 * 24 * 3600_000) {
      const key = root.normalize("NFC").toLowerCase();
      const list = all().filter((r) => r.thread === thread && r.ext === ext && r.root.normalize("NFC").toLowerCase() === key && nowMs - Date.parse(r.updated_at) <= maxAgeMs);
      return list.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))[0] ?? null;
    },
    byName(fileName) {
      let best: { family: FamilyRecord; entry: VersionEntry } | null = null;
      for (const f of all()) for (const e of f.versions) if (e.file_name === fileName && (!best || Date.parse(e.at) > Date.parse(best.entry.at))) best = { family: f, entry: e };
      return best;
    },
    start({ root, ext, thread, first, group }) {
      const family = `fv_${crypto.randomBytes(6).toString("hex")}`;
      const entry = normalizeEntry({ ...first, parent_v: null }, 1);
      const rec: FamilyRecord = { contract: FILE_VERSION_CONTRACT, family, root: clip(root, 200), ext, thread, created_at: entry.at, updated_at: entry.at, versions: [entry], ...(group ? { group: { gid: clip(group.gid, 30), ref: clip(group.ref, 20), name: clip(group.name, 120) } } : {}) };
      return save(rec) ? rec : null;
    },
    append(family, e) {
      const rec = read(family);
      if (!rec) return null;
      const last = rec.versions[rec.versions.length - 1];
      const entry = normalizeEntry({ ...e, parent_v: e.parent_v ?? last?.v ?? null }, (last?.v ?? 0) + 1);
      rec.versions = [...rec.versions, entry].slice(-MAX_VERSIONS);
      rec.updated_at = entry.at;
      return save(rec) ? entry : null;
    },
    markSent(sha, name, at) {
      const hit = readJson<{ family: string; v: number }>(shaPath(sha));
      const rec = hit ? read(hit.family) : null;
      const e = rec?.versions.find((x) => x.v === hit!.v);
      if (!rec || !e) return;
      e.sent_to = [...e.sent_to, { name: clip(name, 80), at }].slice(-20);
      save(rec);
    },
  };
}
