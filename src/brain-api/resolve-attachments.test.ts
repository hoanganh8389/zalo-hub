/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 03:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B3 — resolveAttachments: every file of the window ⇒ code + version (pack `ver` first), ONE site find for the
// rest, two different documents ⇒ ambiguous, several versions of one root ⇒ the highest n (Q132-5), no scope (dry run) ⇒ never a site call.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { matchRegisterRows, pickRegisterMatch, resolveAttachments } from "./focus-doc.js";
import type { FindResult, JournalRow } from "./types.js";

const ok = (items: JournalRow[], source: "pack" | "site"): FindResult => ({ ok: true, items, total: items.length, source, as_of: null, door: "ready", ms: 1 });
const AXIS = { tenantId: 1, accountId: "100001", userHash: "a".repeat(64), role: "owner" as const, modes: ["notebook"] };

describe("resolveAttachments (S132-B3)", () => {
  it("pack first (with `ver`), then ONE site call for every file still unresolved", async () => {
    const calls: string[] = [];
    const find = (async (scope: unknown, q: { text?: string }) => {
      calls.push(scope ? `site:${q.text ?? "*"}` : `pack:${q.text}`);
      if (!scope) return ok(/hop dong/i.test(q.text ?? "") ? [{ ref_code: "TL-7215", title: "hop-dong-tour", version: { n: 2 } }] : [], "pack");
      return ok([{ ref_code: "TL-9001", title: "bao-gia-thang-10", version: { n: 1, of: 1, root_ref: "TL-9001" } }, { ref_code: "TL-9002", title: "bang-luong", version: { n: 3, of: 3, root_ref: "TL-9000" } }], "site");
    }) as never;
    const r = await resolveAttachments([{ fileName: "hop-dong-tour.docx" }, { fileName: "bao-gia-thang-10.pdf" }, { fileName: "bang-luong.xlsx" }], AXIS, { keyId: 1 } as never, { find });
    assert.deepEqual(r.map((x) => [x.code, x.version, x.source]), [["TL-7215", 2, "pack"], ["TL-9001", 1, "site"], ["TL-9002", 3, "site"]]);
    assert.equal(r[2]!.root_ref, "TL-9000");
    assert.deepEqual(calls.filter((c) => c.startsWith("site")), ["site:*"], "one site call for the two unresolved files");
  });

  it("no scope (preview / dry run) ⇒ pack only, never the site", async () => {
    const calls: string[] = [];
    const find = (async (scope: unknown) => {
      calls.push(scope ? "site" : "pack");
      return ok([], "pack");
    }) as never;
    const r = await resolveAttachments([{ fileName: "hop-dong.docx" }], AXIS, null, { find });
    assert.equal(r[0]!.code, null);
    assert.deepEqual(calls, ["pack"]);
  });

  it("two different documents with the same name ⇒ ambiguous; versions of ONE root ⇒ the highest n, not ambiguous", () => {
    const rows: JournalRow[] = [
      { ref_code: "TL-1", title: "Hop dong", version: { n: 1, root_ref: "TL-1" } },
      { ref_code: "TL-5", title: "Hop dong", version: { n: 3, root_ref: "TL-1" } },
    ];
    const same = pickRegisterMatch(matchRegisterRows("hop-dong.docx", rows));
    assert.deepEqual([same.match?.code, same.match?.version, same.ambiguous], ["TL-5", 3, false]);
    const two = pickRegisterMatch(matchRegisterRows("hop-dong.docx", [...rows, { ref_code: "TL-9", title: "Hop dong", version: { n: 1, root_ref: "TL-9" } }]));
    assert.equal(two.ambiguous, true);
    assert.deepEqual(matchRegisterRows("hop-dong.docx", [{ ref_code: "JB-1", title: "Hop dong" }]), [], "only document codes");
  });
});
