// [2026-10-18 04:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2a — book_record / book_void: "thu khách A 3 triệu" ⇒ ONE journal row now (no Google, no approval, no file), receipt with a code, "hủy <mã>" voids it
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bootWpTest, type WpTestContext } from "../../../wp-surface/wp-test-harness.js";
import type { TurnAxis } from "../../turn-axis.js";
import type { HubMcpResult } from "../../../brain-core/mcp/hub-mcp-client.js";

let ctx: WpTestContext;
let mod: typeof import("./book-record-tool.js");
before(async () => {
  ctx = await bootWpTest({});
  mod = await import("./book-record-tool.js");
});
after(async () => {
  await ctx.close();
});

const U = "a".repeat(64);
function axisOf(role: "owner" | "staff" | "customer", tools = ["journal.record", "journal.void"], tenantId = 7): TurnAxis {
  return { surface: "zalo_personal", role, modes: ["notebook"], blocks: [], userHash: U, traceId: "t1", tenantId, accountId: "100001", capture: { files: true, remember: true }, anchorMsgId: "m1", packsRead: [], captured: 0, rememberCalls: 0, siteTools: tools.map((name) => ({ name })) } as unknown as TurnAxis;
}
const ok = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { structuredContent: { success: true, data } } }) as unknown as HubMcpResult;
const refused = (message: string): HubMcpResult => ({ ok: true, result: { isError: true, structuredContent: { success: false, error: { code: "MCP_QUERY_INVALID", message } }, content: [{ type: "text", text: message }] } }) as unknown as HubMcpResult;

/** a fake site journal: rows by key, ref codes TC-<n> */
function fakeSite() {
  const rows = new Map<string, { id: number; kind: string; state: string }>();
  const calls: { name: string; args: Record<string, any> }[] = [];
  const PREFIX: Record<string, string> = { "fin.cash": "TC", "fin.debt": "CN", "task.progress": "TD", "task.todo": "VC", "fin.plan": "KH" };
  let fail = false;
  const callSite = async (_s: unknown, name: string, args: Record<string, any>): Promise<HubMcpResult> => {
    calls.push({ name, args });
    if (fail) return refused("Sổ ghi chép chưa sẵn sàng");
    if (name === "journal.record") {
      return ok({
        entries: (args.entries as any[]).map((e) => {
          const had = rows.get(e.idempotency_key);
          const r = had ?? { id: rows.size + 100, kind: e.kind, state: "captured" };
          rows.set(e.idempotency_key, r);
          return { idempotency_key: e.idempotency_key, entry_id: r.id, ref_code: `${PREFIX[e.kind]}-${r.id}`, status: had ? "exists" : "created" };
        }),
      });
    }
    if (name === "journal.void") {
      const r = [...rows.values()].find((x) => `${PREFIX[x.kind]}-${x.id}` === args.ref_code);
      if (!r) return refused("Không tìm thấy dòng sổ này.");
      const already = r.state === "void";
      r.state = "void";
      return ok({ ref_code: args.ref_code, state: "void", already });
    }
    return ok({});
  };
  return { rows, calls, callSite, setFail: (v: boolean) => { fail = v; } };
}
const run = (t: { execute?: unknown }, input: unknown) => (t.execute as (i: unknown) => Promise<unknown>)(input);
const text = (r: unknown) => (typeof r === "string" ? r : JSON.stringify(r));

describe("PHASE-0.117 book_record / book_void", () => {
  it("B1 'thu khách A 3 triệu' ⇒ ONE journal row, receipt with the TC- code, no Google / Sheet / file call, a Job with journal_row evidence", async () => {
    const site = fakeSite();
    const t = mod.createBookRecordTool({ axis: axisOf("owner"), batch: [{ text: "thu khách A 3 triệu, ghi sổ giúp anh" }] as never, isolated: false }, { scopeOf: () => ({ keyId: 7 }) as never, callSite: site.callSite });
    const r = text(await run(t, { book: "cashbook", entries: [{ type: "income", amount: "3 triệu", counterparty: "Khách A" }] }));
    assert.match(r, /^Đã ghi sổ thu chi: Thu 3\.000\.000 ₫ — Khách A · mã TC-100\./);
    assert.match(r, /hủy <mã>/);
    assert.deepEqual(site.calls.map((c) => c.name), ["journal.record"], "chỉ MỘT lời gọi: ghi sổ — không Google, không file");
    const e = site.calls[0]!.args.entries[0];
    assert.equal(e.kind, "fin.cash");
    assert.match(e.idempotency_key, /^job:cb_[0-9a-f]{16}$/);
    assert.equal("mirror" in e || "state" in e, false, "site tự đặt state captured + mirror off");
    const { getDb } = await import("../../../db/index.js");
    const job = await getDb().get<{ skill_id: string; status: string; job_id: string }>("SELECT skill_id, status, job_id FROM assistant_jobs WHERE tenant_id = 7 ORDER BY created_at DESC LIMIT 1", []);
    assert.equal(job?.skill_id, "ledger.record");
    assert.equal(job?.status, "completed_verified");
    const step = await getDb().get<{ evidence_json: string; executor_id: string }>("SELECT evidence_json, executor_id FROM assistant_job_steps WHERE job_id = ?", [job!.job_id]);
    assert.equal(step?.executor_id, "journal.entry.record");
    assert.equal(JSON.parse(step!.evidence_json)[0].kind, "journal_row");
    assert.equal(JSON.parse(step!.evidence_json)[0].ref, "journal:TC-100");
  });

  it("B2 the same words again ⇒ 'đã ghi trước đó', the same code, no second row", async () => {
    const site = fakeSite();
    const mk = () => mod.createBookRecordTool({ axis: axisOf("owner", undefined, 8), batch: [{ text: "chi 800 nghìn tiền ship" }] as never, isolated: false }, { scopeOf: () => ({ keyId: 8 }) as never, callSite: site.callSite });
    const input = { book: "cashbook", entries: [{ type: "expense", amount: "800 nghìn", category: "vận chuyển" }] };
    assert.match(text(await run(mk(), input)), /^Đã ghi sổ thu chi/);
    const again = text(await run(mk(), input));
    assert.match(again, /^Đã ghi trước đó rồi/);
    assert.match(again, /TC-100/);
    assert.equal(site.rows.size, 1);
  });

  it("B3 an unsure amount ⇒ NOTHING written, the assistant must ask again", async () => {
    const site = fakeSite();
    const t = mod.createBookRecordTool({ axis: axisOf("owner", undefined, 9), batch: [{ text: "thu khách B năm củ" }] as never, isolated: false }, { scopeOf: () => ({ keyId: 9 }) as never, callSite: site.callSite });
    const r = text(await run(t, { book: "cashbook", entries: [{ type: "income", amount: "năm củ" }] }));
    assert.match(r, /CHƯA ghi — cần hỏi lại/);
    assert.equal(site.calls.length, 0);
  });

  it("B4 the site refuses or has no journal door ⇒ an honest error that forbids a substitute file; nothing claimed", async () => {
    const site = fakeSite();
    site.setFail(true);
    const t = mod.createBookRecordTool({ axis: axisOf("owner", undefined, 10), batch: [{ text: "thu 1 triệu" }] as never, isolated: false }, { scopeOf: () => ({ keyId: 10 }) as never, callSite: site.callSite });
    const r = text(await run(t, { book: "cashbook", entries: [{ type: "income", amount: "1 triệu" }] }));
    assert.match(r, /CHƯA ghi được vào sổ/);
    assert.match(r, /KHÔNG tạo file Excel/);
    const none = mod.createBookRecordTool({ axis: axisOf("owner", ["journal.find"], 11), batch: [] as never, isolated: false }, { scopeOf: () => ({ keyId: 11 }) as never, callSite: site.callSite });
    assert.match(text(await run(none, { book: "cashbook", entries: [{ type: "income", amount: 1000 }] })), /Website chưa có sổ ghi chép mới/);
    const guest = mod.createBookRecordTool({ axis: axisOf("customer", undefined, 12), batch: [] as never, isolated: false }, { scopeOf: () => ({ keyId: 12 }) as never, callSite: site.callSite });
    assert.match(text(await run(guest, { book: "cashbook", entries: [{ type: "income", amount: 1000 }] })), /Chỉ chủ tài khoản hoặc nhân sự/);
  });

  it("B5 the other books: debts CN-, progress TD-, checklist VC-, plan KH-", async () => {
    const site = fakeSite();
    const cases: [string, Record<string, unknown>, RegExp][] = [
      ["debts", { kind: "open", direction: "receivable", party: "Lan", amount: "3 triệu" }, /^Đã ghi sổ công nợ: Lan NỢ mình 3\.000\.000 ₫ · mã CN-/],
      ["progress", { subject: "Làm website", percent: 60 }, /^Đã ghi sổ tiến độ: Làm website: 60% \(đang làm\) · mã TD-/],
      ["checklist", { title: "Gọi khách Lan" }, /^Đã ghi sổ việc cần làm: ☐ Gọi khách Lan · mã VC-/],
      ["plan", { name: "Doanh thu", metric: "income", target: "20 triệu", month: "2026-10" }, /^Đã ghi sổ kế hoạch: Kế hoạch “Doanh thu”: THU 20\.000\.000 ₫ .* · mã KH-/],
    ];
    for (const [book, entry, re] of cases) {
      const t = mod.createBookRecordTool({ axis: axisOf("owner", undefined, 13), batch: [{ text: `ghi ${book}` }] as never, isolated: false }, { scopeOf: () => ({ keyId: 13 }) as never, callSite: site.callSite });
      assert.match(text(await run(t, { book, entries: [entry] })), re, book);
    }
  });

  it("B6 book_void: only a code the person TYPED; voids once, then 'đã hủy từ trước'; a wrong code is refused", async () => {
    const site = fakeSite();
    const rec = mod.createBookRecordTool({ axis: axisOf("owner", undefined, 14), batch: [{ text: "thu 2 triệu" }] as never, isolated: false }, { scopeOf: () => ({ keyId: 14 }) as never, callSite: site.callSite });
    await run(rec, { book: "cashbook", entries: [{ type: "income", amount: "2 triệu" }] });
    const v = (said: string) => mod.createBookVoidTool({ axis: axisOf("owner", undefined, 14), batch: [{ text: said }] as never, isolated: false }, { scopeOf: () => ({ keyId: 14 }) as never, callSite: site.callSite });
    assert.match(text(await run(v("ừ ghi đúng rồi"), { code: "TC-100" })), /chưa tự gõ mã TC-100/, "model không tự hủy");
    assert.match(text(await run(v("hủy tc 100 nhé"), { code: "tc 100" })), /^Đã hủy dòng TC-100/);
    assert.match(text(await run(v("hủy TC-100"), { code: "TC-100" })), /đã hủy từ trước/);
    assert.match(text(await run(v("hủy ABC"), { code: "ABC" })), /không phải mã dòng sổ/);
  });

  it("B7 codes in a message are found whatever the spacing / case", () => {
    assert.deepEqual(mod.normalizeRefCodeIn("hủy tc-12 và CN 7, cả vc#3"), ["TC-12", "CN-7", "VC-3"]);
    assert.equal(mod.normalizeRefCode(" kh-0099 "), "KH-99");
    assert.equal(mod.normalizeRefCode("TL-1"), "");
  });
});

// [2026-10-23 10:48 PM Johnny Chu - Chu Hoàng Anh] HOTFIX-BOOK-NOT-READY — the reason the journal door is missing, from the list the cell holds
describe("bookNotReadyReason", () => {
  it("no list ⇒ unread · no journal.* ⇒ Journal not loaded · journal.find without journal.record ⇒ older plugin", () => {
    assert.equal(mod.bookNotReadyReason(undefined), "site_tools_unread");
    assert.equal(mod.bookNotReadyReason([]), "site_tools_unread");
    assert.equal(mod.bookNotReadyReason([{ name: "knowledge.search" }, { name: "crm.contact.find" }]), "journal_not_loaded");
    assert.equal(mod.bookNotReadyReason([{ name: "knowledge.search" }, { name: "journal.find" }]), "journal_door_old");
  });
});
