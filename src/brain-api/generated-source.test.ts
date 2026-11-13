/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 Johnny Chu - Chu Hoàng Anh] PHASE-0.134 D134-14 (S134-T8) — readable copy of an assistant-made file from its own content:
// the Markdown builders (pure) and remember ⇒ bind ⇒ flush (journal.find {output_id} ⇒ TL- ⇒ vault.materialize + meta.set), with every site call faked.
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { blocksMarkdown, READABLE_MAX_CHARS, sheetsMarkdown, slidesMarkdown, tableMarkdown, textMarkdown } from "../documents/readable-markdown.js";
import { _genSourceState, _resetGenSource, bindGeneratedSource, flushGeneratedSources, GEN_FIRST_TRY_MS, GEN_PENDING_TTL_MS, rememberGeneratedSource, sourceAbout } from "./generated-source.js";

const OUT = "co_" + "a".repeat(24);
const scope = { tenantId: 7, accountId: "acc1", ownerHash: "h1" };
const LISTED = ["journal.find", "journal.meta.set", "vault.materialize"].map((name) => ({ name }));
const result = (data: Record<string, unknown>) => ({ ok: true as const, result: { content: [{ type: "text", text: JSON.stringify({ ok: true, data }) }], structuredContent: { ok: true, data } } });

describe("readable Markdown of a built file (pure)", () => {
  it("docx / pdf blocks: title, heading levels under it, paragraph, bullets, table, two columns", () => {
    const md = blocksMarkdown("Báo giá", [
      { type: "heading", text: "Phạm vi", level: 1 },
      { type: "paragraph", text: "Giá **đã gồm** VAT." },
      { type: "bullets", items: ["Lắp đặt", "Bảo hành 12 tháng"] },
      { type: "table", headers: ["Hạng mục", "Giá"], rows: [["Máy | A", "1.000.000"]] },
      { type: "two_columns", left: ["Bên A"], right: ["Bên B", "Ký"] },
    ] as never);
    assert.match(md, /^# Báo giá\n\n## Phạm vi\n\nGiá \*\*đã gồm\*\* VAT\.\n\n- Lắp đặt\n- Bảo hành 12 tháng/);
    assert.match(md, /\| Máy \\\| A \| 1\.000\.000 \|/, "a | inside a cell is escaped");
    assert.match(md, /\| Bên A \| Bên B \|\n\|  \| Ký \|/);
  });
  it("xlsx sheets, pptx slides, csv table, plain text", () => {
    const xs = sheetsMarkdown([{ name: "S1", title: "Tổng quan", subtitle: "Q3", headers: ["A", "B"], rows: [["x", 2], ["y"]], note: "Nguồn: kế toán" }] as never);
    assert.equal(xs, "## Tổng quan\n\n_Q3_\n\n| A | B |\n| --- | --- |\n| x | 2 |\n| y |  |\n\n> Nguồn: kế toán");
    const ss = slidesMarkdown([{ type: "title", title: "Kế hoạch", subtitle: "2027" }, { type: "bullets", heading: "Mục tiêu", items: ["Tăng 20%"] }] as never);
    assert.equal(ss, "# Kế hoạch\n\n2027\n\n## 2. Mục tiêu\n\n- Tăng 20%");
    assert.equal(tableMarkdown(["a"], [["1"], ["2"]]), "| a |\n| --- |\n| 1 |\n| 2 |");
    assert.equal(textMarkdown("a\r\nb  "), "a\nb");
    assert.equal(textMarkdown("x".repeat(READABLE_MAX_CHARS + 10)).length, READABLE_MAX_CHARS);
  });
  it("sourceAbout: plain lines only (no headings, table rules), joined, ≤ 600", () => {
    assert.equal(sourceAbout("# T\n\n## H\n\nGiá đã gồm **VAT**.\n\n- Lắp đặt\n\n| a | b |\n| --- | --- |\n| 1 | 2 |"), "Giá đã gồm VAT. Lắp đặt a · b 1 · 2");
    assert.ok(sourceAbout("x ".repeat(800)).length <= 600);
  });
});

describe("remember ⇒ bind ⇒ flush", () => {
  beforeEach(() => _resetGenSource());

  it("binds by account + file name only, once; empty text / bad output id / no owner ⇒ nothing", () => {
    rememberGeneratedSource("acc1", "bao-gia.docx", "# Báo giá", 1000);
    rememberGeneratedSource("acc1", "empty.docx", "   ", 1000);
    assert.equal(bindGeneratedSource(scope, "empty.docx", OUT, 1000, false), false);
    assert.equal(bindGeneratedSource({ ...scope, accountId: "acc2" }, "bao-gia.docx", OUT, 1000, false), false, "another number's file");
    assert.equal(bindGeneratedSource(scope, "bao-gia.docx", "co_bad", 1000, false), false);
    assert.equal(bindGeneratedSource({ ...scope, ownerHash: "" }, "bao-gia.docx", OUT, 1000, false), false);
    assert.equal(bindGeneratedSource(scope, "bao-gia.docx", OUT, 1000, false), true);
    assert.equal(bindGeneratedSource(scope, "bao-gia.docx", OUT, 1000, false), false, "consumed");
    assert.deepEqual(_genSourceState(), { named: 0, pending: 1 });
  });

  it("row not TL- yet ⇒ kept for the next sweep; TL- ⇒ materialize (body = the source) + about, then forgotten", async () => {
    rememberGeneratedSource("acc1", "bao-gia.docx", "# Báo giá\n\nGiá đã gồm VAT.", 0);
    bindGeneratedSource(scope, "bao-gia.docx", OUT, 0, false);
    const calls: { name: string; args: Record<string, unknown>; key: number }[] = [];
    let ref = "OUT-12";
    const call = (async (s: { keyId: number }, name: string, args: Record<string, unknown>) => {
      calls.push({ name, args, key: s.keyId });
      if (name === "journal.find") return result({ items: [{ ref_code: ref }], total: 1 });
      return result({ ref: "TL-9", saved: true });
    }) as never;
    assert.equal(await flushGeneratedSources({ call, brain: { call, axis: { siteTools: LISTED as never } }, now: () => 1000 }), 0, "too early: the site has not pulled the file yet");
    assert.equal(calls.length, 0);
    assert.equal(await flushGeneratedSources({ call, brain: { call, axis: { siteTools: LISTED as never } }, now: () => GEN_FIRST_TRY_MS }), 0);
    assert.deepEqual(calls.map((c) => c.name), ["journal.find"]);
    assert.deepEqual(calls[0]!.args, { output_id: OUT, limit: 1 });
    assert.equal(_genSourceState().pending, 1, "OUT- row: wait");
    ref = "TL-9";
    assert.equal(await flushGeneratedSources({ call, brain: { call, axis: { siteTools: LISTED as never } }, now: () => GEN_FIRST_TRY_MS + 1 }), 1);
    const mat = calls.find((c) => c.name === "vault.materialize")!;
    assert.equal(mat.args.ref, "TL-9");
    assert.equal(mat.args.body_md, "# Báo giá\n\nGiá đã gồm VAT.");
    assert.deepEqual(mat.args.extraction, { kind: "source", engine: "cell_source", status: "completed", reviewed: false });
    const ms = calls.find((c) => c.name === "journal.meta.set")!;
    assert.deepEqual(ms.args, { ref: "TL-9", meta: { about: "Giá đã gồm VAT." }, source: "cell_auto" });
    assert.ok(calls.every((c) => c.key === 7), "the tenant of the number that built the file");
    assert.equal(_genSourceState().pending, 0);
  });

  it("a row that never becomes TL- is dropped after the pending TTL", async () => {
    rememberGeneratedSource("acc1", "a.md", "x", 0);
    bindGeneratedSource(scope, "a.md", OUT, 0, false);
    const call = (async () => result({ items: [], total: 0 })) as never;
    await flushGeneratedSources({ call, brain: { call, axis: { siteTools: LISTED as never } }, now: () => GEN_FIRST_TRY_MS });
    assert.equal(_genSourceState().pending, 1);
    await flushGeneratedSources({ call, brain: { call, axis: { siteTools: LISTED as never } }, now: () => GEN_PENDING_TTL_MS + 1 });
    assert.equal(_genSourceState().pending, 0);
  });
});
