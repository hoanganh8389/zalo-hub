// [2026-10-28 02:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 golden G (doc 57, S145-G4/G5) — a public Kho note found for a guest carries the original photo's signed URL;
// the turn collects it as allowed media, so `send_site_media` (care + group) can send it and nothing else.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bizcityCollectSiteMedia } from "../../agent/tools/site-media.js";
import { hitsFromSearchData } from "./retrieve.js";

const URL1 = "https://tranghana.vn/wp-json/bizcity-kg/v1/second-brain/file/7289?exp=1&sig=abc";

describe("Kho photo in a guest turn", () => {
  it("G4 a vault passage with image_url becomes a hit that names the photo and keeps the url", () => {
    const hits = hitsFromSearchData({ passages: [], vault_passages: [{ title: "Poster tour Hong Kong", folder: "Sản phẩm & dịch vụ", text: "Giá 12.900.000 đ", image_url: URL1 }, { title: "Bảng giá", folder: "Sản phẩm & dịch vụ", text: "Chính sách" }] });
    assert.equal(hits.length, 2);
    assert.equal(hits[0]!.image_url, URL1);
    assert.match(hits[0]!.text, /send_site_media/);
    assert.match(hits[0]!.text, /send_channel_media/);
    assert.match(hits[0]!.text, /Giá 12\.900\.000/);
    assert.equal(hits[1]!.image_url, undefined);
    assert.doesNotMatch(hits[1]!.text, /send_site_media/);
  });

  it("G4 an http / odd image_url is ignored (https only)", () => {
    const hits = hitsFromSearchData({ vault_passages: [{ title: "x", folder: "f", text: "t", image_url: "http://x.test/a.jpg" }, { title: "y", folder: "f", text: "t", image_url: "javascript:alert(1)" }] });
    assert.deepEqual(hits.map((h) => h.image_url), [undefined, undefined]);
  });

  it("G5 the collected media is exactly the photos the site returned for this turn", () => {
    const axis: { siteMedia?: { url: string; title: string }[] } = {};
    bizcityCollectSiteMedia(axis, [{ title: "Poster tour Hong Kong", image_url: URL1 }]);
    assert.deepEqual(axis.siteMedia, [{ url: URL1, title: "Poster tour Hong Kong" }]);
  });
});

import { reserveMediaQuota, MEDIA_OUT_MAX_PER_THREAD_DAY } from "../../agent/tools/site-media.js";
describe("G5 daily photo cap per conversation", () => {
  it("allows up to the cap, then refuses; another thread and another day are separate", () => {
    const t0 = Date.UTC(2026, 9, 28, 5);
    for (let i = 0; i < MEDIA_OUT_MAX_PER_THREAD_DAY / 2; i++) assert.equal(reserveMediaQuota("a:g1", 2, t0), true);
    assert.equal(reserveMediaQuota("a:g1", 1, t0), false);
    assert.equal(reserveMediaQuota("a:g2", 1, t0), true);
    assert.equal(reserveMediaQuota("a:g1", 1, t0 + 86400_000), true);
  });
});

import { bizcitySendImageOrLink, MediaTooLargeError } from "../../agent/tools/site-media.js";
describe("oversize photo", () => {
  const deps = (fail: boolean) => ({ failOnOversize: fail, download: async () => { throw new Error("Nội dung vượt giới hạn 5 MB"); }, sendImage: async () => undefined, sendText: async () => undefined });
  it("failOnOversize ⇒ typed error (the owner is told, no link fallback)", async () => {
    await assert.rejects(() => bizcitySendImageOrLink("https://x.test/a.jpg", "Poster", deps(true)), MediaTooLargeError);
  });
  it("default keeps the old link fallback for other callers", async () => {
    assert.equal(await bizcitySendImageOrLink("https://x.test/a.jpg", "Poster", deps(false)), "text");
  });
});

import { imageNameOf } from "../../agent/tools/site-media.js";
describe("photo file name from bytes (Zalo sends a photo only for an image extension)", () => {
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20)]);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);
  it("a signed Kho url (no extension) gets .jpg / .png from the bytes", () => {
    assert.equal(imageNameOf("1a5fac1aecf6-7290", jpg), "1a5fac1aecf6-7290.jpg");
    assert.equal(imageNameOf("7290", png), "7290.png");
  });
  it("a name that already ends in an image extension is kept; a non-image is not renamed", () => {
    assert.equal(imageNameOf("a.JPG", jpg), "a.JPG");
    assert.equal(imageNameOf("bang-gia", Buffer.from("PK\u0003\u0004 docx zip bytes here ......")), "bang-gia");
  });
});

import { bizcityMediaCardOf } from "../../agent/tools/channel-media-tool.js";
describe("Messenger Kho photo card", () => {
  it("a picture-only card: title ≤ 80, no subtitle / link, the https image url", () => {
    const c = bizcityMediaCardOf("https://tranghana.vn/wp-json/x/file/7284?exp=1&sig=a", "Poster tour du lịch Hong Kong 2026-2027", 0);
    assert.deepEqual(c, { ref: "media:1", title: "Poster tour du lịch Hong Kong 2026-2027", subtitle: "", imageUrl: "https://tranghana.vn/wp-json/x/file/7284?exp=1&sig=a", link: "" });
    assert.equal(bizcityMediaCardOf("https://x.test/a.jpg", "", 1).title, "Hình ảnh");
    assert.equal(bizcityMediaCardOf("https://x.test/a.jpg", "x".repeat(200), 2).title.length, 80);
  });
});

import { MediaDownloadFailedError } from "../../agent/tools/site-media.js";
describe("Kho photo download failure (Zalo 20:14: a raw signed link reached the chat)", () => {
  const dl = (calls: { n: number }) => async () => {
    calls.n++;
    throw new Error("timeout");
  };
  it("noLinkFallback ⇒ one retry (2 attempts), then a typed error — nothing is pasted as text", async () => {
    const calls = { n: 0 };
    const sent: string[] = [];
    await assert.rejects(() => bizcitySendImageOrLink("https://x.test/f/1?sig=a", "Poster", { noLinkFallback: true, download: dl(calls), sendImage: async () => undefined, sendText: async (t) => void sent.push(t) }), MediaDownloadFailedError);
    assert.equal(calls.n, 2);
    assert.deepEqual(sent, []);
  });
  it("a retry that succeeds sends the photo", async () => {
    let n = 0;
    const out: string[] = [];
    const r = await bizcitySendImageOrLink("https://x.test/f/1", "Poster", {
      noLinkFallback: true,
      download: async () => {
        if (++n === 1) throw new Error("timeout");
        return { data: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(30)]), fileName: "1" };
      },
      withFile: async (name, _d, use) => use(`/tmp/${name}`),
      sendImage: async (p) => void out.push(p),
      sendText: async () => undefined,
    });
    assert.equal(r, "image");
    assert.deepEqual(out, ["/tmp/1.jpg"]);
  });
});

import { bizcityAutoQueueKhoPhotos } from "../../agent/tools/channel-media-tool.js";
describe("Messenger auto Kho photos", () => {
  it("queues ≤ 2, skips when the model already queued, and does not repeat a photo within 30 min", () => {
    const media = [{ url: "https://x.test/a?sig=1", title: "Poster Hong Kong" }, { url: "https://x.test/b?sig=1", title: "Bảng giá HK" }, { url: "https://x.test/c?sig=1", title: "Poster Singapore" }];
    const t0 = Date.UTC(2026, 9, 28, 13);
    const axis1: { siteMedia: typeof media; outboundCards?: ReturnType<typeof Object> } = { siteMedia: media };
    assert.equal(bizcityAutoQueueKhoPhotos(axis1 as never, "page|u1", t0), 2);
    assert.equal(bizcityAutoQueueKhoPhotos({ siteMedia: media } as never, "page|u1", t0 + 60_000), 1, "only the third is new for the same person");
    assert.equal(bizcityAutoQueueKhoPhotos({ siteMedia: media } as never, "page|u2", t0 + 60_000), 2, "another person is separate");
    assert.equal(bizcityAutoQueueKhoPhotos({ siteMedia: media } as never, "page|u1", t0 + 31 * 60_000), 2, "after 30 min a photo may be sent again");
    assert.equal(bizcityAutoQueueKhoPhotos({ siteMedia: media, outboundCards: [{ ref: "p", title: "t", subtitle: "", imageUrl: "", link: "" }] } as never, "page|u9", t0), 0, "the model already queued something");
    assert.equal(bizcityAutoQueueKhoPhotos(null, "x", t0), 0);
  });
});
