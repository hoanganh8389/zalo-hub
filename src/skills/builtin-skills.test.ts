import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { loadExecutorRegistry } from "../executors/executor-registry.js";
import { TOOL_KEYS } from "../agent/tools/tool-registry.js";
import { BUILTIN_SKILLS, builtinDirectFirst, builtinHintLines, builtinPlan, builtinScenarioLanes, builtinSkillHints, skillMd } from "./builtin-skills.js";
import { SKILL_NAME_RE } from "../jobs/quest-contracts.js";

// [2026-10-23 11:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W2-2 — the 50 built-in skills (doc 52): data is sound, hints are hints (never pinned), off means off, fork body ok.

const ALL_TOOLS = new Set<string>(TOOL_KEYS);

describe("PHASE-0.130 W2-2 — built-in skills", () => {
  afterEach(() => {
    delete process.env.DISPATCH;
    delete process.env.SKILL_BUILTIN;
  });

  it("68 skills (R-DIRECT-FIRST +2: plan_to_word · plan_to_sheet), 11 scenarios × 4 stages, every stage has ≥ 1 skill, names are skill names, every step tool is a real cell tool and its executor is in the registry", () => {
    assert.equal(BUILTIN_SKILLS.length, 68);
    const lanes = builtinScenarioLanes();
    assert.equal(lanes.length, 11);
    for (const l of lanes) {
      assert.equal(l.stages.length, 4, l.id);
      for (const st of l.stages) assert.ok(st.skills.length >= 1, `${l.id}/${st.id} is empty`);
    }
    const execs = loadExecutorRegistry().executors;
    const exec = new Map(execs.map((e) => [e.id, e] as const));
    for (const s of BUILTIN_SKILLS) {
      assert.match(s.name, SKILL_NAME_RE);
      assert.ok(s.steps.length >= 2 && s.steps.length <= 6, s.name);
      for (const x of s.steps) {
        if (x.executor === "model.compose.text") { assert.equal(x.tool, ""); continue; } // PHASE-0.130 W5: the compose step has no tool
        const e = exec.get(x.executor);
        assert.ok(e, `${s.name}: ${x.executor} not in registry`);
        // a cell tool, or (executor with no cell tool, e.g. journal.entry.find) the site MCP tool the executor declares
        assert.ok(ALL_TOOLS.has(x.tool) || (e!.site_tools ?? []).includes(x.tool), `${s.name}: ${x.tool} is not a tool of ${x.executor}`);
      }
      const p = builtinPlan(s);
      assert.equal(p.steps.length, s.steps.length);
      assert.ok(p.triggers.includes(s.label));
    }
  });

  it("hints: the research sentence gets the research recipe; only recipes whose tools are ALL available; ≤ 2; lines name executors and roles", () => {
    const h = builtinSkillHints("nghiên cứu thị trường sữa Việt Nam rồi làm báo cáo word", ALL_TOOLS);
    assert.ok(h.length >= 1 && h.length <= 2);
    assert.equal(h[0]!.name, "market.research_report");
    const noWeb = new Set([...ALL_TOOLS].filter((t) => t !== "web_search"));
    assert.ok(!builtinSkillHints("nghiên cứu thị trường sữa Việt Nam rồi làm báo cáo word", noWeb).some((s) => s.name === "market.research_report"));
    const lines = builtinHintLines(h);
    assert.match(lines[0]!, /MẪU QUY TRÌNH CÓ SẴN/);
    assert.match(lines[1]!, /web\.search\.run.*document\.write\.create/);
    assert.deepEqual(builtinHintLines([]), []);
  });

  // [2026-10-24 06:07 PM Johnny Chu - Chu Hoàng Anh] R-DIRECT-FIRST (owner 18:0x) — the three roads the owner named, and only look-up / write / file skills are direct
  it("R-DIRECT-FIRST: contract = register sample → send it → read it → model writes → Word; research and plan put the Markdown step before the file; sending / posting / booking skills are never direct", () => {
    const by = (n: string) => BUILTIN_SKILLS.find((s) => s.name === n)!;
    assert.deepEqual(by("contract.new_customer").steps.map((x) => x.tool || "compose"), ["notebook_search", "send_document", "read_document", "compose", "create_word_document"]);
    assert.deepEqual(by("research.topic_report").steps.map((x) => x.tool || "compose"), ["web_search", "web_fetch", "compose", "create_word_document"]);
    assert.deepEqual(by("document.plan_to_word").steps.map((x) => x.tool || "compose"), ["compose", "create_word_document"]);
    assert.deepEqual(by("document.plan_to_sheet").steps.map((x) => x.tool || "compose"), ["compose", "create_excel_file"]);
    for (const n of ["contract.new_customer", "research.topic_report", "document.plan_to_word", "document.plan_to_sheet", "market.research_report"]) assert.equal(by(n).direct_first, true, n);
    for (const s of BUILTIN_SKILLS.filter((x) => x.direct_first)) {
      assert.ok(s.risk === "R0" || s.risk === "R1", `${s.name} ${s.risk}`);
      assert.ok(!s.steps.some((x) => /^(zalo|social|ledger|schedule|website|commerce|contacts|gmail|calendar)\./.test(x.capability)), s.name);
    }
    assert.equal(by("social.post_with_image").direct_first, false);
    assert.equal(builtinDirectFirst("soạn hợp đồng cho khách mới", ALL_TOOLS)?.name, "contract.new_customer");
    assert.equal(builtinDirectFirst("lập kế hoạch marketing tháng 11", ALL_TOOLS)?.name, "document.plan_to_word");
    assert.equal(builtinDirectFirst("hôm nay trời đẹp", ALL_TOOLS), null);
  });

  it("an ordinary sentence with no recipe words gets no hint", () => {
    assert.deepEqual(builtinSkillHints("chào em, hôm nay trời đẹp quá", ALL_TOOLS), []);
  });

  it("SKILL_BUILTIN=off or DISPATCH=off ⇒ no hint at all (q46 prompt)", () => {
    process.env.SKILL_BUILTIN = "off";
    assert.deepEqual(builtinSkillHints("nghiên cứu thị trường sữa và làm báo cáo word", ALL_TOOLS), []);
    delete process.env.SKILL_BUILTIN;
    process.env.DISPATCH = "off";
    assert.deepEqual(builtinSkillHints("nghiên cứu thị trường sữa và làm báo cáo word", ALL_TOOLS), []);
  });

  it("skillMd: Agent Skills frontmatter with allowed-tools and flat bizcity.* metadata, the steps as a numbered list", () => {
    const md = skillMd(BUILTIN_SKILLS.find((s) => s.name === "ledger.monthly_close")!);
    assert.match(md, /^---\nname: ledger-monthly_close\ndescription: /);
    assert.match(md, /allowed-tools: [a-z_ ]+\n/);
    assert.match(md, /bizcity\.scenario: ledger\n/);
    assert.match(md, /bizcity\.steps: twinsheet\.read@/);
    assert.match(md, /## Cách làm\n1\. /);
  });
});
