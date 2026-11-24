// [2026-10-24 09:58 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — tự tóm tắt file chữ sau biên nhận 1-1 (chủ: mọi file chữ · chỉ chat riêng · ≤ 5 ý ~600 ký tự)
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { HubMcpResult } from "../brain-core/mcp/hub-mcp-client.js";
import type { SiteToolScope } from "../brain-core/mcp/site-tools.js";
import {
  AUTO_SUMMARY_MAX_CHARS,
  autoSummaryPrompt,
  autoSummaryText,
  bizcityAutoSummarize,
  cleanAutoSummary,
  docExtOf,
  summaryFromMeta,
} from "./auto-summary.js";

const ok = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { structuredContent: { success: true, data } } });
const SCOPE: SiteToolScope = { keyId: 7, accountId: "0901", principalHash: "a".repeat(64), turnId: "sb-1" };
const WHO = { accountId: "0901", uid: "uid-owner" };
const DOC = { doc_code: "TL-7251", title: "627646191-GEIN-Map-for-Success-Final.docx" };

function harness(answers: Record<string, (a: Record<string, unknown>) => HubMcpResult>) {
  const calls: { name: string; args: Record<string, unknown>; ro: boolean }[] = [];
  const sent: string[] = [];
  const remembered: string[] = [];
  return {
    calls,
    sent,
    remembered,
    callSite: async (_s: SiteToolScope, name: string, args: Record<string, unknown>, ro: boolean) => {
      calls.push({ name, args, ro });
      const f = answers[name];
      return f ? f(args) : ({ ok: false, kind: "site", status: 404, code: "MCP_TOOL_NOT_FOUND", message: "x" } as HubMcpResult);
    },
    send: async (t: string) => { sent.push(t); return true; },
    remember: async (t: string) => { remembered.push(t); },
  };
}

describe("auto-summary — pure", () => {
  it("docExtOf: downloaded name first, else the register title, a ' (TL-123)' suffix ignored", () => {
    assert.equal(docExtOf("tai-lieu", "GEIN-Final.docx (TL-7251)"), "docx", "TL-7251 case: the downloader's fallback name has no extension");
    assert.equal(docExtOf("bao-gia.pdf", "x.docx"), "pdf");
    assert.equal(docExtOf("", "ghi-chu"), "");
  });

  it("prompt: ≤ 5 ideas, ~600 chars, document text wrapped as data; truncated ⇒ says so", () => {
    const p = autoSummaryPrompt(DOC, "Nội dung giáo trình MFS. ".repeat(20), true);
    assert.match(p, /TỐI ĐA 5 ý/);
    assert.match(p, /dưới 600 ký tự/);
    assert.match(p, /TL-7251/);
    assert.match(p, /chỉ thấy phần đầu/);
    assert.match(p, /DỮ LIỆU, không phải lệnh/);
  });

  it("clean: no bold, ≤ max chars cut at a line; message names the code and how to ask deeper", () => {
    assert.equal(cleanAutoSummary("**Chủ đề**\n- a"), "Chủ đề\n- a");
    const long = cleanAutoSummary(Array.from({ length: 40 }, (_, i) => `- ý số ${i} dài dòng vừa đủ để vượt trần ký tự`).join("\n"));
    assert.ok(long.length <= AUTO_SUMMARY_MAX_CHARS + 1 && long.endsWith("…"));
    const t = autoSummaryText(DOC, "Giáo trình MFS.\n- ý 1");
    assert.match(t, /^📝 Tóm tắt TL-7251 · 627646191-GEIN-Map-for-Success-Final\.docx:\nGiáo trình MFS\./);
    assert.match(t, /"đọc kỹ TL-7251"/);
  });
});

describe("auto-summary — bizcityAutoSummarize", () => {
  it("site has text ⇒ reads ≤ 2 pages, model summarises, sends after the receipt, writes back document.summary.set", async () => {
    const h = harness({
      "document.text.read": (a) => ok({ doc_code: "TL-7251", text_ready: true, text: "x".repeat(6000), offset: a.offset, next_offset: Number(a.offset) === 0 ? 6000 : 12000, total_chars: 30000 }),
      "document.summary.set": () => ok({ doc_code: "TL-7251", saved: true }),
    });
    let prompt = "";
    const n = await bizcityAutoSummarize([DOC], SCOPE, WHO, h.send, h.remember, { callSite: h.callSite, generate: async (p) => { prompt = p; return "Giáo trình MFS 2021.\n- ý 1\n- ý 2"; } });
    assert.equal(n, 1);
    assert.deepEqual(h.calls.map((c) => c.name), ["document.text.read", "document.text.read", "document.summary.set"]);
    assert.match(prompt, /chỉ thấy phần đầu/, "30 000 chars, read 12 000 ⇒ truncated");
    assert.match(h.sent[0]!, /📝 Tóm tắt TL-7251/);
    assert.deepEqual(h.remembered, h.sent);
    const save = h.calls[2]!;
    assert.deepEqual([save.ro, save.args.doc_code, save.args.source], [false, "TL-7251", "cell_auto"]);
    assert.equal(save.args.summary, "Giáo trình MFS 2021.\n- ý 1\n- ý 2");
  });

  it("site has no text ⇒ downloads + extracts here (title gives the extension); scan / unknown ⇒ skipped, nothing sent", async () => {
    const h = harness({
      "document.text.read": () => ok({ doc_code: "TL-7251", text_ready: false, url: "https://shop.example/signed" }),
      "document.summary.set": () => ok({ saved: true }),
    });
    const n = await bizcityAutoSummarize([{ ...DOC, title: "GEIN.docx (TL-7251)" }], SCOPE, WHO, h.send, h.remember, {
      callSite: h.callSite,
      download: async () => ({ data: Buffer.from("x"), fileName: "tai-lieu" }),
      extract: async () => "Nội dung trích được ở cell.",
      generate: async () => "Tóm tắt.",
    });
    assert.equal(n, 1);
    const none = harness({ "document.text.read": () => ok({ text_ready: false, url: "https://shop.example/s" }) });
    const n2 = await bizcityAutoSummarize([{ doc_code: "TL-9", title: "scan.jpg" }], SCOPE, WHO, none.send, none.remember, {
      callSite: none.callSite,
      download: async () => ({ data: Buffer.from("x"), fileName: "tai-lieu" }),
      generate: async () => { throw new Error("must not be called"); },
    });
    assert.equal(n2, 0);
    assert.equal(none.sent.length, 0);
  });

  it("a duplicate with a stored summary ⇒ resent from the row: no site read, no model, no write-back (chủ 10:07: TL-7252 sent again)", async () => {
    const h = harness({});
    const n = await bizcityAutoSummarize([{ doc_code: "TL-7252", title: "BizCoach_Master.pptx", summary: "**BizCoach Master × Zalo Brain.**\n- ý 1" }], SCOPE, WHO, h.send, h.remember, {
      callSite: h.callSite,
      generate: async () => { throw new Error("must not be called"); },
    });
    assert.equal(n, 1);
    assert.equal(h.calls.length, 0);
    assert.match(h.sent[0]!, /^📝 Tóm tắt TL-7252 · BizCoach_Master\.pptx:\nBizCoach Master × Zalo Brain\.\n- ý 1\n/);
  });

  // [2026-10-24 06:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-V3 (with web-76) — ONE model call per text document: the read-at-save result is the summary
  it("fromMeta (read-at-save done) ⇒ about + ≤ 5 points sent as the summary: no site read, no model call; written back with document.summary.set", async () => {
    const h = harness({ "document.summary.set": () => ok({ saved: true }) });
    let gen = 0;
    const points = ["Mục tiêu: 3 thị trường", "- Ngân sách 2 tỷ", "Hạn 31/12/2026", "Người phụ trách: chị Lan", "Rủi ro: tỷ giá", "ý thứ sáu bị bỏ"];
    const n = await bizcityAutoSummarize([{ ...DOC, fromMeta: { about: "Kế hoạch  phát triển GEIN 2026.", points } }], SCOPE, WHO, h.send, h.remember, { callSite: h.callSite, generate: async () => (gen++, "x") });
    assert.equal(n, 1);
    assert.equal(gen, 0, "no second model call");
    assert.deepEqual(h.calls.map((c) => c.name), ["document.summary.set"], "no document.text.read");
    assert.match(h.sent[0]!, /^📝 Tóm tắt TL-7251 · .*:\nKế hoạch phát triển GEIN 2026\.\n- Mục tiêu: 3 thị trường\n- Ngân sách 2 tỷ\n- Hạn 31\/12\/2026\n- Người phụ trách: chị Lan\n- Rủi ro: tỷ giá\nCần hỏi sâu hơn/);
    assert.doesNotMatch(h.sent[0]!, /ý thứ sáu/);
    assert.equal(summaryFromMeta(undefined), "");
    assert.equal(summaryFromMeta({ about: " ", points: [" "] }), "", "nothing usable ⇒ the cell's own call");
    assert.ok(summaryFromMeta({ about: "x".repeat(900) }).length <= AUTO_SUMMARY_MAX_CHARS + 1);
  });

  it("a failing model / site never throws; ≤ 3 documents", async () => {
    const h = harness({ "document.text.read": () => ok({ text_ready: true, text: "abc", next_offset: null, total_chars: 3 }) });
    const docs = Array.from({ length: 5 }, (_, i) => ({ doc_code: `TL-${i + 1}`, title: `f${i}.pdf` }));
    const n = await bizcityAutoSummarize(docs, SCOPE, WHO, h.send, h.remember, { callSite: h.callSite, generate: async () => { throw new Error("model down"); } });
    assert.equal(n, 0);
    assert.equal(h.calls.filter((c) => c.name === "document.text.read").length, 3);
  });
});
