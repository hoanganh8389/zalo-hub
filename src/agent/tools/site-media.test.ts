/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.98 S98-M1/M2 — media-out@1: gom URL ảnh của tool site, chỉ gửi URL của lượt, tải hỏng ⇒ link
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bizcityCollectSiteMedia, bizcitySendImageOrLink, bizcitySiteMediaOf, createSendSiteMediaTool } from "./site-media.js";
import type { ToolContext } from "./tool-catalog-types.js";

const consult = {
  items: [
    { ref: "p:1", title: "SprinGen Super Eye - Brain Drops", media: { image_url: "https://shop.vn/a.jpg", gallery: ["https://shop.vn/b.jpg", "http://shop.vn/c.jpg"] } },
    { ref: "p:2", name: "Dầu cá", image_url: "https://shop.vn/a.jpg" },
  ],
  post: { post_title: "Dinh dưỡng gout", featured_image_url: "https://shop.vn/gout.webp", link: "https://shop.vn/gout/" },
};

describe("bizcitySiteMediaOf (pure)", () => {
  it("collects https image URLs under the standard keys, borrows the parent title, no duplicates, no http", () => {
    const m = bizcitySiteMediaOf(consult);
    assert.deepEqual(m.map((x) => x.url), ["https://shop.vn/a.jpg", "https://shop.vn/b.jpg", "https://shop.vn/gout.webp"]);
    assert.equal(m[0]!.title, "SprinGen Super Eye - Brain Drops");
    assert.equal(m[2]!.title, "Dinh dưỡng gout");
    assert.equal(bizcitySiteMediaOf(consult, 1).length, 1, "max respected");
    assert.deepEqual(bizcitySiteMediaOf({ link: "https://shop.vn/x.jpg" }), [], "a page link is not an image key");
  });

  it("collect appends to the turn allowlist without duplicates", () => {
    const axis: { siteMedia?: { url: string; title: string }[] } = {};
    bizcityCollectSiteMedia(axis, consult);
    bizcityCollectSiteMedia(axis, { image_url: "https://shop.vn/a.jpg", images: [{ url: "https://shop.vn/d.png" }] });
    assert.deepEqual(axis.siteMedia?.map((x) => x.url), ["https://shop.vn/a.jpg", "https://shop.vn/b.jpg", "https://shop.vn/gout.webp", "https://shop.vn/d.png"]);
  });
});

describe("bizcitySendImageOrLink", () => {
  it("download ok ⇒ image with caption; download fails ⇒ caption + link as text", async () => {
    const sent: string[] = [];
    const deps = {
      download: async () => ({ data: Buffer.from("x"), fileName: "a.jpg" }),
      withFile: async <T>(_n: string, _d: Buffer, use: (p: string) => Promise<T>) => use("/tmp/a.jpg"),
      sendImage: async (p: string, c: string) => void sent.push(`img:${p}:${c}`),
      sendText: async (t: string) => void sent.push(`txt:${t}`),
    };
    assert.equal(await bizcitySendImageOrLink("https://shop.vn/a.jpg", "Món A", deps), "image");
    assert.equal(await bizcitySendImageOrLink("https://shop.vn/a.jpg", "Món A", { ...deps, download: async () => { throw new Error("file_too_large"); } }), "text");
    assert.deepEqual(sent, ["img:/tmp/a.jpg:Món A", "txt:Món A\nhttps://shop.vn/a.jpg"]);
  });
});

describe("send_site_media tool", () => {
  const ctxWith = (siteMedia: { url: string; title: string }[]) =>
    ({ account: { id: "100001" }, message: { threadId: "t1", threadType: 0 }, axis: { siteMedia } }) as unknown as ToolContext;
  const run = async (ctx: ToolContext, items: { url: string; caption?: string }[], sent: string[]) => {
    const t = createSendSiteMediaTool(ctx, {
      download: async () => ({ data: Buffer.from("x"), fileName: "a.jpg" }),
      withFile: async <T>(_n: string, _d: Buffer, use: (p: string) => Promise<T>) => use("/tmp/a.jpg"),
      sendImage: async (_p: string, c: string) => void sent.push(`img:${c}`),
      sendText: async (txt: string) => void sent.push(`txt:${txt}`),
    });
    return (t as unknown as { execute: (i: unknown, o: unknown) => Promise<unknown> }).execute({ items }, {});
  };

  it("sends only URLs the site returned this turn; caption defaults to the item title", async () => {
    const sent: string[] = [];
    const out = await run(ctxWith([{ url: "https://shop.vn/a.jpg", title: "Món A" }]), [{ url: "https://shop.vn/a.jpg" }], sent);
    assert.deepEqual(sent, ["img:Món A"]);
    assert.match(String(out), /Đã gửi 1 ảnh/);
  });

  it("a URL not from the site (injected) is refused and nothing is sent", async () => {
    const sent: string[] = [];
    const out = await run(ctxWith([{ url: "https://shop.vn/a.jpg", title: "Món A" }]), [{ url: "https://evil.example/x.jpg" }], sent);
    assert.equal(sent.length, 0);
    assert.match(JSON.stringify(out), /media_url_not_from_site/);
  });
});
