/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 02:12 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B10 — ca 02:07: file vừa gửi ⇒ TL-7215, pack trước, site sau; file bot tạo / quá 30 phút ⇒ không
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findWordsOf, focusDocLine, focusDocument, latestSentDoc, matchRegisterRow, normDocName } from "./focus-doc.js";
import type { FindResult } from "./types.js";

const NAME = "Rieng-tu-hop-dong-thanh-toan-tour-phuong-nam_-_v2_sửa_20261018-1910.docx";
const NOW = Date.parse("2026-10-23T19:07:30Z");
const ok = (items: { ref_code: string; title: string }[]): FindResult => ({ ok: true, items, total: items.length, source: "pack", as_of: null, door: "ready", ms: 1 });

describe("focus document (S131-B10)", () => {
  it("normalises names: extension, accents, punctuation", () => {
    assert.equal(normDocName(NAME), "rieng tu hop dong thanh toan tour phuong nam v2 sua 20261018 1910");
    assert.equal(findWordsOf(NAME), "Rieng hop dong thanh toan");
  });

  it("latest file the person sent within 30 minutes; generated files and old files never", () => {
    const docs = [
      { fileName: "old.pdf", savedAt: NOW - 40 * 60_000 },
      { fileName: "bao-cao.xlsx", savedAt: NOW - 60_000, generated: true },
      { fileName: NAME, savedAt: NOW - 30_000 },
      { fileName: "earlier.docx", savedAt: NOW - 5 * 60_000 },
    ];
    assert.equal(latestSentDoc(docs, NOW)?.fileName, NAME);
    assert.equal(latestSentDoc([{ fileName: "old.pdf", savedAt: NOW - 40 * 60_000 }], NOW), null);
  });

  it("matches the register row by name; only TL- / JE- codes; loose containment needs ≥ 8 chars", () => {
    assert.deepEqual(matchRegisterRow(NAME, [{ ref_code: "JB-31", title: NAME }, { ref_code: "TL-7215", title: NAME }]), { code: "TL-7215", title: NAME });
    assert.deepEqual(matchRegisterRow("hop-dong.docx", [{ ref_code: "TL-9", title: "Hop dong" }]), { code: "TL-9", title: "Hop dong" });
    assert.equal(matchRegisterRow("a.pdf", [{ ref_code: "TL-1", title: "a b c d" }]), null);
    assert.equal(matchRegisterRow("bao-gia.pdf", [{ ref_code: "TL-2", title: "Hop dong thue kho" }]), null);
  });

  it("pack hit ⇒ no site call; pack miss ⇒ one site find; both miss ⇒ null", async () => {
    const docs = [{ fileName: NAME, savedAt: NOW - 30_000 }];
    const calls: (string | null)[] = [];
    const findPack = (async (scope: unknown) => {
      calls.push(scope ? "site" : "pack");
      return ok([{ ref_code: "TL-7215", title: NAME }]);
    }) as never;
    const a = await focusDocument(docs, { tenantId: 1, accountId: "100001", userHash: "a".repeat(64) }, { keyId: 1 } as never, { find: findPack, now: () => NOW });
    assert.deepEqual([a?.code, a?.source, calls.join(",")], ["TL-7215", "pack", "pack"]);

    calls.length = 0;
    const findSite = (async (scope: unknown) => {
      calls.push(scope ? "site" : "pack");
      return scope ? ok([{ ref_code: "TL-7215", title: NAME }]) : ok([]);
    }) as never;
    const b = await focusDocument(docs, { tenantId: 1, accountId: "100001", userHash: "a".repeat(64) }, { keyId: 1 } as never, { find: findSite, now: () => NOW });
    assert.deepEqual([b?.code, b?.source, calls.join(",")], ["TL-7215", "site", "pack,site"]);

    const c = await focusDocument(docs, {}, null, { find: (async () => ok([])) as never, now: () => NOW });
    assert.equal(c, null);
  });

  it("the prompt line names the code and forbids asking for it", () => {
    const line = focusDocLine({ code: "TL-7215", title: NAME, fileName: NAME, savedAt: NOW, source: "pack" });
    assert.ok(line.includes("TL-7215") && line.includes("02:07") && line.includes("KHÔNG hỏi người dùng mã"));
  });
});
