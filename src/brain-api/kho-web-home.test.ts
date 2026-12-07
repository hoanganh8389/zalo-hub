/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-12-07 11:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q2/Q3/Q6 — a site with an active key but NO QR-logged Zalo number still reads its Kho (owner 07/12):
// the sweeps act as the web home's owner; the key's plan decides (Free inside its limits reads, expired / over the limit does not, and the row says why).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setupTestEnv } from "../shared/test-env-setup.js";

setupTestEnv();
const { khoPrincipalsOf, unsweptTenantsOf } = await import("./kho-principals.js");
const { capabilityDenyOf, planDenyOf, PLAN_CODE_PREFIX } = await import("./entry-meta-plan.js");
const { entryMetaSweepStatus, resetEntryMetaSweepStatus, sweepEntryMeta, sweepPlan, FAILED_MAX_TRIES, FAILED_RETRY_AFTER_MS } = await import("./entry-meta-sweep.js");
const { runEntryMetaJob } = await import("./entry-meta-extract.js");
const { buildToolCatalog } = await import("../agent/tools/tool-catalog-export.js");
const { JOURNAL_TOOL } = await import("./types.js");
type HubMcpResult = import("../brain-core/mcp/hub-mcp-client.js").HubMcpResult;

const H = (c: string) => c.repeat(64);
const num = (id: string, tenantId: number, owner = "1711", hash = H("a")) => ({ id, tenantId, enabled: true, ownerUserId: owner, ownerAgent: { enabled: true, principal: { userHash: hash } } }) as never;
const home = (tenantId: number, hash = H("b"), enabled = true) => ({ id: `web-${tenantId}`, tenantId, enabled: false, ownerUserId: "", ownerAgent: { enabled, principal: { userHash: hash }, staff: [{ uid: "web:9", userHash: H("c") }] } }) as never;
const listed = (items: unknown[]) => async () => ({ ok: true as const, result: { content: [{ type: "text", text: JSON.stringify({ ok: true, data: { items, total: items.length } }) }], structuredContent: { ok: true, data: { items, total: items.length } } } });

describe("PHASE-0.153 Kho of a site without a Zalo number", () => {
  it("khoPrincipalsOf: numbers as before; a tenant with no ready number goes through its web home (owner only); never both", () => {
    const p = khoPrincipalsOf([num("a1", 7), home(7), home(9), home(11, "zz"), num("x1", 12, ""), home(12), { ...(home(13) as object), id: "web-99" } as never, home(14, H("d"), false)]);
    assert.deepEqual(p.map((x) => `${x.tenantId}:${x.accountId}:${x.via}:${x.ownerKey}`), ["7:a1:number:1711", "9:web-9:web_home:web:owner", "12:web-12:web_home:web:owner"],
      "tenant 7 keeps its number; 9 + 12 (number without owner) via web home; 11 bad hash, 13 foreign web id, 14 block off ⇒ nothing");
    assert.equal(p[1]!.principalHash, H("b"), "the web home OWNER's hash, never a staff hash");
    const unswept = unsweptTenantsOf([num("a1", 7), home(11, "zz"), home(14, H("d"), false)], p.filter((x) => x.tenantId === 7));
    assert.deepEqual([...unswept.keys()], [11, 14]);
  });

  it("sweep: a web-home tenant gets pending + failed, never old never-read files; status says via web_home", async () => {
    resetEntryMetaSweepStatus();
    const calls: string[] = [];
    const pushed: string[] = [];
    await sweepEntryMeta({
      accounts: async () => [home(9)],
      call: (async (scope: { keyId: number; accountId: string; principalHash: string }, _n: string, args: Record<string, unknown>) => {
        calls.push(`${scope.accountId}:${args.meta_status}:${args.limit}`);
        assert.equal(scope.principalHash, H("b"));
        return args.meta_status === "pending" ? listed([{ ref_code: "TL-11779", meta: { status: "pending", by: { op: "reread", at: "2026-12-07T14:03:13Z" } } }])() : listed([])();
      }) as never,
      queue: (s, it, who) => (pushed.push(`${s.accountId}|${who.accountId}|${it.ref}`), "queued"),
      backfill: () => 20,
    });
    assert.deepEqual(calls, ["web-9:none:1", "web-9:pending:50", "web-9:failed:10"], "old files only COUNTED (limit 1, dashboard), never queued for the web home (doc 23 §10)");
    assert.deepEqual(pushed, ["web-9|web-9|TL-11779"]);
    const st = entryMetaSweepStatus().tenants.find((t) => t.tenant_id === 9);
    assert.equal(st?.via, "web_home");
  });

  it("sweep: a closed plan ⇒ only a person's pending rows (the job writes why), no failed retries this beat", async () => {
    resetEntryMetaSweepStatus();
    const calls: string[] = [];
    await sweepEntryMeta({
      accounts: async () => [num("a1", 7)],
      call: (async (_s: unknown, _n: string, args: Record<string, unknown>) => (calls.push(String(args.meta_status)), listed([])())) as never,
      queue: () => "queued",
      backfill: () => 20,
      planClosed: async () => "budget_exhausted",
    });
    assert.deepEqual(calls.filter((c) => c !== "none"), ["pending"]);
    assert.equal(entryMetaSweepStatus().tenants.find((t) => t.tenant_id === 7)?.plan_closed, "budget_exhausted");
  });

  it("sweepPlan: a row the PLAN refused is retried every hour without using up its tries; another failure still stops at the cap", () => {
    const at = "2026-12-07T10:00:00Z";
    const now = Date.parse(at) + FAILED_RETRY_AFTER_MS + 1000;
    const rows = [
      { ref_code: "TL-1", meta: { status: "failed", by: { at }, error: { code: `${PLAN_CODE_PREFIX}quota_reached` } } },
      { ref_code: "TL-2", meta: { status: "failed", by: { at }, error: { code: "no_text" } } },
    ];
    assert.deepEqual(sweepPlan(rows, "failed", now, () => FAILED_MAX_TRIES).map((p) => p.item.ref), ["TL-1"]);
  });

  it("plan refusals carry the four fields; an entry without a limit lets the read through", () => {
    assert.equal(planDenyOf("snapshot_missing").code, "plan_not_on_cell");
    assert.equal(planDenyOf("budget_exhausted").code, "plan_budget_exhausted");
    assert.equal(planDenyOf("key_expired").code, "plan_inactive");
    assert.equal(capabilityDenyOf({ allowed: false, reason: "quota_reached" }, "document")?.code, "plan_quota_reached");
    assert.match(capabilityDenyOf({ allowed: false, reason: "quota_reached" }, "document")!.message, /tài liệu/);
    assert.equal(capabilityDenyOf({ allowed: false, reason: "plan_excludes_tool" }, "image")?.code, "plan_excludes_read");
    assert.equal(capabilityDenyOf(undefined, "document"), null);
    assert.equal(capabilityDenyOf({ allowed: true, per_day: 20 }, "image"), null);
  });

  it("catalog: kho_read_document is published once, in its own group, metered per item (Hub Nhóm 3 shows /ngày)", () => {
    const c = buildToolCatalog("zh-test");
    const rows = c.tools.filter((t) => t.capability === "kho_read_document");
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.group, "kho");
    assert.equal(rows[0]!.unit, "item");
    assert.ok(c.groups.some((g) => g.key === "kho"));
  });
});

describe("PHASE-0.153 read-at-save obeys the plan", () => {
  const ok = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { content: [{ type: "text", text: JSON.stringify({ success: true, data }) }], structuredContent: { success: true, data }, isError: false } });
  const SCOPE = { keyId: 9, accountId: "web-9", principalHash: H("b"), turnId: "em-TL-1" };
  const WHO = { accountId: "web-9", threadId: "vault-sweep" };
  function rig() {
    const journal: { name: string; args: Record<string, unknown> }[] = [];
    const deps = {
      brain: {
        axis: { siteTools: [JOURNAL_TOOL.get, JOURNAL_TOOL.metaSet, JOURNAL_TOOL.vaultMaterialize].map((name) => ({ name })) },
        call: async (_s: unknown, name: string, args: Record<string, unknown>) => (journal.push({ name, args }), ok({ entry_id: 1, ref_code: "TL-1", rev: 1 })),
      },
      callSite: async (_s: unknown, name: string) => (name === "document.file.link" ? ok({ doc_code: "TL-1", file_name: "nq.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", url: "https://site.test/s/1" }) : ok({ doc_code: "TL-1", text_ready: false })),
      downloadDoc: async () => ({ data: Buffer.from("x"), fileName: "nq.docx" }),
      extract: async () => "Nghị quyết số 11 về kế hoạch năm 2026 của xã.",
      logRead: null,
      meterOcr: null,
      autoFile: null,
      now: () => new Date("2026-12-07T15:00:00Z"),
    };
    return { journal, deps };
  }

  it("refused by the plan ⇒ failed plan_* with message + hint, no download, no model call, nothing metered", async () => {
    const r = rig();
    let downloaded = 0;
    let metered = 0;
    const out = await runEntryMetaJob({ scope: SCOPE, ref: "TL-1", title: "nq.docx", who: WHO }, {
      ...r.deps,
      downloadDoc: async () => (downloaded++, { data: Buffer.from("x"), fileName: "nq.docx" }),
      generate: async () => assert.fail("no model call when the plan refuses"),
      planGate: async (i) => (assert.equal(i.kind, "document"), { ok: false, code: "plan_quota_reached", message: "Đã hết hạn mức đọc tài liệu hôm nay của gói.", hint: "Tệp tự đọc vào ngày mai." }),
      meterRead: async () => void metered++,
    });
    assert.equal(out.status, "failed");
    assert.equal(out.code, "plan_quota_reached");
    const meta = r.journal.find((c) => c.name === JOURNAL_TOOL.metaSet)!.args.meta as { status: string; error: { code: string; message: string; hint: string } };
    assert.equal(meta.status, "failed");
    assert.equal(meta.error.code, "plan_quota_reached");
    assert.ok(meta.error.message && meta.error.hint);
    assert.equal(downloaded, 0);
    assert.equal(metered, 0);
  });

  it("allowed ⇒ read as before and ONE unit of kho_read_document metered", async () => {
    const r = rig();
    const metered: string[] = [];
    const out = await runEntryMetaJob({ scope: SCOPE, ref: "TL-1", title: "nq.docx", who: WHO }, {
      ...r.deps,
      generate: async () => JSON.stringify({ about: "Nghị quyết kế hoạch năm 2026.", points: ["Kế hoạch năm 2026"] }),
      planGate: async () => ({ ok: true }),
      meterRead: async (m) => void metered.push(`${m.tenantId}|${m.accountId}|${m.ref}|${m.kind}`),
    });
    assert.equal(out.status, "done");
    assert.deepEqual(metered, ["9|web-9|TL-1|document"]);
  });
});
