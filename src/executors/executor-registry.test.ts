/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-16 04:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB0 — executor-registry@1: nạp được, luật bậc, và KHÔNG lệch danh sách trắng Composio (READ_OPS / bizcityWriteKinds)
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { READ_OPS, bizcityWriteKinds } from "../composio/composio-catalog.js";
import { TOOL_DEFINITIONS } from "../agent/tools/tool-catalog.js";
import { TOOL_AUDIENCE } from "../channel-hook/channel-audience.js";
import { TASK_TOOLS } from "../brain-core/activity/meter-registry.js";
import { taskLabelOf } from "../brain-core/activity/activity-day.js";
import { loadExecutorRegistry, registryRuleErrors, registryWarnings, customerMayUse, type Executor } from "./executor-registry.js";

const { executors, errors } = loadExecutorRegistry();
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const byId = (id: string): Executor => {
  const e = executors.find((x) => x.id === id);
  assert.ok(e, `thiếu executor ${id}`);
  return e;
};

describe("PHASE-0.116 executor-registry@1", () => {
  it("R1 mọi file nạp được, tên file = id, không lỗi luật bậc / xác nhận / bằng chứng", () => {
    assert.deepEqual(errors, []);
    assert.ok(executors.length >= 70);
    assert.deepEqual(registryRuleErrors(executors), []);
  });

  it("R2 mọi lần gửi ra ngoài qua bên thứ ba (Composio, site) đều có đối soát (reconcile) trỏ tới một executor ĐỌC có trong registry", () => {
    assert.deepEqual(registryWarnings(executors), []);
    for (const e of executors.filter((x) => x.reconcile)) {
      assert.equal(byId(e.reconcile!.via).risk, "R0", `${e.id} đối soát bằng executor đọc`);
    }
  });

  it("R3 mọi op của READ_OPS có đúng một executor R0 khớp slug; không executor nào nhận slug của op không tồn tại", () => {
    for (const [op, def] of Object.entries(READ_OPS)) {
      const hit = executors.filter((e) => e.binding.op === op);
      assert.equal(hit.length, 1, `op ${op} phải có đúng một executor`);
      assert.equal(hit[0].binding.slug, def.slug, `${hit[0].id}: slug lệch catalog`);
      assert.equal(hit[0].risk, "R0");
      assert.equal(hit[0].side_effect, "read");
    }
  });

  it("R4 mọi kind ghi của bizcityWriteKinds có đúng một executor R2 khớp slug (gmail.* chưa vào catalog thì phải ở trạng thái planned)", () => {
    const kinds = bizcityWriteKinds({ fbPublish: true });
    for (const [op, def] of Object.entries(kinds)) {
      const hit = executors.filter((e) => e.binding.op === op);
      assert.equal(hit.length, 1, `kind ${op} phải có đúng một executor`);
      assert.equal(hit[0].binding.slug, def.slug, `${hit[0].id}: slug lệch catalog`);
      assert.equal(hit[0].risk, op.startsWith("sheets.") ? "R1" : "R2"); // [2026-10-16 10:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S2: ghi sổ vào bảng tính CỦA CHÍNH người dùng = R1
    }
    const known = new Set([...Object.keys(READ_OPS), ...Object.keys(kinds)]);
    for (const e of executors.filter((x) => x.binding.transport === "composio" && !known.has(x.binding.op!))) {
      assert.equal(e.status, "planned", `${e.id}: op ${e.binding.op} chưa có trong catalog nên chỉ được planned`);
    }
  });

  it("R5 'verified' chỉ cho executor đã có bằng chứng chạy thật; kết nối chưa gọi thật (Gmail, Drive, bình luận, đăng bài) vẫn planned", () => {
    const verified = executors.filter((e) => e.status === "verified").map((e) => e.id).sort();
    assert.deepEqual(verified, ["commerce.search_products", "fb.conversation.list", "fb.message.list", "fb.messenger.send", "fb.page.list", "gmail.send", "order.pay_info", "order.place"]); // [2026-10-16 11:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB4: gmail.send đã gửi thật (chủ báo)
    // có mã + unit nhưng chưa ca thật ⇒ coded (không "verified"); chưa có mã ⇒ planned
    for (const id of ["gmail.list", "gmail.get", "drive.find", "drive.meta", "fb.comment.list", "fb.comment.reply", "fb.post.create", "fb.page.permissions", "fb.messenger.send_media", "order.status"]) assert.equal(byId(id).status, "coded", id);
    for (const id of ["gmail.draft"]) assert.equal(byId(id).status, "planned", id);
    assert.ok(executors.filter((e) => e.binding.transport === "cell").every((e) => e.status === "coded"), "tool gốc của cell: có mã, chưa ca thật được ghi lại");
  });

  it("R6 Gmail ghi theo Q-TOS-3: nháp (R1) tách khỏi gửi (R2); gửi luôn xác nhận, không theo lịch, không standing", () => {
    assert.equal(byId("gmail.draft").risk, "R1");
    const send = byId("gmail.send");
    assert.deepEqual([send.risk, send.confirm, send.schedulable, send.standing], ["R2", "always", false, undefined]);
  });

  it("R6b order.place: R3 hai bước, khách dùng được, đối soát bằng order.status, điểm 10 khớp bảng điểm; khách KHÔNG dùng được gửi (R2) hay R3 một bước", async () => {
    const place = byId("order.place");
    assert.deepEqual([place.risk, place.confirm, place.two_step, place.schedulable, place.side_effect], ["R3", "always", true, false, "money"]);
    assert.ok(place.audience.includes("customer"));
    assert.equal(place.reconcile?.via, "order.status");
    const { taskPointsOf } = await import("../brain-core/activity/job-points.js");
    const { taskLabelOf } = await import("../brain-core/activity/activity-day.js");
    assert.equal(place.meter?.label, "đơn hàng");
    assert.equal(taskLabelOf("order.place"), place.meter?.label, "nhãn việc của cell trùng nhãn registry");
    assert.equal(taskPointsOf(place.meter!.label), 10);
    const asSend = { ...clone(byId("fb.messenger.send")), audience: ["owner", "customer"] } as Executor;
    assert.ok(registryRuleErrors([asSend]).some((m) => /customer/.test(m)));
    const oneStep = { ...clone(place), two_step: false } as Executor;
    assert.ok(registryRuleErrors([oneStep]).some((m) => /customer/.test(m)));
    assert.ok(registryRuleErrors([{ ...clone(byId("drive.find")), two_step: true } as Executor]).some((m) => /two_step/.test(m)));
  });

  // ===== PHASE-0.116 S116-B2: registry ↔ catalog tool gốc của cell (70 tool). Mục đích: sáu bảng khai theo tên tool không lệch nhau và lệch registry =====
  const defs = TOOL_DEFINITIONS as unknown as { key: string; group: "read" | "action" | "journal"; mode?: string; ownerOnly?: boolean; runsInScheduledTurn?: boolean }[];
  /** tool bọc: một tool của cell điều khiển NHIỀU executor (đọc / soạn / duyệt qua Composio) */
  // [2026-10-17 11:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-L12: create_landing_page is the one door of two site executors (cf7.form.create builds the form, wp.landing.draft builds the page)
  // [2026-11-14 07:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 7 — biz_query (CORE_TOOLSET) is ONE door of the four biz_* executors (each keeps its own mode; the kind is
  // gated per mode inside the tool via coreMergedOk) ⇒ a wrapper here, and C5 compares modes per kind, not for the host
  const MERGED_HOSTS = new Set(["biz_query"]);
  const WRAPPER_TOOLS = new Set(["connected_apps_read", "connected_apps_draft", "connected_apps_approve", "create_landing_page", ...MERGED_HOSTS]);
  const claimsOf = (tool: string): Executor[] => executors.filter((e) => e.cell_tools.includes(tool));

  it("C1 mọi tool gốc của cell có executor nhận; chỉ tool bọc được nhiều executor nhận; không executor nhận tool không tồn tại", () => {
    const keys = new Set(defs.map((d) => d.key));
    for (const d of defs) {
      const c = claimsOf(d.key);
      assert.ok(c.length >= 1, `tool ${d.key} chưa có executor`);
      if (!WRAPPER_TOOLS.has(d.key)) assert.equal(c.length, 1, `tool ${d.key} bị ${c.map((e) => e.id).join(", ")} cùng nhận`);
    }
    for (const e of executors) for (const t of e.cell_tools) assert.ok(keys.has(t), `${e.id} nhận tool lạ ${t}`);
  });

  it("C2 khán giả khớp channel-audience (cùng tập) và tool ownerOnly chỉ cho chủ", () => {
    for (const d of defs) {
      const want = [...TOOL_AUDIENCE[d.key].audience].sort().join("+");
      for (const e of claimsOf(d.key)) assert.equal([...e.audience].sort().join("+"), want, `${e.id} ↔ tool ${d.key}`);
      if (d.ownerOnly) for (const e of claimsOf(d.key)) assert.deepEqual(e.audience, ["owner"], `${d.key} ownerOnly`);
    }
  });

  it("C3 nhóm đọc ⇒ executor R0; nhóm hành động ⇒ executor ≥ R1 (một từ vựng thay 'group', 'read_only', 'effect')", () => {
    for (const d of defs) {
      for (const e of claimsOf(d.key)) {
        if (d.group === "read") assert.equal(e.risk, "R0", `${d.key} (đọc) ↔ ${e.id}`);
        else assert.notEqual(e.risk, "R0", `${d.key} (hành động) ↔ ${e.id}`);
      }
    }
  });

  it("C4 chạy được trong lượt lịch (runsInScheduledTurn) khớp schedulable của executor", () => {
    for (const d of defs) for (const e of claimsOf(d.key)) assert.equal(e.schedulable, d.runsInScheduledTurn !== false, `${d.key} ↔ ${e.id}`);
  });

  it("C5 mode của tool = mode của executor (tool không mode ⇒ executor không mode)", () => {
    for (const d of defs) for (const e of claimsOf(d.key)) if (!MERGED_HOSTS.has(d.key)) assert.equal(e.mode, d.mode, `${d.key} ↔ ${e.id}`);
  });

  it("C6 bảng điểm: tool trong TASK_TOOLS ⇒ executor có nhãn điểm khớp taskLabelOf; executor có nhãn ⇒ có tool / op nằm trong TASK_TOOLS; mọi mục TASK_TOOLS có executor", () => {
    for (const t of TASK_TOOLS) {
      const hit = executors.filter((e) => e.cell_tools.includes(t) || e.binding.op === t);
      assert.ok(hit.length >= 1, `TASK_TOOLS có ${t} mà registry không có executor`);
      for (const e of hit) assert.equal(e.meter?.label, taskLabelOf(t), `${e.id} nhãn điểm của ${t}`);
    }
    for (const e of executors.filter((x) => x.meter)) {
      assert.ok(e.cell_tools.some((t) => TASK_TOOLS.has(t)) || (e.binding.op !== undefined && TASK_TOOLS.has(e.binding.op)), `${e.id} có nhãn điểm nhưng không việc nào trong TASK_TOOLS`);
    }
  });

  it("C7 khách (customer) dùng được executor nào khớp luật customerMayUse; mọi executor khách dùng được mà không phải R0 đều có phạm vi hoặc hai bước", () => {
    for (const e of executors) if (e.audience.includes("customer")) assert.ok(customerMayUse(e), e.id);
    const nonRead = executors.filter((e) => e.audience.includes("customer") && e.risk !== "R0").map((e) => e.id).sort();
    assert.ok(nonRead.includes("order.place") && nonRead.includes("zalo.message.reply") && nonRead.includes("memory.save"));
    assert.ok(!nonRead.includes("zalo.group.manage") && !nonRead.includes("fb.messenger.send"), "quản trị nhóm và gửi Facebook không bao giờ cho khách");
  });

  it("R7 luật bắt đúng các lỗi (đột biến trên bản sao): bậc ↔ tác động, R2 never, R3 hạ xác nhận, lịch, khách ở R2, verified thiếu bằng chứng, composio thiếu slug, đối soát tự trỏ", () => {
    const base = clone(byId("fb.messenger.send"));
    const bad = (patch: Partial<Executor>): string[] => registryRuleErrors([{ ...clone(base), ...patch } as Executor]);
    assert.ok(bad({ side_effect: "read" }).some((m) => /không khớp bậc/.test(m)));
    // [2026-10-16 11:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B4 (Q118-9, chung với 0.117 S117-R7): publish chỉ thuộc R2, account_access chỉ thuộc R3; chéo bậc vẫn bị chặn
    assert.ok(bad({ risk: "R1", side_effect: "publish" }).some((m) => /không khớp bậc/.test(m)));
    assert.ok(bad({ risk: "R2", side_effect: "account_access" }).some((m) => /không khớp bậc/.test(m)));
    assert.ok(bad({ risk: "R2", side_effect: "money" }).some((m) => /không khớp bậc/.test(m)));
    assert.ok(!bad({ risk: "R2", side_effect: "publish" }).some((m) => /không khớp bậc/.test(m)));
    assert.ok(!bad({ risk: "R3", side_effect: "account_access", confirm: "always" }).some((m) => /không khớp bậc/.test(m)));
    assert.ok(bad({ confirm: "never", standing: undefined }).some((m) => /confirm=never/.test(m)));
    assert.ok(bad({ risk: "R3", side_effect: "money", standing: "x" }).some((m) => /R3 không bao giờ/.test(m)));
    assert.ok(registryRuleErrors([{ ...clone(byId("order.place")), schedulable: true } as Executor]).some((m) => /schedulable/.test(m)), "R3 không bao giờ theo lịch");
    assert.ok(bad({ schedulable: true, standing: undefined, confirm: "always" }).some((m) => /R2 chỉ schedulable/.test(m)), "R2 theo lịch phải khai standing");
    assert.ok(bad({ audience: ["customer"] }).some((m) => /customer/.test(m)));
    assert.ok(bad({ evidence: undefined }).some((m) => /evidence/.test(m)));
    assert.ok(bad({ binding: { transport: "composio" } }).some((m) => /slug/.test(m)));
    assert.ok(bad({ reconcile: { via: "fb.messenger.send", match: ["text"], window_s: 60 } }).some((m) => /chính nó/.test(m)));
    assert.ok(bad({ reconcile: { via: "khong.ton.tai", match: ["text"], window_s: 60 } }).some((m) => /không có trong registry/.test(m)));
    assert.deepEqual(registryRuleErrors([clone(base), clone(base)]).filter((m) => /id trùng/.test(m)).length, 1);
  });
});

// [2026-10-18 01:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A2-1 (S121-K3, I-9) — every executor that changes something says whether it leaves a row in the person's book
describe("PHASE-0.121 A2-1 executor journal declaration", () => {
  it("all non-read executors declare journal; on_done kinds exist in the site's journal-kinds", async () => {
    const fsx = await import("node:fs");
    const pathx = await import("node:path");
    const { fileURLToPath: f2p } = await import("node:url");
    const { loadExecutorRegistry, registryRuleErrors } = await import("./executor-registry.js");
    const { executors, errors } = loadExecutorRegistry();
    assert.deepEqual(errors, []);
    assert.deepEqual(registryRuleErrors(executors), []);
    const kindsFile = pathx.resolve(pathx.dirname(f2p(import.meta.url)), "../../../core/kg-hub/contracts/JOURNAL-KINDS-v1.json");
    const known = new Set(Object.keys((JSON.parse(fsx.readFileSync(kindsFile, "utf8")) as { kinds: Record<string, unknown> }).kinds));
    for (const e of executors) {
      if (e.side_effect === "read") continue;
      assert.ok(e.journal, `${e.id} khai journal`);
      if (e.journal!.when !== "never") assert.ok(known.has(e.journal!.kind!), `${e.id}: kind ${e.journal!.kind} có trong JOURNAL-KINDS-v1.json`);
    }
    assert.equal(executors.find((e) => e.id === "document.file.capture")?.journal?.kind, "common.document");
    assert.equal(executors.find((e) => e.id === "zalo.message.reply")?.journal?.when, "never");
  });

  // [2026-10-21 11:23 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 R103-01 / R116-03 — rows the site writes itself are declared `by_site` (no second row from the cell)
  it("by_site: order, published page and person-made sheet rows are written by the site", async () => {
    const { loadExecutorRegistry, registryRuleErrors } = await import("./executor-registry.js");
    const ex = loadExecutorRegistry().executors;
    const by = (id: string) => ex.find((e) => e.id === id)?.journal;
    assert.deepEqual(by("order.place"), { when: "by_site", kind: "biz.order" });
    assert.deepEqual(by("wp.page.publish"), { when: "by_site", kind: "mkt.page.output" });
    assert.deepEqual(by("twinsheet.create"), { when: "by_site", kind: "sheet.define" });
    const base = ex.find((e) => e.id === "order.place")!;
    assert.match(registryRuleErrors([{ ...base, journal: { when: "by_site" } }]).join("\n"), /by_site cần kind/);
  });

  it("the rule catches a missing or half declaration", async () => {
    const { loadExecutorRegistry, registryRuleErrors } = await import("./executor-registry.js");
    const base = loadExecutorRegistry().executors.find((e) => e.id === "journal.note")!;
    const { journal: _j, ...noJournal } = base;
    assert.match(registryRuleErrors([noJournal as typeof base]).join("\n"), /phải khai journal/);
    assert.match(registryRuleErrors([{ ...base, journal: { when: "on_done" } }]).join("\n"), /on_done cần kind/);
    assert.match(registryRuleErrors([{ ...base, journal: { when: "never" } }]).join("\n"), /never cần reason/);
  });
});
