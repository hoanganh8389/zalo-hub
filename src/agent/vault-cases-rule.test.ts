// Kho tri thức — the four spoken cases (owner 2026-10-26): the rule that tells the assistant how to answer them, with the LEDGER (journal) as the spine. Test, not shipped code.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let rules: typeof import("./persona-tool-rules.js");

before(async () => {
  dataDir = setupTestEnv();
  rules = await import("./persona-tool-rules.js");
});
after(() => cleanupTestEnv(dataDir));

describe("Kho tri thức — 4 câu nói", () => {
  const text = () => rules.toolPersonaSections(["learn_document"]).join("\n");

  it("có learn_document ⇒ luật kho tri thức có mặt; không có ⇒ không", () => {
    assert.match(text(), /KHO TRI THỨC/);
    assert.doesNotMatch(rules.toolPersonaSections(["send_sticker"]).join("\n"), /KHO TRI THỨC/);
  });

  it("(1) tình trạng ⇒ vault_status lấy từ sổ cái; không có tool ⇒ journal_find", () => {
    assert.match(text(), /vault_status/);
    assert.match(text(), /không có vault_status ⇒ journal_find/);
  });

  it("(2) lưu vào kho <thư mục> ⇒ vault_move theo mã TL-, không tự học sâu, không đoán thư mục", () => {
    assert.match(text(), /vault_move \{id: "src:TL-…", folder: nguyên cụm chủ nói\}/);
    assert.match(text(), /KHÔNG tự học sâu/);
    assert.match(text(), /không đoán/);
  });

  it("(3) gọi tài liệu từ vault ⇒ sổ cái trước (journal_find) rồi vault_get", () => {
    const t = text();
    assert.ok(t.indexOf("journal_find") < t.indexOf("vault_get"), "journal_find named before vault_get");
  });

  it("(4) gọi vault <thư mục> ⇒ vault_list với folder, bỏ trống type; thư mục chủ-only không lộ cho người ngoài", () => {
    assert.match(text(), /vault_list \{folder: nguyên cụm chủ nói\}/);
    assert.match(text(), /bỏ trống type/);
    assert.match(text(), /không liệt kê/);
  });
});
