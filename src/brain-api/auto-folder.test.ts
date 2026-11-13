/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-26 12:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 — the read paper is filed into its folder by NAME; the owner's folder, unsure types and sensitive papers are left alone.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setupTestEnv } from "../shared/test-env-setup.js";

setupTestEnv();
const { autoFolderOf } = await import("./auto-folder.js");
const { clipDoc } = await import("./doc-meta.js");
const { runEntryMetaJob } = await import("./entry-meta-extract.js");
const { JOURNAL_TOOL } = await import("./types.js");
type HubMcpResult = import("../brain-core/mcp/hub-mcp-client.js").HubMcpResult;

const ok = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { content: [{ type: "text", text: JSON.stringify({ success: true, data }) }], structuredContent: { success: true, data }, isError: false } });
const SCOPE = { keyId: 7, accountId: "100001", principalHash: "a".repeat(64), turnId: "em-TL-5" };
const WHO = { accountId: "100001", threadId: "u1" };

describe("autoFolderOf", () => {
  it("kind ⇒ folder name; unsure / sensitive / no folder ⇒ null", () => {
    assert.equal(autoFolderOf(clipDoc({ type: "contract" })), "Pháp lý");
    assert.equal(autoFolderOf(clipDoc({ type: "invoice", type_conf: 0.9 })), "Tài chính");
    assert.equal(autoFolderOf(clipDoc({ type: "drawing" })), "Sản phẩm");
    assert.equal(autoFolderOf(clipDoc({ type: "business_card" })), "Chăm sóc khách hàng");
    assert.equal(autoFolderOf(clipDoc({ type: "contract", type_conf: 0.5 })), null);
    assert.equal(autoFolderOf(clipDoc({ type: "id_card" })), null);
    assert.equal(autoFolderOf(clipDoc({ type: "bank_statement" })), null);
    assert.equal(autoFolderOf(clipDoc({ type: "photo" })), null);
    assert.equal(autoFolderOf(null), null);
  });
});

function rig(stored: Record<string, unknown> | null) {
  const moves: Record<string, unknown>[] = [];
  const journal: { name: string }[] = [];
  const deps = {
    brain: {
      axis: { siteTools: [JOURNAL_TOOL.get, JOURNAL_TOOL.metaSet, JOURNAL_TOOL.vaultMaterialize].map((name) => ({ name })) },
      call: async (_s: unknown, name: string) => (journal.push({ name }), name === JOURNAL_TOOL.get ? ok({ entry_id: 5, ref_code: "TL-5", ...(stored ? { meta: stored } : {}) }) : ok({ entry_id: 5, ref_code: "TL-5", rev: 1 })),
    },
    callSite: async (_s: unknown, name: string, args: Record<string, unknown>) => {
      if (name === "vault.move") return moves.push(args), ok({ id: args.id, vault_folder: "55" });
      return name === "document.file.link" ? ok({ doc_code: "TL-5", file_name: "hd.pdf", mime: "application/pdf", url: "https://s/5" }) : ok({ doc_code: "TL-5", text_ready: true, text: "HỢP ĐỒNG THUÊ KHO", next_offset: null, total_chars: 17 });
    },
    generate: async () => JSON.stringify({ about: "Hợp đồng thuê kho.", points: ["Thuê 12 tháng"], doc: { type: "contract", type_conf: 0.95, title: "HĐ thuê kho" } }),
    logRead: null,
    meterOcr: null,
    now: () => new Date("2026-10-26T01:00:00Z"),
  };
  return { moves, deps };
}

describe("auto filing in the read job", () => {
  it("a contract with no folder ⇒ vault.move src:TL-5 → 'Pháp lý'", async () => {
    const r = rig(null);
    const out = await runEntryMetaJob({ scope: SCOPE, ref: "TL-5", title: "hd.pdf", who: WHO }, r.deps);
    assert.equal(out.status, "done");
    assert.deepEqual(r.moves, [{ id: "src:TL-5", folder: "Pháp lý" }]);
  });
  it("the owner's own folder wins: a row that already has a folder is never moved", async () => {
    const r = rig({ status: "pending", folder: "60" });
    await runEntryMetaJob({ scope: SCOPE, ref: "TL-5", title: "hd.pdf", who: WHO }, r.deps);
    assert.deepEqual(r.moves, []);
  });
  it("autoFile null (off) ⇒ no move; a refusing site never fails the read", async () => {
    const off = rig(null);
    await runEntryMetaJob({ scope: SCOPE, ref: "TL-5", title: "hd.pdf", who: WHO }, { ...off.deps, autoFile: null });
    assert.deepEqual(off.moves, []);
    const refuse = rig(null);
    const out = await runEntryMetaJob({ scope: SCOPE, ref: "TL-5", title: "hd.pdf", who: WHO }, { ...refuse.deps, autoFile: async () => { throw new Error("folder not found"); } });
    assert.equal(out.status, "done");
  });
});
