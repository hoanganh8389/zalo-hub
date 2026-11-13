// [2026-10-18 12:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A1-4 (I-3, doc 76 T3) — read_document: site text by page; no text yet ⇒ signed link → cell extracts; link never reaches the model
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../../shared/test-env-setup.js";
import type { TurnAxis } from "../../turn-axis.js";
import type { HubMcpResult } from "../../../brain-core/mcp/hub-mcp-client.js";

let dataDir: string;
let mod: typeof import("./read-document-tool.js");

before(async () => {
  dataDir = setupTestEnv();
  mod = await import("./read-document-tool.js");
});
after(async () => {
  await (await import("../../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

const SIGNED = "https://site.example/wp-json/bizcity-knowledge/v2/second-brain/file/123?exp=1&sig=abc";

function axisOf(role: "owner" | "staff" | "customer", listed = true): TurnAxis {
  return {
    surface: "zalo_personal", role, modes: ["notebook"], blocks: [], userHash: "h".repeat(64), traceId: "t1", tenantId: 7, accountId: "acc1",
    capture: { files: true, remember: true }, anchorMsgId: "m1", packsRead: [], captured: 0, rememberCalls: 0,
    contact: { platform: "zalo", account_id: "acc1", user_hash: "h".repeat(64) } as unknown as TurnAxis["contact"],
    siteTools: listed ? ([{ name: "document.text.read" }] as unknown as TurnAxis["siteTools"]) : [],
  } as TurnAxis;
}
const okResult = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { structuredContent: { success: true, data } } }) as unknown as HubMcpResult;
const errResult = (code: string, message: string): HubMcpResult =>
  ({ ok: true, result: { isError: true, structuredContent: { success: false, error: { code, message } }, content: [{ type: "text", text: message }] } }) as unknown as HubMcpResult;

function harness(axis: TurnAxis | undefined, r: HubMcpResult, extracted = "Điều 1. Bên A cho thuê.\n".repeat(400)) {
  const calls = { site: [] as Record<string, unknown>[], download: [] as string[], extract: 0 };
  const t = mod.createReadDocumentTool({ axis, isolated: false }, {
    scopeOf: () => ({ keyId: 7 }) as never,
    callSite: async (_s, name, args) => {
      calls.site.push({ name, ...args });
      return r;
    },
    download: async (url) => {
      calls.download.push(url);
      return { data: Buffer.from("PK docx"), fileName: "hop-dong.docx" };
    },
    extract: async () => {
      calls.extract++;
      return extracted;
    },
  });
  const run = (doc_code: string, offset?: number) => (t.execute as (i: unknown) => Promise<unknown>)({ doc_code, ...(offset !== undefined ? { offset } : {}) });
  return { run, calls };
}
const text = (out: unknown): string => (typeof out === "string" ? out : JSON.stringify(out));

describe("PHASE-0.121 A1-4 read_document", () => {
  it("pageOf: pages of ≤ 6000 chars with next_offset", () => {
    const p = mod.pageOf("x".repeat(13_000), 0);
    assert.equal(p.text.length, 6000);
    assert.equal(p.next_offset, 6000);
    const last = mod.pageOf("x".repeat(13_000), 12_000);
    assert.equal(last.next_offset, null);
    assert.equal(mod.pageOf("abc", 99).text, "");
  });

  it("site has the text ⇒ one page from the site, code normalized, JE codes go by entry_id", async () => {
    const h = harness(axisOf("owner"), okResult({ doc_code: "TL-123", title: "Hợp đồng thuê", text_ready: true, text: "Điều 1…", offset: 0, next_offset: 6000, total_chars: 9000 }));
    const out = (await h.run("tl 123")) as Record<string, unknown>;
    assert.deepEqual(h.calls.site, [{ name: "document.text.read", doc_code: "TL-123", offset: 0, limit: 6000 }]);
    assert.equal(out.read_by, "site");
    assert.equal(out.next_offset, 6000);
    assert.match(String(out.note), /offset=6000/);
    const je = harness(axisOf("staff"), okResult({ doc_code: "JE-45", title: "Ghi chú", text_ready: true, text: "…", offset: 0, next_offset: null, total_chars: 1 }));
    await je.run("JE-45");
    assert.deepEqual(je.calls.site[0], { name: "document.text.read", entry_id: 45, offset: 0, limit: 6000 });
  });

  it("no text on the site ⇒ cell downloads the signed link and extracts; the link is never in the answer; next page from cache", async () => {
    const h = harness(axisOf("owner"), okResult({ doc_code: "TL-123", title: "hop-dong.docx", text_ready: false, text: "", offset: 0, next_offset: null, total_chars: 0, url: SIGNED }));
    const out = await h.run("TL-123");
    assert.deepEqual(h.calls.download, [SIGNED]);
    assert.equal(h.calls.extract, 1);
    assert.ok(!text(out).includes("sig=") && !text(out).includes("http"), "no link for the model");
    const o = out as Record<string, unknown>;
    assert.equal(o.read_by, "cell");
    const next = (await h.run("TL-123", o.next_offset as number)) as Record<string, unknown>;
    assert.equal(h.calls.site.length, 1, "page 2 from the cell cache, no second site call");
    assert.equal(next.offset, o.next_offset);
  });

  it("refusals: customer, bad code, site without the tool, site 404", async () => {
    assert.match(text(await harness(axisOf("customer"), okResult({})).run("TL-1")), /Chỉ chủ tài khoản hoặc nhân sự/);
    const bad = harness(axisOf("owner"), okResult({}));
    assert.match(text(await bad.run("hợp đồng")), /không phải mã tài liệu/);
    assert.equal(bad.calls.site.length, 0);
    assert.match(text(await harness(axisOf("owner", false), okResult({})).run("TL-1")), /Website chưa có công cụ đọc tài liệu/);
    const nf = harness(axisOf("staff"), errResult("MCP_NOT_FOUND", "Không tìm thấy tài liệu có mã này (hoặc anh/chị không có quyền)."));
    assert.match(text(await nf.run("TL-9")), /Không tìm thấy tài liệu/);
    assert.equal(nf.calls.download.length, 0);
  });
});
