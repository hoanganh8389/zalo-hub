/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 02:53 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B1 (TC-4/TC-9 "luôn parse được") — a self-written well-formedness check for the fixed element set
// of turn-context@1 (no XML dependency in package.json, none added). Checks: one root, balanced tags, quoted attributes without "<", "&" only as an entity, no
// comment / CDATA / processing instruction / control char, and the element set per parent. <Request> and <Session> nest other contracts (job-request@1, session-compact@1):
// their insides are checked for well-formedness only.

export type XmlCheck = { valid: boolean; errors: string[] };

const NAME = /^[A-Za-z_][A-Za-z0-9_.-]*/;
const ENTITY = /^&(?:amp|lt|gt|quot|apos|#\d{1,7}|#x[0-9a-fA-F]{1,6});/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/;

/** parent ⇒ the children it may hold (absent parent = leaf: no element child) */
const CHILDREN: Record<string, ReadonlySet<string>> = {
  TurnContext: new Set(["Identity", "Request", "RecentMessages", "ActiveJobs", "ExpiredAsks", "PendingFiles", "OpenAsk", "References", "Retrieved", "Scope", "Session", "ContextScope"]), // [2026-10-25 09:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.135 C-21: + Retrieved // [2026-10-24 04:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B14 (R-ONE-ASK cùng C3: thẻ xác nhận "start" 15 phút; thẻ hết hạn mở lại được) · [2026-10-24 11:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C1 + Scope
  Scope: new Set(["Pick"]),
  Retrieved: new Set(["Ref"]),
  RecentMessages: new Set(["Message"]),
  Message: new Set(["Text", "Attachment"]),
  ActiveJobs: new Set(["Job"]),
  ExpiredAsks: new Set(["Ask"]),
  PendingFiles: new Set(["File"]),
  References: new Set(["Document", "Job", "Notebook", "Sheet", "Skill", "Ref"]),
};
/** nested contracts: any well-formed element inside */
const OPAQUE = new Set(["Request", "Session"]);
const ONCE = ["Identity", "RecentMessages", "References", "ContextScope"];
const ROLES = new Set(["owner", "staff", "customer"]);

type El = { name: string; attrs: Record<string, string>; opaque: boolean };

function entitiesOk(s: string): boolean {
  for (let i = s.indexOf("&"); i >= 0; i = s.indexOf("&", i + 1)) if (!ENTITY.test(s.slice(i))) return false;
  return true;
}

/**
 * Parse `xml`; `schema` = the turn-context@1 element rules (false ⇒ well-formedness only, used for nested fragments).
 * `fragment` = several top-level elements allowed (a nested contract block).
 */
function check(xml: string, schema: boolean, fragment: boolean): XmlCheck {
  const errors: string[] = [];
  const err = (e: string): void => {
    if (errors.length < 20) errors.push(e);
  };
  if (CONTROL.test(xml)) err("control_char");
  const stack: El[] = [];
  const counts = new Map<string, number>();
  let roots = 0;
  let i = 0;
  const n = xml.length;
  while (i < n) {
    if (xml[i] !== "<") {
      const j = xml.indexOf("<", i);
      const text = xml.slice(i, j < 0 ? n : j);
      if (!entitiesOk(text)) err(`bad_entity_in_text@${i}`);
      if (stack.length === 0 && text.trim() !== "") err(`text_outside_root@${i}`);
      if (schema && stack.length > 0 && text.trim() !== "") {
        const top = stack[stack.length - 1]!;
        const inOpaque = stack.some((e) => e.opaque);
        if (!inOpaque && top.name !== "Text") err(`text_in_${top.name}`);
      }
      i = j < 0 ? n : j;
      continue;
    }
    if (xml.startsWith("<!--", i) || xml.startsWith("<![CDATA[", i) || xml.startsWith("<?", i) || xml.startsWith("<!", i)) {
      err(`markup_declaration@${i}`);
      const j = xml.indexOf(">", i);
      i = j < 0 ? n : j + 1;
      continue;
    }
    if (xml.startsWith("</", i)) {
      const m = NAME.exec(xml.slice(i + 2));
      if (!m) {
        err(`bad_close@${i}`);
        break;
      }
      const name = m[0];
      let k = i + 2 + name.length;
      while (k < n && /\s/.test(xml[k]!)) k++;
      if (xml[k] !== ">") {
        err(`bad_close@${i}`);
        break;
      }
      const top = stack.pop();
      if (!top) err(`close_without_open:${name}`);
      else if (top.name !== name) {
        err(`mismatch:${top.name}/${name}`);
        break;
      }
      i = k + 1;
      continue;
    }
    // open tag
    const m = NAME.exec(xml.slice(i + 1));
    if (!m) {
      err(`bad_open@${i}`);
      break;
    }
    const name = m[0];
    let k = i + 1 + name.length;
    const attrs: Record<string, string> = {};
    let selfClose = false;
    let broken = false;
    for (;;) {
      const ws = k;
      while (k < n && /\s/.test(xml[k]!)) k++;
      if (k >= n) {
        broken = true;
        break;
      }
      if (xml.startsWith("/>", k)) {
        selfClose = true;
        k += 2;
        break;
      }
      if (xml[k] === ">") {
        k += 1;
        break;
      }
      if (k === ws) {
        broken = true; // attribute glued to the name / previous value
        break;
      }
      const an = NAME.exec(xml.slice(k));
      if (!an) {
        broken = true;
        break;
      }
      k += an[0].length;
      if (xml[k] !== "=") {
        broken = true;
        break;
      }
      const q = xml[k + 1];
      if (q !== '"' && q !== "'") {
        broken = true;
        break;
      }
      const end = xml.indexOf(q, k + 2);
      if (end < 0) {
        broken = true;
        break;
      }
      const val = xml.slice(k + 2, end);
      if (val.includes("<")) err(`lt_in_attr:${name}.${an[0]}`);
      if (!entitiesOk(val)) err(`bad_entity_in_attr:${name}.${an[0]}`);
      if (an[0] in attrs) err(`duplicate_attr:${name}.${an[0]}`);
      attrs[an[0]] = val;
      k = end + 1;
    }
    if (broken) {
      err(`bad_tag:${name}@${i}`);
      break;
    }
    const parent = stack[stack.length - 1];
    if (!parent) {
      roots++;
      if (roots > 1 && !fragment) err("more_than_one_root");
      if (schema && name !== "TurnContext") err(`root_is_${name}`);
      if (schema && name === "TurnContext" && !attrs.contract?.startsWith("turn-context@1")) err("contract_missing");
    } else if (schema && !stack.some((e) => e.opaque)) {
      const allowed = CHILDREN[parent.name];
      if (!allowed || !allowed.has(name)) err(`child_not_allowed:${parent.name}/${name}`);
      if (parent.name === "TurnContext") counts.set(name, (counts.get(name) ?? 0) + 1);
      if (name === "Identity" && !ROLES.has(attrs.role ?? "")) err("identity_role_invalid");
    }
    const el: El = { name, attrs, opaque: schema && OPAQUE.has(name) };
    if (!selfClose) stack.push(el);
    i = k;
  }
  if (stack.length) err(`unclosed:${stack.map((e) => e.name).join(">")}`);
  if (roots === 0) err("no_root");
  if (schema) for (const e of ONCE) if ((counts.get(e) ?? 0) !== 1) err(`count_${e}:${counts.get(e) ?? 0}`);
  return { valid: errors.length === 0, errors };
}

/** The whole TurnContext@1 document */
export function validateTurnContextXml(xml: string): XmlCheck {
  return check(xml, true, false);
}

/** A nested contract block (job-request@1 / session-compact@1) is well formed and safe to embed verbatim */
export function validateXmlFragment(xml: string): XmlCheck {
  return check(xml, false, true);
}
