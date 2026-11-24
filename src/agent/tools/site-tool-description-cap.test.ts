/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-27 09:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B4 — per-tool description cap: journal.find 1400, every other site tool 900 (C-7)
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

let dataDir: string;
let defs: typeof import("./site-tool-definitions.js");

before(async () => {
  dataDir = setupTestEnv();
  defs = await import("./site-tool-definitions.js");
});
after(() => cleanupTestEnv(dataDir));

const desc = (name: string, confirm: "never" | "always" = "never") =>
  ({ name, description: "x".repeat(1300) + "TAIL" + "y".repeat(300), readOnly: confirm === "never", inputSchema: { type: "object", properties: {} }, bizcity: { mode: "notebook", confirm } }) as never;

describe("PHASE-0.145 S145-B4 site tool description cap", () => {
  it("journal.find keeps up to 1400 chars (the hint at char 1300 survives); others stop at 900", () => {
    assert.equal(defs.siteDescriptionCap("journal.find"), 1400);
    assert.equal(defs.siteDescriptionCap("journal.get"), 900);
    const jf = defs.descriptionOf(desc("journal.find"));
    assert.equal(jf.length, 1400);
    assert.match(jf, /TAIL/);
    const other = defs.descriptionOf(desc("journal.get"));
    assert.equal(other.length, 900);
    assert.doesNotMatch(other, /TAIL/);
  });

  it("a short description is never padded; the confirm sentence is still added after the cap", () => {
    const short = { ...(desc("journal.find") as object), description: "Tìm dòng sổ." } as never;
    assert.equal(defs.descriptionOf(short), "Tìm dòng sổ.");
    const w = defs.descriptionOf(desc("order.create", "always"));
    assert.ok(w.startsWith("x".repeat(900) + " (Công cụ ghi cần xác nhận"));
  });
});
