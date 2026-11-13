// [2026-10-18 Johnny Chu - Chu Hoàng Anh] PHASE-0.118 (client MCP trước, cell khớp theo) — test, not shipped. The cell's `create_landing_page` must only ever produce a page-spec@1 that the SITE's schema
// (the one Claude Code sees in tools/list) accepts: same source of truth, so a landing page that works for a plain MCP client works for the Zalo bot, and the bot never gets a "spec invalid" it then narrates.
// The schema is the fixture contracts/page-spec/page-spec-1.schema.json, written from PHP `BizCity_SelfWP_Page_Compiler::json_schema()` (a PHP test keeps the two identical).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildPageSpec, createLandingPageSchema, type CreateLandingPageInput } from "./create-landing-page-tool.js";

type Schema = Record<string, any>;
const SCHEMA: Schema = JSON.parse(fs.readFileSync(new URL("../../../../contracts/page-spec/page-spec-1.schema.json", import.meta.url), "utf8"));

/** the JSON-Schema subset the fixture uses: type, required, properties, maxLength/minLength, pattern, enum, const, oneOf, items, minItems/maxItems */
function errorsOf(v: unknown, s: Schema, at = "$"): string[] {
  if (s.oneOf) {
    const ok = (s.oneOf as Schema[]).filter((b) => errorsOf(v, b, at).length === 0).length;
    return ok === 1 ? [] : [`${at}: matches ${ok} of ${s.oneOf.length} oneOf branches`];
  }
  const e: string[] = [];
  if ("const" in s && v !== s.const) return [`${at}: not ${JSON.stringify(s.const)}`];
  if (s.enum && !s.enum.includes(v)) e.push(`${at}: not in enum`);
  if (s.type === "string") {
    if (typeof v !== "string") return [`${at}: not a string`];
    if (s.maxLength !== undefined && [...v].length > s.maxLength) e.push(`${at}: longer than ${s.maxLength}`);
    if (s.minLength !== undefined && [...v].length < s.minLength) e.push(`${at}: shorter than ${s.minLength}`);
    if (s.pattern && !new RegExp(s.pattern).test(v)) e.push(`${at}: pattern ${s.pattern}`);
  } else if (s.type === "array") {
    if (!Array.isArray(v)) return [`${at}: not an array`];
    if (s.maxItems !== undefined && v.length > s.maxItems) e.push(`${at}: more than ${s.maxItems} items`);
    if (s.minItems !== undefined && v.length < s.minItems) e.push(`${at}: fewer than ${s.minItems} items`);
    if (s.items) v.forEach((x, i) => e.push(...errorsOf(x, s.items, `${at}[${i}]`)));
  } else if (s.type === "object") {
    if (!v || typeof v !== "object" || Array.isArray(v)) return [`${at}: not an object`];
    for (const k of s.required ?? []) if (!(k in (v as object))) e.push(`${at}.${k}: required`);
    for (const [k, sub] of Object.entries<Schema>(s.properties ?? {})) if (k in (v as object)) e.push(...errorsOf((v as Record<string, unknown>)[k], sub, `${at}.${k}`));
  }
  return e;
}

const rep = (n: number, ch = "a") => ch.repeat(n);
/** every optional thing present, every string at the MOST the cell's own schema allows */
function maxInput(): CreateLandingPageInput {
  const z = createLandingPageSchema.shape;
  const max = (s: unknown): number => (s as { maxLength: number }).maxLength;
  return createLandingPageSchema.parse({
    title: rep(max(z.title)),
    slug: rep(60),
    headline: rep(max(z.headline)),
    subheadline: rep(max(z.subheadline.unwrap())),
    benefits: Array.from({ length: 6 }, () => ({ title: rep(60), text: rep(200) })),
    body: rep(max(z.body.unwrap())),
    cta_label: rep(max(z.cta_label.unwrap())),
    cta_phone: "+84 901 234 567",
    form: { enabled: true, title: rep(80), fields: Array.from({ length: 6 }, (_, i) => ({ type: "text", name: `f${i}`, label: rep(60), required: true })) },
  });
}

describe("the cell's page-spec is the site's page-spec (PHASE-0.118)", () => {
  it("the fixture is page-spec@1 with the five section types the cell builds", () => {
    assert.deepEqual(SCHEMA.required, ["title", "sections"]);
    assert.deepEqual(SCHEMA.properties.sections.items.oneOf.map((b: Schema) => b.properties.type.const), ["hero", "benefits", "text", "form", "cta"]);
  });

  it("a minimal and a maximal input both build a spec the schema accepts", () => {
    const minimal = createLandingPageSchema.parse({ title: "T", headline: "H" });
    assert.deepEqual(errorsOf(buildPageSpec(minimal, null), SCHEMA), []);
    const big = buildPageSpec(maxInput(), 5);
    assert.deepEqual(errorsOf(big, SCHEMA), []);
    assert.equal((big.sections as unknown[]).length, 5, "hero, benefits, text, form, cta");
  });

  it("the cell's own limits never exceed the site's, field by field", () => {
    const z = createLandingPageSchema.shape;
    const max = (s: unknown): number => (s as { maxLength: number }).maxLength;
    const sec = (t: string): Schema => SCHEMA.properties.sections.items.oneOf.find((b: Schema) => b.properties.type.const === t);
    const pairs: [string, number, number][] = [
      ["title", max(z.title), SCHEMA.properties.title.maxLength],
      ["slug", 60, SCHEMA.properties.slug.maxLength],
      ["headline → hero.headline", max(z.headline), sec("hero").properties.headline.maxLength],
      ["headline → cta.headline", max(z.headline), sec("cta").properties.headline.maxLength],
      ["subheadline → hero.sub", max(z.subheadline.unwrap()), sec("hero").properties.sub.maxLength],
      ["benefit title", 60, sec("benefits").properties.items.items.properties.title.maxLength],
      ["benefit text", 200, sec("benefits").properties.items.items.properties.text.maxLength],
      ["body", max(z.body.unwrap()), sec("text").properties.body.maxLength],
      ["cta_label → hero.cta.label", max(z.cta_label.unwrap()), sec("hero").properties.cta.properties.label.maxLength],
      ["cta_label → cta.button.label", max(z.cta_label.unwrap()), sec("cta").properties.button.properties.label.maxLength],
      ["form.title", 80, sec("form").properties.title.maxLength],
    ];
    for (const [name, cell, site] of pairs) assert.ok(cell <= site, `${name}: cell allows ${cell} > site ${site}`);
    assert.ok(6 <= sec("benefits").properties.items.maxItems, "benefits count");
    assert.ok(5 <= SCHEMA.properties.sections.maxItems, "section count");
  });

  it("the check can fail: a spec the schema forbids is reported, so a green run means something", () => {
    const spec = buildPageSpec(createLandingPageSchema.parse({ title: "T", headline: "H" }), null) as Record<string, any>;
    assert.ok(errorsOf({ ...spec, title: rep(121) }, SCHEMA).some((x) => /longer than 120/.test(x)));
    assert.ok(errorsOf({ ...spec, sections: [{ type: "html", html: "x" }] }, SCHEMA).length > 0);
    assert.ok(errorsOf({ ...spec, sections: [] }, SCHEMA).some((x) => /fewer than 1/.test(x)));
    assert.ok(errorsOf({ ...spec, sections: [{ type: "form", form_ref: "cf7:x" }] }, SCHEMA).length > 0);
    assert.ok(errorsOf({ title: "T" }, SCHEMA).some((x) => /sections: required/.test(x)));
    assert.ok(errorsOf({ ...spec, slug: "Kem X" }, SCHEMA).some((x) => /pattern/.test(x)));
  });

  it("the form section the cell adds points at cf7:<id> exactly as the site wants", () => {
    const spec = buildPageSpec(createLandingPageSchema.parse({ title: "T", headline: "H", form: { enabled: true, fields: [{ type: "tel", name: "sdt", label: "SĐT", required: true }] } }), 57) as Record<string, any>;
    const form = spec.sections.find((s: Schema) => s.type === "form");
    assert.equal(form.form_ref, "cf7:57");
    assert.deepEqual(errorsOf(spec, SCHEMA), []);
  });
});
