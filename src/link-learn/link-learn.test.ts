/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-11-22 03:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-L2/L3 — tests of "học từ link": URL facts, link scoring, the Zalo question (Q153-L1), the note Markdown, one whole job on fakes.
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { setupTestEnv } from "../shared/test-env-setup.js";

setupTestEnv();
const { normalizeUrl, isInternal, junkReason, linkOnlyText, extractLinks, registrableDomain } = await import("./link-url.js");
const { scoreLink, selectLinks } = await import("./link-score.js");
const { answerOf, linkIntake, resetLinkIntakeForTest, LINK_ASK_TTL_MS } = await import("./link-intake.js");
const { linkNoteMarkdown, numberedBody, linkReceiptText } = await import("./link-note.js");
const { runLinkLearn, understoodOf } = await import("./link-learn.js");
const { waitingJobsOf } = await import("./link-learn-sweep.js");
type HubMcpResult = import("../brain-core/mcp/hub-mcp-client.js").HubMcpResult;

const ok = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { content: [{ type: "text", text: JSON.stringify({ success: true, data }) }], structuredContent: { success: true, data }, isError: false } });

describe("link-url", () => {
  it("normalises like the site and refuses private hosts", () => {
    assert.equal(normalizeUrl("HTTPS://Example.GOV.vn/a?utm_source=zalo&b=1&fbclid=x#top"), "https://example.gov.vn/a?b=1");
    for (const bad of ["ftp://x.com/a", "https://localhost/x", "http://127.0.0.1/", "http://10.1.2.3/", "http://192.168.1.1", "https://a.local/x", "https://u:p@x.com/", "x.com", "http://[::1]/"]) assert.equal(normalizeUrl(bad), "", bad);
  });
  it("knows internal links by registrable domain", () => {
    assert.equal(registrableDomain("docs.example.gov.vn"), "example.gov.vn");
    assert.equal(registrableDomain("a.b.example.com"), "example.com");
    assert.equal(isInternal("https://docs.example.gov.vn/x", "https://www.example.gov.vn/"), true);
    assert.equal(isInternal("https://other.vn/x", "https://example.vn/"), false);
  });
  it("names junk links", () => {
    assert.match(junkReason("https://example.com/dang-nhap") ?? "", /đăng nhập/);
    assert.match(junkReason("https://example.com/tag/thue") ?? "", /danh mục/);
    assert.match(junkReason("https://example.com/a.pdf.zip") ?? "", /tệp/);
    assert.match(junkReason("https://bit.ly/x") ?? "", /rút gọn/);
    assert.match(junkReason("https://facebook.com/sharer?u=x") ?? "", /mạng xã hội/);
    assert.equal(junkReason("https://example.gov.vn/huong-dan"), null);
  });
  it("a message that is only a link", () => {
    assert.equal(linkOnlyText(" https://example.com/a. "), "https://example.com/a");
    assert.equal(linkOnlyText("<https://example.com/a>"), "https://example.com/a");
    assert.equal(linkOnlyText("học link này https://example.com/a"), null);
    assert.equal(linkOnlyText("https://10.0.0.1/a"), null);
  });
  it("extracts markdown, html and bare links, resolved and unique", () => {
    const md = "Xem [Hướng dẫn](/huong-dan) và [Biểu mẫu](https://example.vn/bieu-mau?utm_source=x) <a href=\"tai-lieu\">Tài liệu</a> https://other.vn/x";
    const links = extractLinks(md, "https://example.vn/goc");
    assert.deepEqual(links.map((l) => l.url), ["https://example.vn/huong-dan", "https://example.vn/bieu-mau", "https://example.vn/tai-lieu", "https://other.vn/x"]);
    assert.equal(links[0]!.text, "Hướng dẫn");
  });
});

describe("link-score", () => {
  const root = { url: "https://example.gov.vn/thong-tu-78", words: ["hoa", "don", "dien", "thong", "78"] };
  it("scores internal + official + relevant above an unrelated external blog", () => {
    const a = scoreLink({ url: "https://example.gov.vn/huong-dan-hoa-don", text: "Hướng dẫn hoá đơn" }, root);
    const b = scoreLink({ url: "https://blog.example.com/top-10" }, root);
    assert.equal(a.internal, true);
    assert.ok(a.score >= 80, String(a.score));
    assert.ok(b.score < 75, String(b.score));
  });
  it("keeps by limits and gives every drop a reason", () => {
    const cands = [
      { url: "https://example.gov.vn/hoa-don", text: "hoá đơn", tier: 1 as const },
      { url: "https://example.gov.vn/hoa-don", tier: 1 as const },
      { url: "https://example.gov.vn/dang-nhap", tier: 1 as const },
      { url: "https://blog.example.com/x", tier: 1 as const },
      { url: "https://vanban.chinhphu.gov.vn/hoa-don-dien-tu", text: "hoá đơn điện tử", tier: 1 as const },
      ...Array.from({ length: 12 }, (_, i) => ({ url: `https://example.gov.vn/hoa-don-${i}`, text: "hoá đơn", tier: 2 as const })),
    ];
    const s = selectLinks(cands, root, { internalMin: 50, externalMin: 55, externalMax: 3, tier1Max: 8, tier2Max: 5, totalMax: 20 });
    assert.equal(s.kept.filter((k) => k.tier === 2).length, 5);
    assert.ok(s.kept.some((k) => k.url.includes("chinhphu") && !k.internal), "an official AND relevant external link passes 55");
    assert.ok(!s.kept.some((k) => k.url.includes("blog.example.com")), "an ordinary external site (≤ 30) is only listed");
    const reasons = s.dropped.map((d) => d.reason);
    assert.ok(reasons.includes("trùng"));
    assert.ok(reasons.some((r) => r.startsWith("rác")));
    assert.ok(reasons.includes("ngoài site, điểm thấp"));
    assert.ok(reasons.includes("quá trần"));
  });
});

describe("link-intake (Q153-L1)", () => {
  beforeEach(() => resetLinkIntakeForTest());
  it("reads answers: ok = 1, 2 = this page, 0 = cancel", () => {
    for (const a of ["1", "ok", "Ừ", "đồng ý", "có."]) assert.equal(answerOf(a), 1, a);
    assert.equal(answerOf("2"), 2);
    assert.equal(answerOf("chỉ trang này"), 2);
    for (const a of ["0", "không", "bỏ qua"]) assert.equal(answerOf(a), 0, a);
    assert.equal(answerOf("tóm tắt giúp anh"), null);
  });
  it("a link-only message asks; 'ok' starts depth 1, '2' depth 0, '0' cancels", () => {
    const ask = linkIntake("a|t", "https://example.vn/a", 1000);
    assert.equal(ask?.kind, "ask");
    assert.match(ask!.reply, /1\. Có .* ← em đề xuất/);
    assert.match(ask!.reply, /0\. Không/);
    const go = linkIntake("a|t", "ok", 2000);
    assert.equal(go?.kind, "start");
    assert.equal(go && "depth" in go ? go.depth : -1, 1);
    linkIntake("a|t", "https://example.vn/b", 3000);
    const one = linkIntake("a|t", "2", 4000);
    assert.equal(one && "depth" in one ? one.depth : -1, 0);
    linkIntake("a|t", "https://example.vn/c", 5000);
    assert.equal(linkIntake("a|t", "0", 6000)?.kind, "cancel");
  });
  it("after 15 minutes nothing starts; another message closes the question", () => {
    linkIntake("a|t", "https://example.vn/a", 0);
    assert.equal(linkIntake("a|t", "ok", LINK_ASK_TTL_MS + 1), null, "no default on timeout");
    linkIntake("a|t", "https://example.vn/a", 0);
    assert.equal(linkIntake("a|t", "hôm nay thế nào", 10), null);
    assert.equal(linkIntake("a|t", "ok", 20), null, "the question is closed");
  });
  it("a sentence with a link is not link-only (the model handles it)", () => {
    assert.equal(linkIntake("a|t", "học link này https://example.vn/a", 0), null);
  });
});

describe("link-note", () => {
  it("source line by code, numbered paragraphs, headings pushed down, no fake vault links", () => {
    const md = linkNoteMarkdown({ url: "https://example.vn/a", title: "Trang [A]", readAt: "22/11/2026 15:26", about: "Nói về A.", points: ["Ý 1"], keywords: ["a", "b"], text: "# Tiêu đề\n\nĐoạn một [[TL-1]].\n\nĐoạn hai.", parentRef: "LK-5" });
    assert.match(md, /^> Nguồn: \[Trang A\]\(https:\/\/example\.vn\/a\) · example\.vn · đọc lúc 22\/11\/2026 15:26/);
    assert.match(md, /> Tìm thấy từ trang \[\[LK-5\]\]/);
    assert.match(md, /### Tiêu đề/);
    assert.match(md, /\*\*¶1\*\* Đoạn một \[ \[TL-1\] \]\./);
    assert.match(md, /\*\*¶2\*\* Đoạn hai\./);
  });
  it("cuts a long body and says so", () => {
    assert.match(numberedBody("x".repeat(50) + "\n\n" + "y".repeat(100), 80), /phần sau chưa lưu/);
  });
  it("the receipt lists kept links with codes and counts the drops by reason", () => {
    const t = linkReceiptText({ ref: "LK-9", title: "Thông tư 78", host: "example.gov.vn", readAt: "22/11 15:26", about: "Hoá đơn.", kept: [{ url: "https://example.gov.vn/hd", tier: 1, score: 88, internal: true, kept: true, reason: "giữ", ref: "LK-10" }], dropped: [{ url: "https://x.vn/tag/a", tier: 1, score: 0, internal: false, kept: false, reason: "rác (trang danh mục / tìm kiếm)" }], failed: 0 });
    assert.match(t, /📄 Thông tư 78 · LK-9/);
    assert.match(t, /Tìm thấy 2 link · giữ 1 \(1 nội bộ, 0 ngoài\) · bỏ 1 \(1 rác\)/);
    assert.match(t, /✓ \/hd · nội bộ · tầng 1 · 88 · LK-10/);
  });
});

describe("runLinkLearn (fakes)", () => {
  const SCOPE = { keyId: 7, accountId: "100001", principalHash: "a".repeat(64), turnId: "lk-1" };
  const page = (url: string, text: string, links: { url: string; text: string }[] = []) => ({ url, title: `T ${url}`, text, links, via: "fetch" as const });
  it("reads the root, keeps its internal links, writes root + children + the final table", async () => {
    const writes: Record<string, unknown>[] = [];
    let n = 40;
    const call = async (_s: unknown, name: string, args: Record<string, unknown>) => {
      if (name === "vault.write") {
        writes.push(args);
        const url = String((args.link as Record<string, unknown>).url);
        return ok({ id: `lib:/link/x/${url.length}.md`, source_ref: `LK-${url.endsWith("goc") ? 40 : ++n}@v1`, entry_id: url.endsWith("goc") ? 40 : n });
      }
      return ok({});
    };
    const r = await runLinkLearn(
      { scope: SCOPE, who: { accountId: "100001", threadId: "t1" }, url: "https://example.gov.vn/goc?utm_source=z", depth: 1, from: "zalo", folder: "05" },
      {
        call,
        brain: { call: async () => ok({ entry_id: 1 }) },
        tavilyAllowed: async () => false,
        map: async () => [],
        read: async (urls) => urls.map((u) => (u.endsWith("goc") ? page(u, "Hoá đơn điện tử ".repeat(30), [{ url: "https://example.gov.vn/hoa-don-dien-tu", text: "Hoá đơn điện tử" }, { url: "https://example.gov.vn/dang-nhap", text: "Đăng nhập" }]) : page(u, "Hướng dẫn hoá đơn ".repeat(30)))),
        generate: async () => JSON.stringify({ title: "Hoá đơn điện tử", about: "Quy định hoá đơn điện tử.", points: ["Áp dụng 2022."], keywords: ["hoá đơn điện tử", "thông tư 78"] }),
        now: () => new Date("2026-11-22T08:26:00Z"),
      },
    );
    assert.equal(r.status, "done");
    assert.equal(r.ref, "LK-40");
    assert.equal(r.pages, 2);
    assert.equal(writes.length, 4, "start (đang đọc), root, child, root again with the codes");
    assert.equal((writes[0]!.link as Record<string, unknown>).status, "reading");
    assert.equal(writes[0]!.title, "example.gov.vn/goc", "the note is named by its whole link while it is read");
    const root = writes[1]!.link as Record<string, unknown>;
    assert.equal(root.url, "https://example.gov.vn/goc");
    assert.equal(root.from, "zalo");
    assert.equal((writes[2]!.link as Record<string, unknown>).parent_ref, "LK-40");
    assert.match(String(writes[3]!.markdown), /Đã lưu · \[\[LK-41\]\]/);
    assert.match(String(writes[3]!.markdown), /Bỏ · rác/);
    assert.match(r.text, /giữ 1 \(1 nội bộ, 0 ngoài\)/);
  });
  it("a root it cannot read: the dialog note becomes FAILED, the text never says saved", async () => {
    const writes: Record<string, unknown>[] = [];
    const r = await runLinkLearn(
      { scope: SCOPE, who: { accountId: "100001", threadId: "vault-link" }, url: "https://example.vn/x", depth: 1, from: "web" },
      { call: async (_s, _n, a) => { writes.push(a); return ok({ entry_id: 5, source_ref: "LK-5@v1" }); }, brain: { call: async () => ok({}) }, tavilyAllowed: async () => false, read: async () => [], generate: async () => "" },
    );
    assert.equal(r.status, "failed");
    assert.equal((writes[0]!.link as Record<string, unknown>).status, "reading");
    assert.equal((writes[1]!.link as Record<string, unknown>).status, "failed", "the note never stays đang đọc");
    assert.doesNotMatch(r.text, /đã lưu/i);
  });
  it("understoodOf never invents: an empty answer keeps the page's own words", () => {
    const u = understoodOf("", { url: "https://example.vn/a", title: "Trang A", text: "Nội dung thật của trang." }, new Date());
    assert.equal(u.title, "Trang A");
    assert.equal(u.about, "Nội dung thật của trang.");
    assert.equal(u.meta.status, "done");
  });
  it("the waiting rows of the dialog become jobs (url · depth · folder)", () => {
    const jobs = waitingJobsOf([{ card: { url: "https://example.vn/a", depth: 2 }, meta: { status: "pending", folder: "20" } }, { card: { url: "http://10.0.0.1/" }, meta: { status: "pending" } }, { card: { url: "https://example.vn/b" }, meta: { status: "done" } }]);
    assert.deepEqual(jobs, [{ url: "https://example.vn/a", depth: 2, folder: "20" }]);
  });
});
