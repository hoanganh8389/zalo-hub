/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 01:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 ACI (doc 96 P-6) — new file.

/**
 * The cell checks a site tool's arguments against the JSON Schema the SITE declared, before the call leaves the cell.
 * Before: no check — a wrong shape went to the site and came back as `MCP_QUERY_INVALID` with a terse message, a round trip spent for nothing.
 * Now: (1) safe repairs only — trim strings, "45" ⇒ 45 for an integer field, a lone value ⇒ [value] for an array field;
 *      (2) anything still wrong ⇒ ONE Vietnamese sentence per problem naming the parameter, what it must look like and the site's own description,
 *          so the model fixes it in one retry. Unknown parameters pass (the site decides). A pattern this engine cannot compile is skipped.
 * Subset: type · required · enum · pattern · minLength / maxLength · minimum / maximum · minItems / maxItems · item type. Pure.
 */

type Schema = Record<string, unknown>;
const obj = (v: unknown): Schema | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Schema) : null);
const types = (s: Schema): string[] => (Array.isArray(s.type) ? (s.type as unknown[]).map(String) : typeof s.type === "string" ? [s.type] : []);

function typeOk(v: unknown, t: string): boolean {
  switch (t) {
    case "string": return typeof v === "string";
    case "integer": return typeof v === "number" && Number.isInteger(v);
    case "number": return typeof v === "number" && Number.isFinite(v);
    case "boolean": return typeof v === "boolean";
    case "array": return Array.isArray(v);
    case "object": return obj(v) !== null;
    case "null": return v === null;
    default: return true;
  }
}

const TYPE_VI: Record<string, string> = { string: "chuỗi chữ", integer: "số nguyên", number: "số", boolean: "true/false", array: "danh sách [...]", object: "đối tượng {...}", null: "null" };

/** Safe repair of one value toward its declared type; returns the value unchanged when no safe repair exists. */
function repair(v: unknown, s: Schema): unknown {
  const ts = types(s);
  // a lone value where only a list is accepted ⇒ a list of one (before the string repairs, so "fin.cash" ⇒ ["fin.cash"])
  if (ts.length === 1 && ts[0] === "array" && v !== undefined && v !== null && !Array.isArray(v)) return [repair(v, obj(s.items) ?? {})];
  if (typeof v === "string") {
    const t = v.trim();
    if ((ts.includes("integer") || ts.includes("number")) && !ts.includes("string") && /^-?\d+(\.\d+)?$/.test(t)) {
      const n = Number(t);
      if (ts.includes("number") || Number.isInteger(n)) return n;
    }
    if (ts.includes("boolean") && !ts.includes("string") && (t === "true" || t === "false")) return t === "true";
    return t;
  }
  if (Array.isArray(v) && obj(s.items)) return v.map((x) => repair(x, obj(s.items)!));
  return v;
}

function problemsOf(name: string, v: unknown, s: Schema): string[] {
  const out: string[] = [];
  const ts = types(s);
  const hint = typeof s.description === "string" && s.description ? ` (${s.description.slice(0, 120)})` : "";
  if (ts.length && !ts.some((t) => typeOk(v, t))) return [`"${name}" phải là ${ts.map((t) => TYPE_VI[t] ?? t).join(" hoặc ")}${hint}`];
  if (Array.isArray(s.enum) && !s.enum.includes(v as never)) out.push(`"${name}" chỉ nhận một trong: ${(s.enum as unknown[]).map((x) => JSON.stringify(x)).join(", ")}`);
  if (typeof v === "string") {
    if (typeof s.maxLength === "number" && v.length > s.maxLength) out.push(`"${name}" dài tối đa ${s.maxLength} ký tự${hint}`);
    if (typeof s.minLength === "number" && v.length < s.minLength) out.push(`"${name}" cần ít nhất ${s.minLength} ký tự${hint}`);
    if (typeof s.pattern === "string") {
      let re: RegExp | null = null;
      try {
        re = new RegExp(s.pattern, "u");
      } catch {
        re = null; // a pattern this engine cannot read is the site's to check
      }
      if (re && !re.test(v)) out.push(`"${name}" sai dạng${hint || ` (mẫu ${s.pattern})`}`);
    }
  }
  if (typeof v === "number") {
    if (typeof s.minimum === "number" && v < s.minimum) out.push(`"${name}" phải ≥ ${s.minimum}${hint}`);
    if (typeof s.maximum === "number" && v > s.maximum) out.push(`"${name}" phải ≤ ${s.maximum}${hint}`);
  }
  if (Array.isArray(v)) {
    if (typeof s.maxItems === "number" && v.length > s.maxItems) out.push(`"${name}" tối đa ${s.maxItems} phần tử`);
    if (typeof s.minItems === "number" && v.length < s.minItems) out.push(`"${name}" cần ít nhất ${s.minItems} phần tử${hint}`);
    const it = obj(s.items);
    if (it) v.forEach((x, i) => out.push(...problemsOf(`${name}[${i}]`, x, it).slice(0, 1)));
  }
  return out;
}

export type SiteArgsCheck = { args: Record<string, unknown>; problems: string[] };

/** Repaired arguments + the problems left (empty = send). */
export function checkSiteArgs(schema: Schema, input: Record<string, unknown>): SiteArgsCheck {
  const props = obj(schema.properties) ?? {};
  const args: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input ?? {})) {
    const ps = obj(props[k]);
    args[k] = ps ? repair(v, ps) : v;
  }
  const problems: string[] = [];
  for (const r of Array.isArray(schema.required) ? (schema.required as unknown[]).map(String) : []) {
    if (args[r] === undefined || args[r] === null || args[r] === "") {
      const d = obj(props[r])?.description;
      problems.push(`thiếu "${r}"${typeof d === "string" && d ? ` (${d.slice(0, 120)})` : ""}`);
    }
  }
  for (const [k, v] of Object.entries(args)) {
    const ps = obj(props[k]);
    if (ps && v !== undefined) problems.push(...problemsOf(k, v, ps));
  }
  return { args, problems: problems.slice(0, 6) };
}

/** The sentence the model reads (ketQuaLoi body). */
export function siteArgsProblemText(tool: string, problems: readonly string[]): string {
  return `tham_so_sai: chưa gọi website - ${problems.join("; ")}. Sửa đúng các tham số này rồi gọi lại ${tool} MỘT lần; không đoán giá trị người dùng chưa nói (hỏi lại họ).`;
}
