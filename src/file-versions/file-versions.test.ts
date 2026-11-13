import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { parseVersionCommand } from "./version-commands.js";
import { rootOf, versionedName } from "./version-name.js";
import { recordDelivered, shaOf } from "./version-record.js";
import { createVersionStore, FILE_VERSION_CONTRACT } from "./version-store.js";
import { diffParagraphs, historyBlock, historyListCopy, KEEP_PRIOR_EDITS_RULE, versionNote } from "./version-text.js";

// [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §13 — R-FILE-VERSION v1 (file-version@1)
const TZ = "Asia/Ho_Chi_Minh";
const AT = new Date("2026-10-18T09:24:00Z"); // 16:24 giờ VN
const tmp = (): string => fs.mkdtempSync(path.join(os.tmpdir(), "fv-"));
const buf = (s: string): Buffer => Buffer.from(s, "utf8");

describe("file-version — tên theo phiên bản (FV-2)", () => {
  it("N1 v1 keeps the name; v≥2 adds '- v<n> sửa <yyyymmdd-HHmm>'; an old tail (any style) is replaced, never chained", () => {
    assert.equal(versionedName("hop-dong-tour.docx", 1, AT, TZ), "hop-dong-tour.docx");
    assert.equal(versionedName("hop-dong-tour.docx", 2, AT, TZ), "hop-dong-tour - v2 sửa 20261018-1624.docx");
    assert.equal(versionedName("hop-dong-tour - v2 sửa 20261018-1624.docx", 3, AT, TZ), "hop-dong-tour - v3 sửa 20261018-1624.docx");
    assert.equal(versionedName("hop-dong-tour - sửa 20261018.docx", 3, AT, TZ), "hop-dong-tour - v3 sửa 20261018-1624.docx");
    assert.deepEqual(rootOf("Báo cáo thu chi - v4 sửa 20261018-0910.xlsx"), { root: "Báo cáo thu chi", ext: "xlsx" });
  });
});

describe("file-version — sổ phiên bản (FV-3)", () => {
  it("S1 start → append → bySha/byName/latestInThread; markSent; survives a new store object (durable)", () => {
    const dir = tmp();
    const s = createVersionStore(dir);
    const fam = s.start({ root: "hop-dong-tour", ext: "docx", thread: "a:t", first: { parent_v: null, file_name: "hop-dong-tour.docx", sha: "s1", at: AT.toISOString(), origin: "owner_upload", request: "bản gốc", changed: [], added: [], removed: [], kept: "bản gốc", notes: [] } })!;
    assert.equal(fam.contract, FILE_VERSION_CONTRACT);
    const v2 = s.append(fam.family, { parent_v: 1, file_name: "hop-dong-tour - v2 sửa 20261018-1624.docx", sha: "s2", at: AT.toISOString(), origin: "cell_flow", request: "đặt cọc 30%", changed: [{ label: "Điều khoản", from: "thanh toán theo tiến độ", to: "đặt cọc trước 30%" }], added: [], removed: [], kept: "giữ nguyên bên A, bên B", notes: ["Số 45.600.936 do trợ lý tính"] })!;
    assert.equal(v2.v, 2);
    s.markSent("s2", "Anh Truyền", AT.toISOString());
    const again = createVersionStore(dir);
    assert.deepEqual(again.bySha("s2"), { family: fam.family, v: 2 });
    assert.equal(again.byName("hop-dong-tour - v2 sửa 20261018-1624.docx")!.entry.v, 2);
    assert.equal(again.latestInThread("a:t", AT.getTime())!.versions.length, 2);
    assert.equal(again.read(fam.family)!.versions[1]!.sent_to[0]!.name, "Anh Truyền");
    assert.equal(again.latestInThread("other:thread", AT.getTime()), null);
  });

  it("S2 recordDelivered: same bytes ⇒ no new version; same root in the thread ⇒ next version (unreadable ⇒ plain note); other root ⇒ new family", async () => {
    const s = createVersionStore(tmp());
    const base = { store: s, thread: "a:t", at: AT, origin: "tool" as const, request: "lập báo cáo" };
    const v1 = (await recordDelivered({ ...base, fileName: "bao-cao.xlsx", data: buf("A") }))!;
    assert.equal(v1.v, 1);
    assert.equal((await recordDelivered({ ...base, fileName: "bao-cao.xlsx", data: buf("A") }))!.v, 1, "cùng byte ⇒ cùng bản");
    const v2 = (await recordDelivered({ ...base, fileName: "bao-cao.xlsx", data: buf("B"), request: "thêm cột tháng" }))!;
    assert.equal(v2.v, 2);
    assert.equal(v2.parent_v, 1);
    assert.match(v2.kept, /tạo lại từ v1/);
    const other = (await recordDelivered({ ...base, fileName: "khac.pdf", data: buf("C") }))!;
    assert.equal(other.v, 1);
    assert.equal(s.bySha(shaOf(buf("B")))!.v, 2);
  });
});

describe("file-version — chữ gửi model và chủ (FV-4/FV-5/FV-7)", () => {
  it("T1 the history block lists v1 → vn (newest last) with what changed + the keep-prior-edits rule; the note is one line; the list copy offers the commands", () => {
    const s = createVersionStore(tmp());
    const fam = s.start({ root: "HĐ tour", ext: "docx", thread: "a:t", first: { parent_v: null, file_name: "HĐ tour.docx", sha: "x1", at: AT.toISOString(), origin: "owner_upload", request: "bản gốc", changed: [], added: [], removed: [], kept: "bản gốc", notes: [] } })!;
    s.append(fam.family, { parent_v: 1, file_name: "HĐ tour - v2 sửa 20261018-1624.docx", sha: "x2", at: AT.toISOString(), origin: "cell_flow", request: "sang đặt cọc 30%", changed: [{ label: "Điều khoản", from: "theo tiến độ", to: "đặt cọc 30%" }], added: ["Phạt chậm 0,05%/ngày"], removed: [], kept: "", notes: [] });
    const f = s.read(fam.family)!;
    const h = historyBlock(f, TZ);
    assert.ok(h.indexOf("v1") < h.indexOf("v2"));
    assert.match(h, /«theo tiến độ» → «đặt cọc 30%»/);
    assert.match(h, /đã thêm: «Phạt chậm/);
    assert.ok(h.endsWith(KEEP_PRIOR_EDITS_RULE));
    assert.doesNotMatch(versionNote(f.versions[1]!, TZ), /\n/);
    assert.match(historyListCopy(f, TZ), /gửi bản v2/);
  });
  it("T2 a long history keeps v1 and the newest versions and says how many were skipped", () => {
    const s = createVersionStore(tmp());
    const fam = s.start({ root: "F", ext: "docx", thread: "a:t", first: { parent_v: null, file_name: "F.docx", sha: "y0", at: AT.toISOString(), origin: "tool", request: "", changed: [], added: [], removed: [], kept: "", notes: [] } })!;
    for (let i = 1; i <= 30; i++) s.append(fam.family, { parent_v: null, file_name: `F - v${i + 1}.docx`, sha: `y${i}`, at: AT.toISOString(), origin: "tool", request: `yêu cầu số ${i} `.repeat(8), changed: [], added: [], removed: [], kept: "", notes: [] });
    const h = historyBlock(s.read(fam.family)!, TZ, 1500);
    assert.match(h, /- v1 /);
    assert.match(h, /v31/);
    assert.match(h, /bản giữa đã lược/);
  });
  it("T3 paragraph diff: added / removed / kept count", () => {
    assert.deepEqual(diffParagraphs(["A", "B", "C"], ["A", "C", "D"]), { added: ["D"], removed: ["B"], kept: 2 });
  });
});

describe("file-version — fixture hợp đồng (contracts/fixtures/fv)", () => {
  const fx = (n: string): Record<string, unknown> => JSON.parse(fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..", "..", "contracts", "fixtures", "fv", n), "utf8")) as Record<string, unknown>;
  it("X1 the family fixture is what the store writes: same keys, versions chained, names follow FV-2, the store reads it back", () => {
    const f = fx("family.contract-revise.json") as { record: { family: string; versions: { v: number; parent_v: number | null; file_name: string }[] }; by_sha: Record<string, { family: string; v: number }> };
    const dir = tmp();
    fs.writeFileSync(path.join(dir, `${f.record.family}.json`), JSON.stringify(f.record));
    fs.mkdirSync(path.join(dir, "by-sha"));
    for (const [sha, v] of Object.entries(f.by_sha)) fs.writeFileSync(path.join(dir, "by-sha", `${sha}.json`), JSON.stringify(v));
    const s = createVersionStore(dir);
    const rec = s.read(f.record.family)!;
    assert.equal(rec.contract, FILE_VERSION_CONTRACT);
    assert.deepEqual(rec.versions.map((v) => [v.v, v.parent_v]), [[1, null], [2, 1], [3, 2]]);
    for (const v of rec.versions.slice(1)) assert.equal(v.file_name, versionedName(rec.versions[0]!.file_name, v.v, new Date(v.at), TZ));
    assert.deepEqual(Object.keys(rec.versions[0]!).sort(), ["added", "at", "changed", "file_name", "kept", "notes", "origin", "parent_v", "removed", "request", "sent_to", "sha", "v"]);
    assert.equal(s.bySha(Object.keys(f.by_sha)[0]!)!.v, 3);
    assert.match(historyBlock(rec, TZ), /v3 .*16\/11\/2026/);
  });
  it("X2 the cell-output 1.1.0 fixture carries the same version shape the recorder builds", () => {
    const f = fx("cell-output.versioned.json") as { output: { contract: string; version: Record<string, unknown> } };
    assert.equal(f.output.contract, "cell-output@1.1.0");
    assert.deepEqual(Object.keys(f.output.version).sort(), ["at", "family", "note", "parent_v", "v"]);
    assert.match(String(f.output.version.family), /^fv_[a-f0-9]{12}$/);
  });
});

describe("file-version — lệnh của chủ (FV-8)", () => {
  it("C1 list / send / base are whole commands; ordinary sentences are not", () => {
    assert.deepEqual(parseVersionCommand("lịch sử sửa"), { kind: "list" });
    assert.deepEqual(parseVersionCommand("xem các phiên bản của hợp đồng này"), { kind: "list" });
    assert.deepEqual(parseVersionCommand("gửi lại bản v2"), { kind: "send", v: 2 });
    assert.deepEqual(parseVersionCommand("gửi bản 3 cho anh xem"), { kind: "send", v: 3 });
    assert.deepEqual(parseVersionCommand("sửa từ bản v2, đổi ngày ký sang 25/10"), { kind: "base", v: 2, rest: "đổi ngày ký sang 25/10" });
    assert.deepEqual(parseVersionCommand("quay lại bản v1"), { kind: "base", v: 1, rest: "" });
    for (const t of ["gửi bản hợp đồng cho anh Truyền", "bản này ổn rồi", "soạn hợp đồng mới"]) assert.equal(parseVersionCommand(t), undefined, t);
  });
});
