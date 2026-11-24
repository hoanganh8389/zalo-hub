/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-27 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B5 — send_documents: one card (15 min, "ok" = 1) ⇒ each file through the send_document path; per-file receipts; one failure never stops the rest
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../../shared/test-env-setup.js";
import type { TurnAxis } from "../../turn-axis.js";
import type { HubMcpResult } from "../../../brain-core/mcp/hub-mcp-client.js";

let dataDir: string;
let mod: typeof import("./send-documents-tool.js");

before(async () => {
  dataDir = setupTestEnv();
  mod = await import("./send-documents-tool.js");
});
after(async () => {
  await (await import("../../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});
beforeEach(() => mod.resetSendDocumentsPendingForTest());

function axisOf(role: "owner" | "staff" | "customer", listed = true): TurnAxis {
  return {
    surface: "zalo_personal", role, modes: ["notebook"], blocks: [], userHash: "h".repeat(64), traceId: "t1", tenantId: 7, accountId: "acc1",
    capture: { files: true, remember: true }, anchorMsgId: "m1", packsRead: [], captured: 0, rememberCalls: 0,
    contact: { platform: "zalo", account_id: "acc1", user_hash: "h".repeat(64) } as unknown as TurnAxis["contact"],
    siteTools: listed ? ([{ name: "document.file.link" }] as unknown as TurnAxis["siteTools"]) : [],
  } as TurnAxis;
}

const okResult = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { structuredContent: { success: true, data } } }) as unknown as HubMcpResult;
const errResult = (code: string, message: string): HubMcpResult =>
  ({ ok: true, result: { isError: true, structuredContent: { success: false, error: { code, message } }, content: [{ type: "text", text: message }] } }) as unknown as HubMcpResult;

/** site answers per code; `TL-3` is refused by the site, `TL-4` downloads empty */
function harness(axis: TurnAxis | undefined, opts: { clock?: { t: number }; thread?: string } = {}) {
  const calls = { site: [] as string[], deliver: [] as { name: string; caption?: string }[], version: [] as string[] };
  const ctx = { axis, isolated: false, port: {} as never, account: { id: "acc1" } as never, message: { threadId: opts.thread ?? "u1", threadType: 0 } as never, ghiNhanDaGui: () => undefined };
  const clock = opts.clock ?? { t: 1_000_000 };
  const t = mod.createSendDocumentsTool(ctx, {
    now: () => clock.t,
    token: () => "SD-test1",
    scopeOf: () => ({ keyId: 7 }) as never,
    callSite: async (_s, _n, args) => {
      const code = String(args.doc_code);
      calls.site.push(code);
      if (code === "TL-3") return errResult("MCP_NOT_FOUND", "Không tìm thấy tài liệu có mã này.");
      return okResult({ file_name: `${code}.jpg`, url: `https://site.example/f/${code}?sig=x`, ...(code === "TL-2" ? { source_ref: "TL-2@v3" } : {}) });
    },
    download: async (url) => (url.includes("TL-4") ? null : { data: Buffer.from(`bytes-${url}`), fileName: "x" }),
    deliver: async (_c, name, _d, caption) => {
      calls.deliver.push({ name, caption });
      return `Đã tạo và GỬI file cho người dùng rồi. KHÔNG gọi send_file để gửi lại file này. (tên file: ${name})`;
    },
    versionOf: async (_s, code) => (calls.version.push(code), `${code}@v1`),
  });
  const run = (input: Record<string, unknown>) => (t.execute as (i: unknown) => Promise<unknown>)(input);
  return { run, calls, clock };
}
const text = (out: unknown): string => (typeof out === "string" ? out : JSON.stringify(out));
const receiptOf = (out: unknown) => JSON.parse(/biên nhận: (\{.*\})/.exec(text(out))![1]!.replace(/\\"/g, '"')) as { contract: string; sent: number; failed: number; items: { ref: string; version_ref: string; sha256: string; status: string; error?: string }[] };

describe("PHASE-0.145 S145-B5 send_documents", () => {
  it("turn 1 (no token) ⇒ one card: option 1 = send all, 'ok' = 1, 15 minutes; NOTHING is fetched or sent", async () => {
    const h = harness(axisOf("owner"));
    const out = text(await h.run({ doc_codes: ["TL-1", "tl 2", "7"] }));
    assert.match(out, /CHƯA GỬI/);
    assert.match(out, /1 = Gửi cả 3 tệp \(anh trả "ok" là em gửi\)/);
    assert.match(out, /TL-1, TL-2, TL-7/);
    assert.match(out, /15 phút/);
    assert.match(out, /confirm_token="SD-test1"/);
    assert.doesNotMatch(out, /Đã tạo và GỬI file/, "a card never counts as a delivered file");
    assert.equal(h.calls.site.length + h.calls.deliver.length, 0);
  });

  it("turn 2 'ok' ⇒ every file through the send_document path, one receipt each; a site refusal and a broken download do not stop the rest", async () => {
    const h = harness(axisOf("owner"));
    await h.run({ doc_codes: ["TL-1", "TL-2", "TL-3", "TL-4", "TL-5"] });
    const out = await h.run({ doc_codes: ["TL-1", "TL-2", "TL-3", "TL-4", "TL-5"], confirm_token: "ok" });
    assert.deepEqual(h.calls.site, ["TL-1", "TL-2", "TL-3", "TL-4", "TL-5"]);
    assert.deepEqual(h.calls.deliver.map((d) => d.name), ["TL-1.jpg", "TL-2.jpg", "TL-5.jpg"]);
    assert.equal(h.calls.deliver[0]!.caption, "📎 TL-1.jpg (TL-1) · 1/5");
    assert.match(text(out), /Đã gửi 3\/5 tệp gốc/);
    assert.doesNotMatch(text(out), /https?:|sig=/, "the signed link never reaches the model");
    const r = receiptOf(out);
    assert.equal(r.contract, "send-documents@1");
    assert.deepEqual([r.sent, r.failed], [3, 2]);
    assert.deepEqual(r.items.map((x) => [x.ref, x.status]), [["TL-1", "sent"], ["TL-2", "sent"], ["TL-3", "failed"], ["TL-4", "failed"], ["TL-5", "sent"]]);
    assert.equal(r.items[1]!.version_ref, "TL-2@v3", "the site's version wins");
    assert.equal(r.items[0]!.version_ref, "TL-1@v1");
    assert.deepEqual(h.calls.version, ["TL-1", "TL-5"]);
    assert.equal(r.items[0]!.sha256, createHash("sha256").update(Buffer.from("bytes-https://site.example/f/TL-1?sig=x")).digest("hex"));
    assert.match(r.items[2]!.error!, /Không tìm thấy/);
    assert.match(r.items[3]!.error!, /Không tải được/);
  });

  it("the exact card token works; the owner may pick a subset of the card; a code outside the card ⇒ a new card, nothing sent", async () => {
    const h = harness(axisOf("staff"));
    await h.run({ doc_codes: ["TL-1", "TL-2", "TL-5"] });
    await h.run({ doc_codes: ["TL-1", "TL-5"], confirm_token: "SD-test1" });
    assert.deepEqual(h.calls.site, ["TL-1", "TL-5"]);
    const h2 = harness(axisOf("owner"), { thread: "u2" });
    await h2.run({ doc_codes: ["TL-1", "TL-2"] });
    const again = text(await h2.run({ doc_codes: ["TL-1", "TL-9"], confirm_token: "ok" }));
    assert.match(again, /THẺ HỎI/);
    assert.equal(h2.calls.site.length, 0);
  });

  it("one confirmation = one attempt; after 15 minutes the token is refused (re-ask once), never sent", async () => {
    const h = harness(axisOf("owner"));
    await h.run({ doc_codes: ["TL-1", "TL-2"] });
    await h.run({ doc_codes: ["TL-1", "TL-2"], confirm_token: "ok" });
    assert.match(text(await h.run({ doc_codes: ["TL-1", "TL-2"], confirm_token: "ok" })), /confirm_expired/);
    const late = harness(axisOf("owner"), { thread: "u3" });
    await late.run({ doc_codes: ["TL-1", "TL-2"] });
    late.clock.t += 15 * 60_000 + 1;
    assert.match(text(await late.run({ doc_codes: ["TL-1", "TL-2"], confirm_token: "SD-test1" })), /confirm_expired/);
    assert.equal(late.calls.site.length, 0);
  });

  it("a card of another conversation never confirms this one", async () => {
    const a = harness(axisOf("owner"), { thread: "uA" });
    await a.run({ doc_codes: ["TL-1", "TL-2"] });
    const b = harness(axisOf("owner"), { thread: "uB" });
    assert.match(text(await b.run({ doc_codes: ["TL-1", "TL-2"], confirm_token: "SD-test1" })), /confirm_expired/);
  });

  it("one code ⇒ sent at once (no card, like send_document)", async () => {
    const h = harness(axisOf("owner"));
    const out = await h.run({ doc_codes: ["TL-7"] });
    assert.match(text(out), /Đã gửi 1\/1/);
    assert.deepEqual(h.calls.site, ["TL-7"]);
  });

  it("> 10 codes ⇒ refused with a split hint; duplicates are folded first", async () => {
    const h = harness(axisOf("owner"));
    const many = Array.from({ length: 12 }, (_, i) => `TL-${i + 1}`);
    const out = text(await h.run({ doc_codes: many }));
    assert.match(out, /too_many: tối đa 10 tệp một đợt \(đang có 12\)/);
    assert.match(out, /còn 2 tệp/);
    assert.equal(h.calls.site.length, 0);
    const dup = text(await h.run({ doc_codes: [...Array.from({ length: 10 }, (_, i) => `TL-${i + 1}`), "tl 1", "TL-2"] }));
    assert.match(dup, /THẺ HỎI/);
    assert.match(dup, /Gửi cả 10 tệp/);
  });

  it("customer / no axis / another recipient / not a code / site tool not listed ⇒ refused, nothing called", async () => {
    for (const ax of [axisOf("customer"), undefined]) assert.match(text(await harness(ax).run({ doc_codes: ["TL-1", "TL-2"] })), /Chỉ chủ tài khoản hoặc nhân sự/);
    assert.match(text(await harness(axisOf("owner")).run({ doc_codes: ["TL-1", "TL-2"], to: "anh Nam" })), /send_to_contact/);
    assert.match(text(await harness(axisOf("owner")).run({ doc_codes: ["TL-1", "hợp đồng"] })), /journal_find/);
    assert.match(text(await harness(axisOf("owner", false)).run({ doc_codes: ["TL-1", "TL-2"] })), /chưa có công cụ lấy lại tài liệu/);
  });

  it("every file failing ⇒ an error result with the reasons (the turn never claims a delivery)", async () => {
    const h = harness(axisOf("owner"));
    await h.run({ doc_codes: ["TL-3", "TL-4"] });
    const out = await h.run({ doc_codes: ["TL-3", "TL-4"], confirm_token: "ok" });
    assert.equal(typeof out, "object");
    assert.match(text(out), /Chưa gửi được tệp nào \(0\/2\)/);
    assert.doesNotMatch(text(out), /Đã tạo và GỬI file/);
  });
});
