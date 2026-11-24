// [2026-10-18 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A2-3 (I-5, I-8, Q121-14) — book docs_v1 + the register's Sheet mirror
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { DOCS_COLUMNS, docsRecordId, docsRowOf, prepareDocs, previewDocs } from "./docs-register.js";
import { FAMILIES, TEMPLATES } from "./book-templates.js";
import { TEMPLATE_IDS } from "./template-ids.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const { bizcityMirrorRegisterRows, usableRegisterRows, DOCS_MIRROR_ACTOR } = await import("./docs-mirror.js");

const OWNER = "a".repeat(64);
const ROW = { contract: "doc-register@1", doc_code: "TL-123", entry_id: 45, captured_at: "2026-10-17 10:00:00", doc_date: "2026-01-01", title: "=HYPERLINK(\"x\")", file_name: "hop-dong.pdf", kind_label: "Hợp đồng", summary: "Thuê 12 tháng", key_fields: "end_date: 2026-12-31", tags: "nha", state: "verified", verified: "yes", sender_role: "owner", notebook: "7", source_ref: "TL-123" };
const ctx = { ownerUserRef: OWNER, sourceRef: "TL-123", source: "second_brain", nowIso: "2026-10-18T01:20:00Z", today: "2026-10-18" };

describe("docs_v1 book (A2-3)", () => {
  it("is registered in the cell AND in the site's template list", () => {
    assert.ok((TEMPLATE_IDS as readonly string[]).includes("docs_v1"));
    assert.equal(TEMPLATES.docs_v1.tab, "TaiLieu");
    assert.equal(FAMILIES.docs.newTemplate, "docs_v1");
    assert.equal(DOCS_COLUMNS[9], "source_ref", "J = source_ref (the shared dedupe column)");
    const site = fs.readFileSync(path.resolve(here, "../../../core/channel-gateway/includes/class-sheet-bindings.php"), "utf8");
    assert.match(site, /const TEMPLATES = array\([^)]*'docs_v1'/);
    assert.match(site, /'docs\.setup' => 'docs_v1'/);
  });

  it("a row: 16 columns, code in J, formulas neutralised, same doc + same state = same record id", () => {
    const r = docsRowOf(ROW, OWNER, ctx.nowIso);
    assert.equal(r.length, DOCS_COLUMNS.length);
    assert.equal(r[9], "TL-123");
    assert.ok(r[3]!.startsWith("'="), "formula neutralised");
    assert.equal(r[11], "yes");
    assert.equal(r[0], docsRecordId(OWNER, "TL-123", "verified"));
    assert.notEqual(r[0], docsRecordId(OWNER, "TL-123", "captured"), "a new state is a new appended row");
    assert.ok(!r.join("|").includes("http"));
  });

  it("prepare refuses anything that is not a site register row (never the model's words)", () => {
    assert.equal(prepareDocs([ROW], ctx).ok, true);
    const bad = prepareDocs([{ title: "hợp đồng mới" }], ctx);
    assert.equal(bad.ok, false);
    assert.match(previewDocs([docsRowOf(ROW, OWNER, ctx.nowIso)]), /TL-123/);
  });
});

describe("register mirror (A2-3)", () => {
  type Call = { name: string; args: unknown };
  const fake = (o: { book?: boolean; propose?: "ok" | "fail"; approve?: "ok" | "fail" | "skip" } = {}) => {
    const calls: Call[] = [];
    return {
      calls,
      deps: {
        binding: async (_t: number, w: { userRef: string }, tpl: string) => (calls.push({ name: "binding", args: { userRef: w.userRef, tpl } }), o.book === false ? null : { spreadsheet_id: "S".repeat(30), tab: "TaiLieu" }),
        propose: async (_t: number, kind: string, input: unknown, by: string) => (calls.push({ name: "propose", args: { kind, input, by } }), o.propose === "fail" ? { ok: false as const, code: "no_sheet_binding" } : { ok: true as const, data: { id: "act1", status: "pending" } }),
        approve: async (_t: number, id: string, actor: string) => (calls.push({ name: "approve", args: { id, actor } }), o.approve === "fail" ? { ok: false as const, code: "write_failed" } : { ok: true as const, data: { id, status: "sent", result_ref: o.approve === "skip" ? "already_recorded" : "'TaiLieu'!A5:P5" } }),
        mirror: async (_s: unknown, args: Record<string, unknown>) => (calls.push({ name: "mirror", args }), true),
      },
    };
  };
  const run = (f: ReturnType<typeof fake>, rows: unknown = [ROW]) => bizcityMirrorRegisterRows({ tenantId: 7, accountId: "100001", userHash: OWNER, rows }, f.deps);

  it("person with a docs book ⇒ one sheets.append (template docs_v1, by the sender) approved by the cell, then journal.mirror ok by entry id", async () => {
    const f = fake();
    const out = await run(f);
    assert.equal(out.state, "mirrored");
    assert.deepEqual(f.calls.map((c) => c.name), ["binding", "propose", "approve", "mirror"]);
    assert.deepEqual(f.calls[0]!.args, { userRef: OWNER, tpl: "docs_v1" });
    const p = f.calls[1]!.args as { kind: string; input: Record<string, unknown>; by: string };
    assert.equal(p.kind, "sheets.append");
    assert.equal(p.input.template, "docs_v1");
    assert.equal(p.input.source_ref, "TL-123");
    assert.ok(!("spreadsheet_id" in p.input), "the sheet comes from the binding, never from here");
    assert.equal((f.calls[2]!.args as { actor: string }).actor, DOCS_MIRROR_ACTOR);
    assert.deepEqual(f.calls[3]!.args, { entry_ids: [45], sheet: "ok", row_ref: "'TaiLieu'!A5:P5" });
  });

  it("no book ⇒ nothing written, nothing reported (the journal is the book)", async () => {
    const f = fake({ book: false });
    assert.equal((await run(f)).state, "no_book");
    assert.deepEqual(f.calls.map((c) => c.name), ["binding"]);
  });

  it("write fails ⇒ journal.mirror failed with a code; already recorded ⇒ ok, no new row", async () => {
    const f = fake({ approve: "fail" });
    assert.equal((await run(f)).state, "failed");
    assert.deepEqual(f.calls.at(-1)!.args, { entry_ids: [45], sheet: "failed", error_code: "write_failed" });
    const s = fake({ approve: "skip" });
    assert.equal((await run(s)).state, "skipped");
    assert.deepEqual(s.calls.at(-1)!.args, { entry_ids: [45], sheet: "ok" });
  });

  it("only well-formed site rows; bad user hash or no rows ⇒ no call", async () => {
    assert.equal(usableRegisterRows([{ doc_code: "x", entry_id: 1 }, { doc_code: "TL-9", entry_id: 0 }, ROW]).length, 1);
    const f = fake();
    assert.equal((await bizcityMirrorRegisterRows({ tenantId: 7, accountId: "1", userHash: "bad", rows: [ROW] }, f.deps)).state, "no_rows");
    assert.equal((await run(f, [])).state, "no_rows");
    assert.equal(f.calls.length, 0);
  });

  it("wired: the job letter keeps register_rows and delivery hands them to the mirror for owner/staff only, without blocking", () => {
    const turn = fs.readFileSync(path.resolve(here, "../agent/channel-turn.ts"), "utf8");
    assert.match(turn, /register_rows: z\.array\(z\.record\(z\.string\(\), z\.unknown\(\)\)\)\.max\(20\)\.optional\(\)/);
    const del = fs.readFileSync(path.resolve(here, "../scheduler/job-result-delivery.ts"), "utf8");
    assert.match(del, /if \(job\.register_rows\?\.length && \(who\.role === "owner" \|\| who\.role === "staff"\)\) \{/);
    assert.match(del, /void mirrorRows\(/);
  });
});
