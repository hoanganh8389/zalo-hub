// @axis twin-agent-axis@1 pack doc_index
// [2026-10-17 11:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A1-1 (S121-A2, I-1) — the cell keeps the person's document register (doc-index@2)
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanPackItems, DOC_INDEX_MAX_DOCS } from "./pack-items.js";
import type { DocIndexItem } from "./store.js";
import { bootWpTest, createTenantAccount, type WpTestContext } from "../../wp-surface/wp-test-harness.js";

/** I-1 sample, as the site exporter (class-journal-doc-index-pack-exporter.php) sends it */
const SITE_ITEMS = [
  { row: "meta", contract: "doc-index@2" },
  { row: "shelf", notebook_id: 0, title: "Hợp đồng", kind: "biz.contract", count: 2, from: "2026-01-01", to: "2026-03-01", top_tags: [], review: 0, updated_at: "2026-10-17T10:00:00Z" },
  { row: "doc", code: "TL-123", entry_id: 45, kind: "biz.contract", title: "Hợp đồng thuê nhà", doc_date: "2026-03-01", state: "verified", summary: "Thuê nhà 12 tháng.", key: { parties: "A - B", end_date: "2026-12-31" }, tags: ["nha"], level: "L1", nb: 7, updated_at: "2026-10-17T10:00:00Z" },
  { row: "doc", code: "TL-124", entry_id: 46, kind: "fin.invoice", title: "Hoá đơn điện", doc_date: "2026-10-01", state: "captured" }, // sensitive: no summary/key
  { row: "subject", subject_hash: "ab".repeat(16), label: "", kinds: {}, last: "" },
];

describe("doc_index pack cleaner (A1-1)", () => {
  it("keeps meta/shelf/doc in the I-1 shape, drops subject rows", () => {
    const out = cleanPackItems("doc_index", SITE_ITEMS) as DocIndexItem[];
    assert.deepEqual(out.map((r) => r.row), ["meta", "shelf", "doc", "doc"]);
    const doc = out[2] as Extract<DocIndexItem, { row: "doc" }>;
    assert.equal(doc.code, "TL-123");
    assert.deepEqual(doc.key, { parties: "A - B", end_date: "2026-12-31" });
    assert.equal(doc.level, "L1");
    assert.equal(doc.nb, 7);
  });

  it("a sensitive row stays name + date + state only", () => {
    const doc = (cleanPackItems("doc_index", SITE_ITEMS) as DocIndexItem[])[3] as Extract<DocIndexItem, { row: "doc" }>;
    assert.equal(doc.summary, undefined);
    assert.equal(doc.key, undefined);
    assert.equal(doc.state, "captured");
  });

  it("refuses bad codes, masks phones, never carries a URL field", () => {
    const out = cleanPackItems("doc_index", [
      { row: "doc", code: "javascript:1", title: "x" },
      { row: "doc", code: "tl-9", title: "Gọi 0912345678", summary: "liên hệ a@b.vn", url: "https://x", hash: "f".repeat(64) },
    ]) as Extract<DocIndexItem, { row: "doc" }>[];
    assert.equal(out.length, 1);
    assert.equal(out[0].code, "TL-9");
    assert.ok(!/0912345678/.test(out[0].title));
    assert.ok(!/@/.test(out[0].summary ?? ""));
    assert.ok(!("url" in out[0]) && !("hash" in out[0]));
  });

  it("caps the pack", () => {
    const many = Array.from({ length: DOC_INDEX_MAX_DOCS + 30 }, (_, i) => ({ row: "doc", code: `TL-${i + 1}`, title: "t" }));
    assert.equal(cleanPackItems("doc_index", many).length, DOC_INDEX_MAX_DOCS);
  });
});

describe("doc_index pack store (A1-1)", () => {
  let ctx: WpTestContext;
  let store: typeof import("./store.js");
  const KEY = 21;
  const ACC = "100121";
  const OWNER = "cd".repeat(32);
  const STAFF = "ef".repeat(32);

  before(async () => {
    ctx = await bootWpTest({});
    await createTenantAccount(ctx.app, KEY, "Shop Sổ", ACC);
    store = await import("./store.js");
  });
  after(async () => {
    await ctx.close();
  });

  it("is a per-person kind of mode notebook", () => {
    assert.equal(store.PACK_KIND_MODE.doc_index, "notebook");
    assert.ok(store.PERSONAL_PACK_KINDS.includes("doc_index"));
    assert.ok(!store.BASE_AUDIENCE_PACK_KINDS.includes("doc_index"));
  });

  it("readPack: own copy for owner; staff never reads the owner's book; customer and missing mode refused", async () => {
    await store.replacePack(KEY, ACC, { kind: "doc_index", userHash: OWNER, version: "v1", asOf: "2026-10-17", items: cleanPackItems("doc_index", SITE_ITEMS) });
    const own = await store.readPack<DocIndexItem>(KEY, ACC, "doc_index", { role: "owner", modes: ["notebook"], userHash: OWNER });
    assert.ok(own.ok);
    if (own.ok) assert.equal(own.items.filter((r) => r.row === "doc").length, 2);
    const staff = await store.readPack(KEY, ACC, "doc_index", { role: "staff", modes: ["notebook"], userHash: STAFF });
    assert.deepEqual(staff, { ok: false, code: "not_own_notebook" });
    const cust = await store.readPack(KEY, ACC, "doc_index", { role: "customer", modes: ["notebook"], userHash: OWNER });
    assert.deepEqual(cust, { ok: false, code: "not_owner_turn" });
    const noMode = await store.readPack(KEY, ACC, "doc_index", { role: "owner", modes: ["sales"], userHash: OWNER });
    assert.deepEqual(noMode, { ok: false, code: "mode_not_allowed" });
  });
});
