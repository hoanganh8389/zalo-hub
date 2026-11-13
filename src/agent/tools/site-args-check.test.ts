// [2026-10-21 01:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 ACI (doc 96 P-6) — site tool arguments checked against the site's own schema, in the cell.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkSiteArgs, siteArgsProblemText } from "./site-args-check.js";

/** journal.find / journal.get as the site declares them (class-journal-mcp-tools.php), JSON-decoded */
const FIND = {
  type: "object",
  properties: {
    ref: { type: "string", maxLength: 16, pattern: "^\\s*[A-Za-z]{2}-[0-9]{1,12}\\s*$", description: 'Một mã người dùng nói, vd "TL-47"' },
    layer: { type: "string", enum: ["document", "notebook", "twin_sheet", "skill", "job", "output"] },
    limit: { type: "integer", minimum: 1, maximum: 20, description: "Số dòng mỗi trang" },
    kinds: { type: "array", items: { type: "string", maxLength: 48 }, maxItems: 10 },
    job: { type: "string", pattern: "^(JB-[0-9]{1,12}|job_[0-9A-Za-z]{10,40})$", description: 'Mọi dòng của MỘT việc: mã "JB-31"' },
  },
};
const DERIVE = {
  type: "object",
  required: ["kind", "title", "derived_from"],
  properties: {
    kind: { type: "string", pattern: "\\.output$", description: 'Loại sản phẩm, kết thúc bằng ".output"' },
    title: { type: "string", maxLength: 255 },
    derived_from: { type: "array", items: { type: "integer" }, minItems: 1, description: "entry_id của các dòng gốc" },
  },
};

describe("PHASE-0.126 P-6 site args check", () => {
  it("safe repairs: trim, '20' ⇒ 20, a lone value ⇒ [value], '45' inside an integer array ⇒ 45", () => {
    const a = checkSiteArgs(FIND, { ref: " TL-47 ", limit: "20", kinds: "fin.cash" });
    assert.deepEqual(a.problems, []);
    assert.deepEqual(a.args, { ref: "TL-47", limit: 20, kinds: ["fin.cash"] });
    const d = checkSiteArgs(DERIVE, { kind: "mkt.post.output", title: "Bài đăng", derived_from: ["45", 52] });
    assert.deepEqual(d.args.derived_from, [45, 52]);
    assert.deepEqual(d.problems, []);
  });

  it("what cannot be repaired comes back as one readable sentence per parameter, with the site's own description", () => {
    const a = checkSiteArgs(FIND, { ref: "hợp đồng thuê", layer: "files", limit: 50, job: "31" });
    assert.equal(a.problems.length, 4);
    assert.match(a.problems[0]!, /"ref" sai dạng \(Một mã người dùng nói, vd "TL-47"\)/);
    assert.match(a.problems[1]!, /"layer" chỉ nhận một trong: "document", "notebook"/);
    assert.match(a.problems[2]!, /"limit" phải ≤ 20 \(Số dòng mỗi trang\)/);
    assert.match(a.problems[3]!, /"job" sai dạng \(Mọi dòng của MỘT việc: mã "JB-31"\)/);
    const d = checkSiteArgs(DERIVE, { kind: "mkt.post", title: "x" });
    assert.match(d.problems.join(" | "), /thiếu "derived_from" \(entry_id của các dòng gốc\)/);
    assert.match(d.problems.join(" | "), /"kind" sai dạng \(Loại sản phẩm, kết thúc bằng ".output"\)/);
    assert.match(siteArgsProblemText("journal_derive", d.problems), /^tham_so_sai: chưa gọi website - .*gọi lại journal_derive MỘT lần/);
  });

  it("never blocks what it cannot judge: unknown parameters, no schema, a pattern this engine cannot compile", () => {
    assert.deepEqual(checkSiteArgs(FIND, { contact: { id: 1 }, extra: true }).problems, []);
    assert.deepEqual(checkSiteArgs({ type: "object" }, { anything: 1 }).problems, []);
    assert.deepEqual(checkSiteArgs({ type: "object", properties: { x: { type: "string", pattern: "(?<!" } } }, { x: "a" }).problems, []);
    assert.deepEqual(checkSiteArgs(FIND, {}).problems, [], "no required list ⇒ an empty call is the site's to answer");
  });
});
