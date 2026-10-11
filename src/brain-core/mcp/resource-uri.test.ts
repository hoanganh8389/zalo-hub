// @mcp bizcity-mcp-standard@1 cell-client
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  buildResourceUri,
  fromLegacyUri,
  guruNotebookUriOf,
  guruUriRefOf,
  parseResourceUri,
  passageUriOf,
  toLegacyTwinSource,
} from "./resource-uri.js";

/** PHASE-0.88 L2-5 - `bizcity-resource-uri@1` against the shared fixture `contracts/fixtures/mcp/resources.json` */

type Fixture = { valid: string[]; invalid: string[]; legacy_map: { from: string; to: string }[]; templates_list: { result_contains: string[] } };
const fx = JSON.parse(readFileSync(new URL("../../../contracts/fixtures/mcp/resources.json", import.meta.url), "utf8")) as Fixture;

describe("resource-uri (bizcity-resource-uri@1)", () => {
  it("mọi URI hợp lệ của fixture đều parse được và build lại đúng từng ký tự", () => {
    for (const uri of fx.valid) {
      const r = parseResourceUri(uri);
      assert.ok(r, uri);
      assert.equal(buildResourceUri(r), uri);
    }
  });

  it("mọi URI không hợp lệ của fixture đều bị từ chối", () => {
    for (const uri of fx.invalid) assert.equal(parseResourceUri(uri), null, uri);
  });

  it("từ chối thêm: dấu / cuối, query, fragment, số 0 đứng đầu, scheme hoa, không phải chuỗi, quá dài", () => {
    for (const bad of [
      "bizcity://notebook/77/",
      "bizcity://notebook/77?x=1",
      "bizcity://notebook/77#p",
      "bizcity://notebook/077",
      "bizcity://notebook/0",
      "BIZCITY://notebook/77",
      "bizcity://pack/Sales",
      "bizcity://guru/00",
      `bizcity://pack/${"a".repeat(41)}`,
      `bizcity://notebook/${"1".repeat(16)}`,
    ]) {
      assert.equal(parseResourceUri(bad), null, bad);
    }
    assert.equal(parseResourceUri(42), null);
    assert.equal(parseResourceUri(null), null);
  });

  it("tenant không bao giờ nằm trong URI: mọi template của fixture đều không có chỗ cho tenant/blog/key", () => {
    for (const t of fx.templates_list.result_contains) assert.ok(!/tenant|blog|key/.test(t), t);
    for (const uri of fx.valid) assert.ok(!/tenant|blog|key/.test(uri), uri);
  });

  it("parse ra đúng loại + id", () => {
    assert.deepEqual(parseResourceUri("bizcity://guru/0"), { type: "guru", ref: 0 });
    assert.deepEqual(parseResourceUri("bizcity://guru/12/notebook/77"), { type: "guru_notebook", ref: 12, notebookId: 77 });
    assert.deepEqual(parseResourceUri("bizcity://notebook/77/passage/9"), { type: "passage", notebookId: 77, passageId: 9 });
    assert.deepEqual(parseResourceUri("bizcity://customer/731/context"), { type: "customer_context", contactId: 731 });
    assert.deepEqual(parseResourceUri("bizcity://product/catalog"), { type: "product_catalog" });
    assert.deepEqual(parseResourceUri("bizcity://product/42"), { type: "product", productId: 42 });
    assert.deepEqual(parseResourceUri("bizcity://pack/sales"), { type: "pack", kind: "sales" });
  });

  it("legacy_map: twin-source://nb/{nb}/p/{p} ⇒ passage (và chiều ngược); notebook://<slug> không ánh xạ được ở cell", () => {
    const twin = fx.legacy_map.find((m) => m.from.startsWith("twin-source://"));
    assert.equal(twin?.to, "bizcity://notebook/{nb}/passage/{p}");
    assert.equal(fromLegacyUri("twin-source://nb/77/p/9"), "bizcity://notebook/77/passage/9");
    assert.equal(toLegacyTwinSource("bizcity://notebook/77/passage/9"), "twin-source://nb/77/p/9");
    assert.equal(toLegacyTwinSource("bizcity://notebook/77"), null);
    assert.equal(fromLegacyUri("notebook://sales-handbook"), null);
    assert.equal(fromLegacyUri("twin-source://nb/abc/p/9"), null);
    assert.equal(fromLegacyUri("bizcity://pack/sales"), "bizcity://pack/sales");
  });

  it("passageUriOf: chunk `{nb}:{pid}` ⇒ passage; dạng khác ⇒ URI notebook; notebook sai ⇒ rỗng", () => {
    assert.equal(passageUriOf(88, "88:9001"), "bizcity://notebook/88/passage/9001");
    assert.equal(passageUriOf(88, "99:1"), "bizcity://notebook/88");
    assert.equal(passageUriOf(88, "sha1:abc"), "bizcity://notebook/88");
    assert.equal(passageUriOf(0, "0:1"), "");
  });

  it("guru ref của cell (guru:N) ⇒ số trong URI; dạng khác ⇒ không có URI", () => {
    assert.equal(guruUriRefOf("guru:12"), 12);
    assert.equal(guruUriRefOf("guru:0"), 0);
    assert.equal(guruUriRefOf("agent:3"), null);
    assert.equal(guruNotebookUriOf("guru:12", 77), "bizcity://guru/12/notebook/77");
    assert.equal(guruNotebookUriOf(null, 77), "");
    assert.equal(guruNotebookUriOf("guru:12", 0), "");
  });
});
