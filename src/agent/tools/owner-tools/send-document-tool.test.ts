// [2026-10-17 06:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-L5 — send_document: mã TL → link ký của site → tải → gửi file vào chính chat; link không bao giờ tới model
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../../shared/test-env-setup.js";
import type { TurnAxis } from "../../turn-axis.js";
import type { HubMcpResult } from "../../../brain-core/mcp/hub-mcp-client.js";

let dataDir: string;
let mod: typeof import("./send-document-tool.js");

before(async () => {
  dataDir = setupTestEnv();
  mod = await import("./send-document-tool.js");
});
after(async () => {
  await (await import("../../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

const SIGNED = "https://site.example/wp-json/bizcity-knowledge/v2/second-brain/file/123?exp=1&sig=abc";

function axisOf(role: "owner" | "staff" | "customer", listed = true): TurnAxis {
  return {
    surface: "zalo_personal",
    role,
    modes: ["notebook"],
    blocks: [],
    userHash: "h".repeat(64),
    traceId: "t1",
    tenantId: 7,
    accountId: "acc1",
    capture: { files: true, remember: true },
    anchorMsgId: "m1",
    packsRead: [],
    captured: 0,
    rememberCalls: 0,
    contact: { platform: "zalo", account_id: "acc1", user_hash: "h".repeat(64) } as unknown as TurnAxis["contact"],
    siteTools: listed ? ([{ name: "document.file.link" }] as unknown as TurnAxis["siteTools"]) : [],
  } as TurnAxis;
}

const okResult = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { structuredContent: { success: true, data } } }) as unknown as HubMcpResult;
const errResult = (code: string, message: string): HubMcpResult =>
  ({ ok: true, result: { isError: true, structuredContent: { success: false, error: { code, message } }, content: [{ type: "text", text: message }] } }) as unknown as HubMcpResult;

function harness(axis: TurnAxis | undefined, r: HubMcpResult, file: Buffer | null = Buffer.from("%PDF-1.4 x")) {
  const calls = { site: [] as Record<string, unknown>[], download: [] as string[], deliver: [] as { name: string; caption?: string; bytes: number }[] };
  const ctx = { axis, isolated: false, port: {} as never, account: { id: "acc1" } as never, message: { threadId: "u1", threadType: 0 } as never, ghiNhanDaGui: () => undefined };
  const t = mod.createSendDocumentTool(ctx, {
    scopeOf: () => ({ keyId: 7 }) as never,
    callSite: async (_s, name, args) => {
      calls.site.push({ name, ...args });
      return r;
    },
    download: async (url) => {
      calls.download.push(url);
      return file ? { data: file, fileName: "x" } : null;
    },
    deliver: async (_c, name, data, caption) => {
      calls.deliver.push({ name, caption, bytes: data.length });
      return `ĐÃ GỬI ${name}`;
    },
  });
  const run = (doc_code: string) => (t.execute as (i: unknown) => Promise<unknown>)({ doc_code });
  return { run, calls };
}

const text = (out: unknown): string => (typeof out === "string" ? out : JSON.stringify(out));

describe("PHASE-0.121 S121-L5 send_document", () => {
  it("normalizeDocCode: TL-123 / tl 123 / 123 ⇒ TL-123; anything else ⇒ ''", () => {
    for (const c of ["TL-123", "tl 123", "TL_123", " 123 ", "tl123", "TL-0123"]) assert.equal(mod.normalizeDocCode(c), "TL-123", c);
    for (const c of ["", "TL-", "abc", "TL-12a", "12 34", "hợp đồng"]) assert.equal(mod.normalizeDocCode(c), "", c);
  });

  it("owner + mã đúng ⇒ hỏi site đúng mã, tải đúng link ký, gửi file thật vào chat; câu cho model KHÔNG chứa link", async () => {
    const h = harness(axisOf("owner"), okResult({ doc_code: "TL-123", file_name: "hop-dong-thue.pdf", mime: "application/pdf", size: 10, url: SIGNED, expires_in: 900 }));
    const out = await h.run("tl 123");
    assert.deepEqual(h.calls.site, [{ name: "document.file.link", doc_code: "TL-123" }]);
    assert.deepEqual(h.calls.download, [SIGNED]);
    assert.deepEqual(h.calls.deliver, [{ name: "hop-dong-thue.pdf", caption: "📎 hop-dong-thue.pdf (TL-123)", bytes: 10 }]);
    assert.match(text(out), /ĐÃ GỬI hop-dong-thue\.pdf/);
    assert.doesNotMatch(text(out), /https?:|sig=|wp-json/, "the signed link never reaches the model");
  });

  it("nhân sự cũng gọi được (site quyết quyền Q121-8)", async () => {
    const h = harness(axisOf("staff"), okResult({ file_name: "a.pdf", url: SIGNED }));
    await h.run("TL-5");
    assert.equal(h.calls.deliver.length, 1);
  });

  it("khách / không axis ⇒ từ chối, không gọi site", async () => {
    for (const ax of [axisOf("customer"), undefined]) {
      const h = harness(ax, okResult({ url: SIGNED }));
      const out = await h.run("TL-1");
      assert.match(text(out), /Chỉ chủ tài khoản hoặc nhân sự/);
      assert.equal(h.calls.site.length, 0);
    }
  });

  // [2026-10-27 09:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B1 — files are found with journal_find, not notebook_search
  it("mã không hợp lệ ⇒ bảo tìm bằng journal_find, không gọi site", async () => {
    const h = harness(axisOf("owner"), okResult({ url: SIGNED }));
    const out = await h.run("hợp đồng thuê nhà");
    assert.match(text(out), /journal_find/);
    assert.equal(h.calls.site.length, 0);
  });

  it("site chưa niêm yết document.file.link ⇒ nói thật, không gọi site", async () => {
    const h = harness(axisOf("owner", false), okResult({ url: SIGNED }));
    const out = await h.run("TL-1");
    assert.match(text(out), /chưa có công cụ lấy lại tài liệu/);
    assert.equal(h.calls.site.length, 0);
  });

  it("site từ chối (không có quyền / không thấy) ⇒ không tải, không gửi, nói lý do của site", async () => {
    const h = harness(axisOf("staff"), errResult("MCP_NOT_FOUND", "Không tìm thấy tài liệu có mã này (hoặc anh/chị không có quyền xem)."));
    const out = await h.run("TL-9");
    assert.equal(h.calls.download.length, 0);
    assert.equal(h.calls.deliver.length, 0);
    assert.match(text(out), /Không tìm thấy tài liệu/);
  });

  it("site trả thiếu link ⇒ không tải; tải hỏng ⇒ không gửi, nói thật", async () => {
    const noUrl = harness(axisOf("owner"), okResult({ file_name: "a.pdf" }));
    assert.match(text(await noUrl.run("TL-1")), /không trả link/);
    assert.equal(noUrl.calls.download.length, 0);
    const broken = harness(axisOf("owner"), okResult({ file_name: "a.pdf", url: SIGNED }), null);
    assert.match(text(await broken.run("TL-1")), /Không tải được file a\.pdf \(TL-1\)/);
    assert.equal(broken.calls.deliver.length, 0);
  });
});

describe("PHASE-0.121 S121-L5 document.file.link never reaches the model", () => {
  it("không thành tool site cho model, kể cả khi send_document không có trong catalog lượt", async () => {
    const { siteToolDefinition } = await import("../site-tool-definitions.js");
    const { CELL_SYSTEM_MCP_TOOLS } = await import("../../../brain-core/mcp/site-tools.js");
    assert.ok(CELL_SYSTEM_MCP_TOOLS.has("document.file.link"));
    const d = { name: "document.file.link", readOnly: true, inputSchema: { type: "object", properties: {} }, bizcity: { mode: "notebook", scopes: [], confirm: "never", llmAlias: "send_document", fallbackPack: null, roles: ["owner", "staff"] } };
    assert.equal(siteToolDefinition(d as never, new Set<string>()), null);
  });
});
