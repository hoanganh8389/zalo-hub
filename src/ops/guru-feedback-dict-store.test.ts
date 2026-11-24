/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-28 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL4 — bộ sửa từ điển khen / chê: kiểm chặt (bản đóng gói đi một vòng vẫn hợp lệ), đếm thêm / bớt,
// ghi NGUYÊN TỬ (tệp tạm cùng thư mục ⇒ rename), thư mục DATA_DIR tạm riêng.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

const dataDir = setupTestEnv();
const S = await import("./guru-feedback-dict-store.js");
const D = await import("./guru-feedback-detect.js");
const db = await import("../db/index.js");
after(async () => {
  await db.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("validateGuruDict / dictDiff (thuần)", () => {
  it("bản đóng gói đi một vòng (đúng hình dạng bộ đọc) vẫn hợp lệ, không mất cụm nào", () => {
    const v = S.validateGuruDict(JSON.parse(JSON.stringify(D.BUNDLED_DICT)));
    assert.equal(v.ok, true, JSON.stringify(v));
    if (!v.ok) return;
    assert.equal(v.dict.terms.length, D.BUNDLED_DICT.terms.length);
    assert.deepEqual(S.dictDiff(D.BUNDLED_DICT, v.dict), { added: 0, removed: 0 });
  });
  it("cleanDictString: NFC + gộp khoảng trắng; mã lỗi rõ ràng", () => {
    assert.deepEqual(S.cleanDictString("  cảm   ơn "), { ok: true, value: "cảm ơn" });
    assert.deepEqual(S.cleanDictString("cám"), { ok: true, value: "cám" });
    assert.equal((S.cleanDictString("a|b") as { code: string }).code, "regex_char");
    assert.equal((S.cleanDictString("a\tb") as { code: string }).code, "control_char");
    assert.equal((S.cleanDictString("   ") as { code: string }).code, "empty");
    assert.equal((S.cleanDictString("x".repeat(41)) as { code: string }).code, "too_long");
    assert.deepEqual(S.cleanDictString("👍"), { ok: true, value: "👍" });
    assert.deepEqual(S.cleanDictString("/-strong"), { ok: true, value: "/-strong" });
  });
  it("thiếu negations / max_chars ⇒ của bản đóng gói; cụm trùng chỉ giữ một", () => {
    const v = S.validateGuruDict({ terms: [{ id: "c_te", kind: "complaint", accented: ["tệ", "Tệ", "tệ"] }] });
    assert.ok(v.ok);
    if (!v.ok) return;
    assert.deepEqual(v.dict.terms[0]!.accented, ["tệ"]);
    assert.equal(v.dict.max_chars, D.BUNDLED_DICT.max_chars);
    assert.deepEqual(v.dict.negations, D.BUNDLED_DICT.negations);
  });
  it("dictDiff đếm mục thêm / bớt", () => {
    const a = { terms: [{ id: "p_a", kind: "praise" as const, phrases: ["x y", "z w"] }] };
    const b = { terms: [{ id: "p_a", kind: "praise" as const, phrases: ["x y", "q r", "s t"] }], negations: ["khong"] };
    assert.deepEqual(S.dictDiff(a, b), { added: 3, removed: 1 });
  });
});

describe("writeFileAtomic", () => {
  it("ghi tệp tạm cùng thư mục rồi rename đè; không sót tệp tạm", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gf-dict-"));
    const file = path.join(dir, "guru-feedback-dict.json");
    fs.writeFileSync(file, "cũ");
    const calls: [string, string][] = [];
    const orig = fs.renameSync;
    fs.renameSync = ((a: fs.PathLike, b: fs.PathLike) => {
      calls.push([String(a), String(b)]);
      return orig(a, b);
    }) as typeof fs.renameSync;
    try {
      S.writeFileAtomic(file, "mới");
    } finally {
      fs.renameSync = orig;
    }
    assert.equal(calls.length, 1);
    assert.equal(path.dirname(calls[0]![0]), dir);
    assert.match(path.basename(calls[0]![0]), /^guru-feedback-dict\.json\.\d+\.[0-9a-f]{8}\.tmp$/);
    assert.equal(calls[0]![1], file);
    assert.equal(fs.readFileSync(file, "utf8"), "mới");
    assert.deepEqual(fs.readdirSync(dir), ["guru-feedback-dict.json"]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  it("saveGuruDict vào thư mục riêng: bộ đọc của thư mục đó thấy bản sửa", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gf-dict-"));
    const r = await S.saveGuruDict({ terms: [{ id: "p_a", kind: "praise", phrases: ["dinh cao"] }] }, "tester!!", dir);
    assert.ok(r.ok);
    const e = S.effectiveGuruDict(dir);
    assert.equal(e.source, "data_dir");
    assert.equal(e.dict.terms.length, 1);
    const row = await db.getDb().get<{ actor: string; detail: string }>("SELECT actor, detail FROM audit_log WHERE action = 'guru.dict.updated' ORDER BY id DESC LIMIT 1");
    assert.equal(row?.actor, "tester");
    assert.equal(JSON.parse(row!.detail).by, "tester");
    const z = await S.resetGuruDict("tester", dir);
    assert.equal(z.removed_override, true);
    assert.equal(S.effectiveGuruDict(dir).source, "builtin");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
