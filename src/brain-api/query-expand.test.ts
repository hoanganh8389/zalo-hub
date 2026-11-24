/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 06:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-Mb — query expansion for journal.find v2: the owner's three cases (doc 81 §10) + no-expansion
// cases from contracts/fixtures/s133/find-v2.expansion.v1.json; findArgs passes v2 through and stays byte-identical without it; the pack honours terms.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { s133Dir } from "../../contracts/checksum.js";
import { expandFindQuery, personOf } from "./query-expand.js";
import { setupTestEnv } from "../shared/test-env-setup.js";

setupTestEnv();
const { findArgs, findInPack } = await import("./find.js");

type Case = { question: string; expect: { expanded: boolean; match: "all" | "any"; kinds?: string[]; person?: string; terms_include: string[] } };
const FX = JSON.parse(readFileSync(path.join(s133Dir(), "find-v2.expansion.v1.json"), "utf8")) as { cases: Case[] };

describe("expandFindQuery (doc 81 §10, no planner)", () => {
  for (const c of FX.cases) {
    it(c.question, () => {
      const x = expandFindQuery(c.question);
      assert.equal(x.expanded, c.expect.expanded);
      assert.equal(x.match, c.expect.match);
      if (c.expect.kinds) assert.deepEqual(x.kinds, c.expect.kinds);
      assert.equal(x.person?.name, c.expect.person);
      for (const t of c.expect.terms_include) assert.ok(x.terms.includes(t), `${t} in ${JSON.stringify(x.terms)}`);
      assert.ok(x.terms.length <= 12 && x.terms.every((t) => t.length <= 60), "site schema caps");
    });
  }

  it("honorifics: 'anh' before a capitalised name is a person, 'ảnh' is a photo, lower-case words are not names", () => {
    assert.equal(personOf("gửi cho chị Lan Anh hôm qua"), "Lan Anh");
    assert.equal(personOf("ảnh về nhà trường"), "");
    assert.equal(personOf("anh ơi tìm giúp"), "");
    assert.equal(personOf("ông 0912345678"), "", "never a digit run");
    assert.equal(expandFindQuery("ảnh của anh Minh").person?.name, "Minh");
    assert.deepEqual(expandFindQuery("ảnh của anh Minh").kinds, ["common.photo", "media.image.output"]);
    const ascii = expandFindQuery("tim giup anh anh ve nha truong");
    assert.equal(ascii.match, "any", "typed without diacritics still hits the group");
    assert.ok(!ascii.terms.includes("anh"), "a pronoun is never a term (it would match everything under 'any')");
  });

  it("'thị trường' does not trigger the school group (bare members are not triggers)", () => {
    const x = expandFindQuery("giá thị trường");
    assert.equal(x.expanded, false);
    assert.ok(!x.terms.includes("trường học"));
  });
});

describe("findArgs v2 pass-through + pack", () => {
  it("absent v2 ⇒ the v1 args byte for byte; present ⇒ capped terms / person / has / match", () => {
    assert.deepEqual(findArgs({ text: "hợp đồng", limit: 5 }, undefined), { q: "hợp đồng", limit: 5 });
    const a = findArgs({ terms: Array.from({ length: 15 }, (_, i) => `cụm ${i} ${"x".repeat(70)}`), match: "any", person: { name: " Phương Nam " }, has: ["ocr", "ocr", "about"], source_uuid: "not-a-uuid", limit: 10 }, undefined);
    assert.equal((a.terms as string[]).length, 12);
    assert.ok((a.terms as string[]).every((t) => t.length <= 60));
    assert.equal(a.match, "any");
    assert.deepEqual(a.person, { name: "Phương Nam" });
    assert.deepEqual(a.has, ["ocr", "about"]);
    assert.equal(a.source_uuid, undefined, "a malformed uuid is not sent (the site schema would refuse the call)");
    assert.equal(a.q, undefined);
  });

  it("the pack (site unreachable) matches terms any / all on folded title + summary — never 'every row'", () => {
    const items = [
      { row: "doc", entry_id: 1, code: "TL-1", kind: "common.photo", title: "Ảnh khai giảng", doc_date: "2026-09-05", summary: "", state: "captured" },
      { row: "doc", entry_id: 2, code: "TL-2", kind: "common.document", title: "Hợp đồng thuê kho", doc_date: "2026-10-01", summary: "Công ty A", state: "captured" },
    ] as unknown as Parameters<typeof findInPack>[0];
    assert.deepEqual(findInPack(items, { terms: ["khai giang", "lớp học"], match: "any" }).items.map((r) => r.ref_code), ["TL-1"]);
    assert.deepEqual(findInPack(items, { terms: ["hợp đồng", "kho"], match: "all" }).items.map((r) => r.ref_code), ["TL-2"]);
    assert.equal(findInPack(items, { terms: ["du lịch"], match: "any" }).total, 0);
  });
});
