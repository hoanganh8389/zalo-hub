/**
 * PHASE-0.117 S117-K1/K2 — `twin-skill@1` checker (R-SKILL-3…11) and per-person readiness (doc 20 §2, §3).
 * Registry fixtures are local: `contact.suggest` / `reply.compose` / `zalo.message.send` are not in the real registry yet.
 */
// [2026-10-17 03:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K1/K2 — test.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { executorSchema, loadExecutorRegistry, type Executor } from "../executors/executor-registry.js";
import { parseUserWorkspace, type UserWorkspace } from "../brain-core/identity/user-workspace.js";
import { skillContractOf, twinSkillCheck, TWIN_SKILL_CONTRACT } from "./twin-skill.js";
import { executorReadiness, offerableExecutors, skillReadiness, type ReadinessHealth } from "./skill-readiness.js";

const ex = (o: Partial<Executor> & Pick<Executor, "id" | "connector" | "risk" | "side_effect">): Executor =>
  executorSchema.parse({
    contract: "executor-registry@1",
    label: o.id,
    confirm: o.risk === "R0" ? "never" : "always",
    audience: ["owner"],
    schedulable: false,
    binding: { transport: "cell" },
    status: "verified",
    evidence: "fixture",
    ...o,
  });

const REG: Executor[] = [
  ex({ id: "gmail.list", connector: "gmail", risk: "R0", side_effect: "read", binding: { transport: "composio", slug: "GMAIL_FETCH_EMAILS", op: "gmail.list" } }),
  ex({ id: "order.extract", connector: "cell", risk: "R0", side_effect: "read" }),
  ex({ id: "sheets.values.append", connector: "sheets", risk: "R1", side_effect: "draft", status: "coded", evidence: undefined, binding: { transport: "composio", slug: "GOOGLESHEETS_SPREADSHEETS_VALUES_APPEND", op: "sheets.append" } }),
  ex({ id: "sheets.values.get", connector: "sheets", risk: "R0", side_effect: "read", binding: { transport: "composio", slug: "GOOGLESHEETS_VALUES_GET", op: "sheets.get" } }),
  ex({ id: "contact.suggest", connector: "zalo_personal", risk: "R0", side_effect: "read" }),
  ex({ id: "reply.compose", connector: "zalo_personal", risk: "R1", side_effect: "draft" }),
  ex({ id: "zalo.message.send", connector: "zalo_personal", risk: "R2", side_effect: "external_send" }),
  ex({ id: "harness.job.request", connector: "cell", risk: "R1", side_effect: "draft", mode: "deep_analysis" }),
];

const SW_C = () => ({
  contract: TWIN_SKILL_CONTRACT,
  skill_id: "don-hang-tu-gmail",
  name: "Xử lý đơn & xác nhận Zalo",
  version: 1,
  body_hash: "0123456789abcdef",
  owner: { user_ref: "a".repeat(64), visibility: "private" },
  status: "draft",
  intent: { examples: ["có đơn mới trong Gmail thì ghi sổ và nhắn khách"] },
  inputs: { required: ["sheet_binding"], defaults: {} },
  connectors: [
    { id: "gmail", executors: ["gmail.list"] },
    { id: "cell", executors: ["order.extract"] },
    { id: "sheets", executors: ["sheets.values.append", "sheets.values.get"] },
    { id: "zalo_personal", executors: ["contact.suggest", "reply.compose", "zalo.message.send"] },
  ],
  steps: [
    { id: "read_mail", executor: "gmail.list" },
    { id: "parse_order", executor: "order.extract", input_from: "read_mail", each: true, max_each: 20 },
    { id: "write_order", executor: "sheets.values.append", input_from: "parse_order", binding: "$inputs.sheet_binding", dedupe_by: "source_ref" },
    { id: "verify_write", executor: "sheets.values.get", verify_of: "write_order" },
    { id: "suggest_who", executor: "contact.suggest", input_from: "verify_write" },
    { id: "compose_reply", executor: "reply.compose", input_from: "verify_write", template: "order_confirm_v1" },
    { id: "send_zalo", executor: "zalo.message.send", input_from: "compose_reply", to: { pick_at_approval: "suggest_who" } },
  ],
  policy: { approvals: [], auto_r1: false },
  result: { outputs: ["rows_written"], evidence: { write_order: "row_ref" } },
});

const codes = (c: { errors: { code: string }[] }) => c.errors.map((e) => e.code).sort();

describe("twin-skill@1 checker (S117-K1)", () => {
  it("the doc-20 SW-C skill passes and the R2 send is added to approvals (R-SKILL-6)", () => {
    const c = twinSkillCheck(SW_C(), REG);
    assert.deepEqual(c.errors, []);
    assert.equal(c.ok, true);
    assert.deepEqual(c.skill?.policy.approvals, ["send_zalo"]);
    assert.ok(c.warnings.some((w) => w.code === "approval_added" && w.step === "send_zalo"));
  });

  it("shape errors stop before any rule", () => {
    const c = twinSkillCheck({ ...SW_C(), contract: "skill-plan@1" }, REG);
    assert.equal(c.ok, false);
    assert.deepEqual(codes(c), ["schema"]);
    assert.equal(c.skill, null);
  });

  it("unknown / undeclared / not-built executors are errors, never silently accepted (R-SKILL-3)", () => {
    const s = SW_C();
    s.steps[0].executor = "gmail.purge";
    s.connectors[3].executors = ["contact.suggest", "reply.compose"];
    const reg = REG.map((e) => (e.id === "contact.suggest" ? { ...e, status: "planned" as const } : e));
    assert.deepEqual(codes(twinSkillCheck(s, reg)), ["executor_not_built", "undeclared_executor", "unknown_executor"]);
  });

  it("input_from / verify_of must point at an EARLIER step (R-SKILL-7)", () => {
    const s = SW_C();
    s.steps[1].input_from = "write_order";
    assert.ok(codes(twinSkillCheck(s, REG)).includes("input_from_order"));
  });

  it("a sheet write without dedupe_by is refused (R-SKILL-11)", () => {
    const s = SW_C();
    delete (s.steps[2] as { dedupe_by?: string }).dedupe_by;
    assert.deepEqual(codes(twinSkillCheck(s, REG)), ["dedupe_missing"]);
  });

  it("a send fed by raw data (not reply.compose) is refused (R-SKILL-9)", () => {
    const s = SW_C();
    s.steps[6].input_from = "parse_order";
    assert.ok(codes(twinSkillCheck(s, REG)).includes("send_source"));
  });

  it("a send with no chosen recipient is refused; recipient is never taken from content (R-SKILL-10)", () => {
    const s = SW_C();
    delete (s.steps[6] as { to?: unknown }).to;
    assert.deepEqual(codes(twinSkillCheck(s, REG)), ["recipient"]);
  });

  it("a send after an unverified write is refused", () => {
    const s = SW_C();
    s.steps.splice(3, 1); // drop verify_write
    for (const st of s.steps) if (st.input_from === "verify_write") st.input_from = "write_order";
    assert.ok(codes(twinSkillCheck(s, REG)).includes("verify_before_send"));
  });

  it("each is only for R0/R1 steps with max_each", () => {
    const s = SW_C();
    delete (s.steps[1] as { max_each?: number }).max_each;
    assert.deepEqual(codes(twinSkillCheck(s, REG)), ["each_limit"]);
  });

  it("reply.compose needs a versioned template", () => {
    const s = SW_C();
    delete (s.steps[5] as { template?: string }).template;
    assert.deepEqual(codes(twinSkillCheck(s, REG)), ["template"]);
  });

  it("personal values in defaults are refused (phone / email never stored in a skill)", () => {
    const s = SW_C();
    (s.inputs.defaults as Record<string, string>).phone = "x";
    assert.ok(codes(twinSkillCheck(s, REG)).includes("personal_value"));
  });

  it("too many steps for max_steps", () => {
    const s = SW_C();
    (s.policy as { max_steps?: number }).max_steps = 3;
    assert.ok(codes(twinSkillCheck(s, REG)).includes("too_many_steps"));
  });

  it("does not mutate the caller's object", () => {
    const s = SW_C();
    twinSkillCheck(s, REG);
    assert.deepEqual(s.policy.approvals, []);
  });

  it("reads both contracts while skill-plan@1 is supported (D117-1)", () => {
    assert.equal(skillContractOf({ contract: "twin-skill@1.0.0" }), "twin-skill@1");
    assert.equal(skillContractOf({ contract: "skill-plan@1" }), "skill-plan@1");
    assert.equal(skillContractOf(null), "unknown");
  });

  it("works against the REAL registry for executors that exist there", () => {
    const real = loadExecutorRegistry();
    assert.deepEqual(real.errors, []);
    const skill = {
      ...SW_C(),
      connectors: [{ id: "sheets", executors: ["sheets.values.append", "sheets.values.get"] }],
      steps: [
        { id: "write_order", executor: "sheets.values.append", dedupe_by: "source_ref" },
        { id: "verify_write", executor: "sheets.values.get", verify_of: "write_order" },
      ],
    };
    assert.deepEqual(twinSkillCheck(skill, real.executors).errors, []);
  });
});

const WS = (patch: Partial<UserWorkspace> = {}): UserWorkspace => {
  const p = parseUserWorkspace({
    contract: "user-workspace@1.0.0",
    user_ref: "b".repeat(64),
    rev: 1,
    profile: { display: "Chủ", placeholder: false, role: "shop_owner", contacts: {}, timezone: "Asia/Ho_Chi_Minh", locale: "vi" },
    plan: { tier: "pro", max_risk: "R3", limits: {} },
    modules: [],
    modes: ["notebook"],
    assistants: [{ kind: "zalo_personal", account_id: "acc-1", own: true, level: "R3" }],
    connections: [
      { connector: "gmail", ref: "g1", own: true, level: "R3", default: true, label: "Gmail chính" },
      { connector: "sheets", ref: "s1", own: true, level: "R3", default: true },
    ],
    workspace: { notebooks: [], skills: [], workflows: [], settings: { report_hour: 8, report_on: false } },
    off: [],
  });
  assert.ok(p.ok, p.ok ? "" : p.message);
  return { ...(p as { value: UserWorkspace }).value, ...patch };
};
const H: ReadinessHealth = { composio: true, harness: true, site_executors: null };
const STEPS = SW_C().steps.map((s) => ({ id: s.id, executor: s.executor }));

describe("skill readiness (S117-K2)", () => {
  it("SW-C for a fully connected owner: needs_validation (sheets append only `coded`), send flagged for approval", () => {
    const r = skillReadiness(STEPS, REG, WS(), H);
    assert.equal(r.state, "needs_validation");
    assert.equal(r.needs_approval, true);
    assert.equal(r.steps.find((s) => s.step === "write_order")?.state, "needs_validation");
    assert.equal(r.steps.find((s) => s.step === "read_mail")?.state, "ready");
    assert.deepEqual(r.steps.find((s) => s.step === "read_mail")?.uses, { ref: "g1", label: "Gmail chính", noted: false });
  });

  it("no Gmail connection ⇒ setup_required (the card shows 'Cần kết nối', it is not hidden)", () => {
    const r = skillReadiness(STEPS, REG, WS({ connections: WS().connections.filter((c) => c.connector !== "gmail") }), H);
    assert.equal(r.state, "setup_required");
    assert.deepEqual(r.steps[0].reasons, ["not_connected"]);
  });

  it("paused connection ⇒ connection_paused; paused assistant blocks Zalo steps", () => {
    const ws = WS();
    ws.connections = ws.connections.map((c) => (c.connector === "gmail" ? { ...c, status: "paused" as const } : c));
    ws.assistants = ws.assistants.map((a) => ({ ...a, status: "paused" as const }));
    const r = skillReadiness(STEPS, REG, ws, H);
    assert.deepEqual(r.steps[0].reasons, ["connection_paused"]);
    assert.deepEqual(r.steps.find((s) => s.step === "send_zalo")?.reasons, ["connection_paused"]);
  });

  it("Composio off ⇒ unsupported (not the person's fault, no 'connect app' button)", () => {
    const r = skillReadiness(STEPS, REG, WS(), { ...H, composio: false });
    assert.equal(r.state, "unsupported");
    assert.deepEqual(r.steps[0].reasons, ["transport_off"]);
  });

  it("level / plan ceiling / switched off / missing mode ⇒ setup_required", () => {
    const low = WS();
    low.assistants = low.assistants.map((a) => ({ ...a, level: "R1" as const }));
    assert.deepEqual(executorReadiness(REG[6], "zalo.message.send", low, H).reasons, ["level_too_low"]);
    assert.ok(executorReadiness(REG[6], "zalo.message.send", WS({ plan: { tier: "free", max_risk: "R1", limits: {} } }), H).reasons.includes("plan_ceiling"));
    assert.deepEqual(executorReadiness(REG[0], "gmail.list", WS({ off: ["gmail"] }), H).reasons, ["switched_off"]);
    assert.deepEqual(executorReadiness(REG[7], "harness.job.request", WS(), H).reasons, ["mode_not_granted"]);
  });

  it("unknown executor, breaker open, site tool missing ⇒ unsupported", () => {
    assert.deepEqual(executorReadiness(undefined, "x.y", WS(), H).reasons, ["not_in_registry"]);
    assert.deepEqual(executorReadiness(REG[0], "gmail.list", WS(), { ...H, open_breakers: ["gmail"] }).reasons, ["breaker_open"]);
    const site = ex({ id: "commerce.search_products", connector: "site", risk: "R0", side_effect: "read", binding: { transport: "site_mcp" } });
    assert.equal(executorReadiness(site, site.id, WS(), { ...H, site_executors: [] }).state, "unsupported");
    assert.equal(executorReadiness(site, site.id, WS(), H).state, "ready");
  });

  it("offerableExecutors drops only unsupported ones (compiler input, doc 20 §2.3)", () => {
    const ids = offerableExecutors(REG, WS(), { ...H, composio: false }).map((r) => r.executor);
    assert.ok(!ids.includes("gmail.list"));
    assert.ok(ids.includes("reply.compose"));
  });

  it("a plain member is held to R0 like the per-person executor list (D116-38)", () => {
    const member = WS();
    member.profile = { ...member.profile, role: "member" };
    assert.deepEqual(executorReadiness(REG[0], "gmail.list", member, H).reasons, []);
    assert.ok(executorReadiness(REG[6], "zalo.message.send_other", member, H).reasons.includes("plan_ceiling"));
    assert.equal(executorReadiness(REG[2], "sheets.values.append", member, H).state, "setup_required");
  });

  it("never returns an address — only ref + label", () => {
    const r = skillReadiness(STEPS, REG, WS(), H);
    assert.ok(!/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(JSON.stringify(r)));
  });
});
