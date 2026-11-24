// @mcp bizcity-mcp-standard@1 cell-client
/**
 * PHASE-0.88 L2-5 (bizcity-resource-uri@1.0.0, fixture `contracts/fixtures/mcp/resources.json`) - parse/build the
 * logical `bizcity://` URIs. Tenant-free by design (principle 3): the site IS the tenant, the cell knows the tenant from
 * the turn, so no URI ever carries a tenant/blog/key id. Strict: anything that is not exactly one of the templates below
 * is rejected (no query, fragment, trailing slash, sign, `..`, upper case scheme).
 *
 *   bizcity://guru/{ref}                      ref >= 0 (0 = default Guru)
 *   bizcity://guru/{ref}/notebook/{id}
 *   bizcity://notebook/{id}
 *   bizcity://notebook/{id}/passage/{pid}
 *   bizcity://customer/{contact_id}/context
 *   bizcity://product/catalog
 *   bizcity://product/{id}
 *   bizcity://product/group/{id}              [2026-10-09 03:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-F2 — một nhóm của gói catalog_map
 *   bizcity://pack/{kind}
 *
 * Legacy forms (doc 20 §2): `twin-source://nb/{nb}/p/{p}` maps 1-1 to a passage URI; `notebook://<slug>` has no id and
 * cannot be mapped here (citation-pack@1.1 keeps reading the slug form).
 */

export const RESOURCE_SCHEME = "bizcity://";

export type ResourceRef =
  | { type: "guru"; ref: number }
  | { type: "guru_notebook"; ref: number; notebookId: number }
  | { type: "notebook"; notebookId: number }
  | { type: "passage"; notebookId: number; passageId: number }
  | { type: "customer_context"; contactId: number }
  | { type: "product_catalog" }
  | { type: "product"; productId: number }
  /** [2026-10-09 03:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-F2 — một nhóm của gói catalog_map */
  | { type: "product_group"; groupId: number }
  | { type: "pack"; kind: string };

/** Positive id: digits only, no leading zero, at most 15 digits (fits a JS safe integer) */
const ID = "([1-9]\\d{0,14})";
/** Guru ref: 0 (default) or a positive id */
const REF = "(0|[1-9]\\d{0,14})";
const KIND = "([a-z][a-z0-9_]{0,39})";

const PATTERNS: [RegExp, (m: RegExpExecArray) => ResourceRef][] = [
  [new RegExp(`^guru/${REF}$`), (m) => ({ type: "guru", ref: Number(m[1]) })],
  [new RegExp(`^guru/${REF}/notebook/${ID}$`), (m) => ({ type: "guru_notebook", ref: Number(m[1]), notebookId: Number(m[2]) })],
  [new RegExp(`^notebook/${ID}$`), (m) => ({ type: "notebook", notebookId: Number(m[1]) })],
  [new RegExp(`^notebook/${ID}/passage/${ID}$`), (m) => ({ type: "passage", notebookId: Number(m[1]), passageId: Number(m[2]) })],
  [new RegExp(`^customer/${ID}/context$`), (m) => ({ type: "customer_context", contactId: Number(m[1]) })],
  [/^product\/catalog$/, () => ({ type: "product_catalog" })],
  [new RegExp(`^product/${ID}$`), (m) => ({ type: "product", productId: Number(m[1]) })],
  [new RegExp(`^product/group/${ID}$`), (m) => ({ type: "product_group", groupId: Number(m[1]) })],
  [new RegExp(`^pack/${KIND}$`), (m) => ({ type: "pack", kind: m[1]! })],
];

/** The ref of a valid `bizcity://` URI, or null. Pure, never throws. */
export function parseResourceUri(uri: unknown): ResourceRef | null {
  if (typeof uri !== "string" || uri.length > 200 || !uri.startsWith(RESOURCE_SCHEME)) return null;
  const path = uri.slice(RESOURCE_SCHEME.length);
  for (const [re, make] of PATTERNS) {
    const m = re.exec(path);
    if (m) return make(m);
  }
  return null;
}

export function isResourceUri(uri: unknown): uri is string {
  return parseResourceUri(uri) !== null;
}

/** Canonical string of a ref (parse(build(r)) deep-equals r for every valid ref) */
export function buildResourceUri(r: ResourceRef): string {
  switch (r.type) {
    case "guru":
      return `${RESOURCE_SCHEME}guru/${r.ref}`;
    case "guru_notebook":
      return `${RESOURCE_SCHEME}guru/${r.ref}/notebook/${r.notebookId}`;
    case "notebook":
      return `${RESOURCE_SCHEME}notebook/${r.notebookId}`;
    case "passage":
      return `${RESOURCE_SCHEME}notebook/${r.notebookId}/passage/${r.passageId}`;
    case "customer_context":
      return `${RESOURCE_SCHEME}customer/${r.contactId}/context`;
    case "product_catalog":
      return `${RESOURCE_SCHEME}product/catalog`;
    case "product":
      return `${RESOURCE_SCHEME}product/${r.productId}`;
    case "product_group":
      return `${RESOURCE_SCHEME}product/group/${r.groupId}`;
    case "pack":
      return `${RESOURCE_SCHEME}pack/${r.kind}`;
  }
}

const POS = /^[1-9]\d{0,14}$/;

/**
 * URI of one passage of an owner notebook from a pack/C-4 chunk id (`{notebook_id}:{passage_id}`, projection-pack@1.1).
 * A chunk id of another form ⇒ the notebook URI (still a valid, honest citation); no valid notebook ⇒ "".
 */
export function passageUriOf(notebookId: number, chunkId: string): string {
  if (!Number.isInteger(notebookId) || notebookId <= 0) return "";
  const [nb, pid, ...rest] = String(chunkId).split(":");
  if (rest.length === 0 && nb === String(notebookId) && pid !== undefined && POS.test(pid)) {
    return buildResourceUri({ type: "passage", notebookId, passageId: Number(pid) });
  }
  return buildResourceUri({ type: "notebook", notebookId });
}

/** Numeric ref of a cell Guru ref (`guru:12` ⇒ 12, `guru:0` ⇒ 0); null when not of that form */
export function guruUriRefOf(guruRef: string | null | undefined): number | null {
  const m = /^guru:(0|[1-9]\d{0,14})$/.exec(guruRef ?? "");
  return m ? Number(m[1]) : null;
}

/** URI of a Guru notebook held at the cell (C-4); "" when the Guru ref or the id is not valid */
export function guruNotebookUriOf(guruRef: string | null | undefined, notebookId: number): string {
  const ref = guruUriRefOf(guruRef);
  if (ref === null || !Number.isInteger(notebookId) || notebookId <= 0) return "";
  return buildResourceUri({ type: "guru_notebook", ref, notebookId });
}

/**
 * Legacy citation forms → the standard URI (doc 20 §2). `twin-source://nb/{nb}/p/{p}` ⇒ passage; an already-standard
 * URI is returned canonical; `notebook://<slug>` and anything else ⇒ null (no id to map to).
 */
export function fromLegacyUri(uri: unknown): string | null {
  if (typeof uri !== "string") return null;
  const std = parseResourceUri(uri);
  if (std) return buildResourceUri(std);
  const m = new RegExp(`^twin-source://nb/${ID}/p/${ID}$`).exec(uri);
  return m ? buildResourceUri({ type: "passage", notebookId: Number(m[1]), passageId: Number(m[2]) }) : null;
}

/** Passage URI → the UI's legacy `twin-source://` form (the reverse of the 1-1 map); null for any other URI */
export function toLegacyTwinSource(uri: unknown): string | null {
  const r = parseResourceUri(uri);
  return r?.type === "passage" ? `twin-source://nb/${r.notebookId}/p/${r.passageId}` : null;
}
