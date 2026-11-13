import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import { fakeAgentProfile } from "../shared/fake-agent-profile.js";

// media-store đọc dataDir từ env lúc import nên phải setupTestEnv trước, import động sau
let dataDir: string;
let store: typeof import("./media-store.js");
let database: typeof import("./database.js");
type PersistableMessage = import("./media-store.js").PersistableMessage;

// 1x1 PNG hợp lệ - đủ cho test lưu/đọc, không cần ảnh thật
const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

// Downloader giả: tiêm vào persistBatchImages nên test không chạm mạng thật
const downloadOk = (mediaType = "image/png") => async () => ({ data: PNG_BYTES, mediaType });
const downloadFail = async () => null;

before(async () => {
  dataDir = setupTestEnv({ MEDIA_RETENTION_DAYS: "7" });
  store = await import("./media-store.js");
  // media-store giờ kéo theo image-description-store (DB) - phải đóng DB trước
  // khi xóa thư mục tạm, Windows khóa file đang mở nên rmSync sẽ EPERM
  database = await import("./database.js");
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("media-store", () => {
  it("persist ảnh: lưu file đúng chỗ, gắn localPath, load lại được base64", async () => {
    const msg: PersistableMessage = { threadId: "t-1", msgId: "m-100", images: [{ url: "https://z.vn/a.png" }] };

    await store.persistBatchImages("acc-1", [msg], downloadOk());

    assert.equal(msg.images[0]!.localPath, "media/acc-1/t-1/m-100-0.png");
    assert.ok(fs.existsSync(path.join(dataDir, "media/acc-1/t-1/m-100-0.png")));

    const loaded = store.loadStoredImage(msg.images[0]!.localPath!);
    assert.ok(loaded);
    assert.equal(loaded.mediaType, "image/png");
    assert.equal(loaded.base64, PNG_BYTES.toString("base64"));
  });

  it("tải lỗi thì không gắn localPath và không throw", async () => {
    const msg: PersistableMessage = {
      threadId: "t-1",
      msgId: "m-404",
      images: [{ url: "https://z.vn/die.png" }],
    };

    await store.persistBatchImages("acc-1", [msg], downloadFail);

    assert.equal(msg.images[0]!.localPath, undefined);
    assert.deepEqual(store.imagePathsOf(msg.images), []);
  });

  it("id chứa ký tự lạ bị sanitize khỏi đường dẫn", async () => {
    const msg: PersistableMessage = {
      threadId: "../thoat",
      msgId: "a/b:c",
      images: [{ url: "https://z.vn/x.jpg" }],
    };

    await store.persistBatchImages("acc-1", [msg], downloadOk("image/jpeg"));

    assert.equal(msg.images[0]!.localPath, "media/acc-1/___thoat/a_b_c-0.jpg");
  });

  it("loadStoredImage chặn đường dẫn thoát khỏi data/media", async () => {
    assert.equal(store.loadStoredImage("../zalo-agent.db"), null);
    assert.equal(store.loadStoredImage("media/../zalo-agent.db"), null);
  });

  it("file không tồn tại (đã bị dọn) trả null thay vì throw", async () => {
    assert.equal(store.loadStoredImage("media/acc-1/t-1/khong-co-0.jpg"), null);
  });

  it("cleanup xóa file quá hạn, giữ file mới, gỡ thư mục rỗng", async () => {
    const oldMsg: PersistableMessage = {
      threadId: "t-old",
      msgId: "m-old",
      images: [{ url: "https://z.vn/o.png" }],
    };
    const newMsg: PersistableMessage = {
      threadId: "t-new",
      msgId: "m-new",
      images: [{ url: "https://z.vn/n.png" }],
    };
    await store.persistBatchImages("acc-2", [oldMsg, newMsg], downloadOk());

    // Giả lập file cũ 8 ngày (quá MEDIA_RETENTION_DAYS=7)
    const oldAbs = path.join(dataDir, oldMsg.images[0]!.localPath!);
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    fs.utimesSync(oldAbs, eightDaysAgo, eightDaysAgo);

    const removed = store.cleanupExpiredMedia();

    assert.ok(removed >= 1);
    assert.ok(!fs.existsSync(oldAbs));
    assert.ok(!fs.existsSync(path.dirname(oldAbs)), "thư mục rỗng phải bị gỡ");
    assert.ok(fs.existsSync(path.join(dataDir, newMsg.images[0]!.localPath!)));
  });
});

describe("transcribeBatchVoice", () => {
  const CFG = { sttBaseUrl: "https://router.test", sttModel: "gemini-3.5-flash", sttApiKey: "sk-stt", sttEnabled: true };
  const KHONG_CAU_HINH = { sttBaseUrl: "", sttModel: "", sttApiKey: null, sttEnabled: true };
  const DA_TAT = { ...CFG, sttEnabled: false };
  /** PHASE-0.85 §Z1.2: `transcribeBatchVoice` nhận `ProviderScope`, không nhận agent trần - scope chủ cell (tenantId 0) cho test hành vi cũ. */
  const scope0 = (patch: Parameters<typeof fakeAgentProfile>[0]) => ({ tenantId: 0, agent: fakeAgentProfile(patch) });

  it("nút gạt TẮT -> báo cho biết, KHÔNG gọi tải/phiên âm (dù đã cấu hình đủ)", async () => {
    const msg = { voiceUrl: "https://z.vn/v.m4a", text: "" };
    let taiGoi = false;
    let phienAmGoi = false;
    await store.transcribeBatchVoice(
      scope0(DA_TAT),
      [msg],
      async () => {
        taiGoi = true;
        return null;
      },
      async () => {
        phienAmGoi = true;
        return "";
      },
    );
    assert.equal(msg.text, "[Tin nhắn thoại - tính năng phiên âm (STT) đang TẮT cho agent này]");
    assert.equal(taiGoi, false);
    assert.equal(phienAmGoi, false);
  });

  it("chưa cấu hình STT -> báo cho biết, KHÔNG gọi tải/phiên âm", async () => {
    const msg = { voiceUrl: "https://z.vn/v.m4a", text: "" };
    let taiGoi = false;
    let phienAmGoi = false;
    await store.transcribeBatchVoice(
      scope0(KHONG_CAU_HINH),
      [msg],
      async () => {
        taiGoi = true;
        return null;
      },
      async () => {
        phienAmGoi = true;
        return "";
      },
    );
    assert.equal(msg.text, "[Tin nhắn thoại - chưa cấu hình Speech to Text cho agent này]");
    assert.equal(taiGoi, false);
    assert.equal(phienAmGoi, false);
  });

  it("tải audio thất bại -> báo lỗi tải, không throw", async () => {
    const msg = { voiceUrl: "https://z.vn/v.m4a", text: "" };
    await store.transcribeBatchVoice(scope0(CFG), [msg], async () => null, async () => "không tới đây");
    assert.equal(msg.text, "[Tin nhắn thoại - không tải được file âm thanh]");
  });

  it("phiên âm ném lỗi -> báo lỗi phiên âm, không văng lên caller", async () => {
    const msg = { voiceUrl: "https://z.vn/v.m4a", text: "" };
    await store.transcribeBatchVoice(
      scope0(CFG),
      [msg],
      async () => ({ data: Buffer.from([1]), mediaType: "audio/mp4", fileName: "v.m4a" }),
      async () => {
        throw new Error("provider sập");
      },
    );
    assert.equal(msg.text, "[Tin nhắn thoại - lỗi phiên âm, xem log terminal]");
  });

  it("phiên âm thành công nhưng rỗng -> báo không nghe rõ", async () => {
    const msg = { voiceUrl: "https://z.vn/v.m4a", text: "" };
    await store.transcribeBatchVoice(
      scope0(CFG),
      [msg],
      async () => ({ data: Buffer.from([1]), mediaType: "audio/mp4", fileName: "v.m4a" }),
      async () => "   ",
    );
    assert.equal(msg.text, "[Tin nhắn thoại - không nghe rõ nội dung]");
  });

  it("phiên âm thành công có chữ -> text = transcript, không thêm tiền tố", async () => {
    const msg = { voiceUrl: "https://z.vn/v.m4a", text: "" };
    await store.transcribeBatchVoice(
      scope0(CFG),
      [msg],
      async () => ({ data: Buffer.from([1]), mediaType: "audio/mp4", fileName: "v.m4a" }),
      async () => "cho tôi hỏi giờ mở cửa",
    );
    assert.equal(msg.text, "cho tôi hỏi giờ mở cửa");
  });

  it("tin không có voiceUrl -> bỏ qua, giữ nguyên text", async () => {
    const msg = { text: "chào bot" };
    await store.transcribeBatchVoice(
      scope0(CFG),
      [msg],
      async () => {
        throw new Error("không được gọi");
      },
      async () => {
        throw new Error("không được gọi");
      },
    );
    assert.equal(msg.text, "chào bot");
  });
});

describe("readBatchDocuments", () => {
  it("đuôi không hỗ trợ -> báo chưa hỗ trợ, KHÔNG gọi tải/trích", async () => {
    const msg = { documentUrl: "https://z.vn/f", documentFileName: "nen.zip", text: "" }; // [2026-10-17 12:06 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119: .txt đọc được rồi, đuôi chưa hỗ trợ lấy .zip
    let taiGoi = false;
    await store.readBatchDocuments(
      [msg],
      async () => {
        taiGoi = true;
        return null;
      },
      async () => "không tới đây",
    );
    assert.equal(msg.text, "[File .zip - định dạng chưa hỗ trợ đọc]");
    assert.equal(taiGoi, false);
  });

  it("tải file thất bại -> báo lỗi tải, không throw", async () => {
    const msg = { documentUrl: "https://z.vn/f", documentFileName: "BaoCao.pdf", text: "" };
    await store.readBatchDocuments([msg], async () => null, async () => "không tới đây");
    assert.equal(msg.text, "[File BaoCao.pdf - không tải được]");
  });

  it("trích chữ ném lỗi -> báo lỗi đọc nội dung, không văng lên caller", async () => {
    const msg = { documentUrl: "https://z.vn/f", documentFileName: "BaoCao.pdf", text: "" };
    await store.readBatchDocuments(
      [msg],
      async () => ({ data: Buffer.from([1]), fileName: "f" }),
      async () => {
        throw new Error("file hỏng/mật khẩu");
      },
    );
    assert.equal(msg.text, "[File BaoCao.pdf - lỗi đọc nội dung, xem log terminal]");
  });

  it("PDF trích ra rỗng (bản scan/ảnh chụp) -> báo đúng lý do KHÁC định dạng khác", async () => {
    const msgPdf = { documentUrl: "https://z.vn/f", documentFileName: "Scan.pdf", text: "" };
    await store.readBatchDocuments([msgPdf], async () => ({ data: Buffer.from([1]), fileName: "f" }), async () => "   ");
    assert.equal(
      msgPdf.text,
      "[File PDF Scan.pdf - không có lớp chữ (có thể là bản scan/ảnh chụp), bot chưa đọc được nội dung dạng này]",
    );

    const msgXlsx = { documentUrl: "https://z.vn/f", documentFileName: "Trong.xlsx", text: "" };
    await store.readBatchDocuments([msgXlsx], async () => ({ data: Buffer.from([1]), fileName: "f" }), async () => "");
    assert.equal(msgXlsx.text, "[File Trong.xlsx - không có nội dung chữ]");
  });

  it("trích chữ thành công -> text = nội dung trích được, không thêm tiền tố", async () => {
    const msg = { documentUrl: "https://z.vn/f", documentFileName: "HopDong.docx", text: "" };
    await store.readBatchDocuments(
      [msg],
      async () => ({ data: Buffer.from([1]), fileName: "f" }),
      async () => "Điều 1: Bên A cam kết...",
    );
    assert.equal(msg.text, "Điều 1: Bên A cam kết...");
  });

  it("tin không có documentUrl -> bỏ qua, giữ nguyên text", async () => {
    const msg = { text: "chào bot" };
    await store.readBatchDocuments(
      [msg],
      async () => {
        throw new Error("không được gọi");
      },
      async () => {
        throw new Error("không được gọi");
      },
    );
    assert.equal(msg.text, "chào bot");
  });

  it("dispatch đúng đuôi cho hàm extract (pptx)", async () => {
    const msg = { documentUrl: "https://z.vn/f", documentFileName: "SlideDeck.pptx", text: "" };
    let extGoi = "";
    await store.readBatchDocuments(
      [msg],
      async () => ({ data: Buffer.from([1]), fileName: "f" }),
      async (_data, ext) => {
        extGoi = ext;
        return "Slide 1: xin chào";
      },
    );
    assert.equal(extGoi, "pptx");
    assert.equal(msg.text, "Slide 1: xin chào");
  });
});

describe("audioMagic - định dạng audio thật theo byte đầu (log lỗi STT)", () => {
  it("nhận ra wav, m4a, aac thô, ogg, amr và báo hex khi không rõ", () => {
    const wav = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVE")]);
    assert.equal(store.audioMagic(wav), "wav");
    assert.equal(store.audioMagic(Buffer.concat([Buffer.alloc(4), Buffer.from("ftypM4A ")])), "mp4/m4a");
    assert.equal(store.audioMagic(Buffer.from([0xff, 0xf1, 0x50, 0x80])), "aac-adts");
    assert.equal(store.audioMagic(Buffer.from([0xff, 0xfb, 0x90, 0x00])), "mp3");
    assert.equal(store.audioMagic(Buffer.from("OggS\0\0")), "ogg");
    assert.equal(store.audioMagic(Buffer.from("#!AMR\n")), "amr");
    assert.equal(store.audioMagic(Buffer.from([1, 2, 3])), "unknown(010203)");
  });
});

describe("ensureAudioFileName - voice Zalo không có đuôi", () => {
  it("thêm đuôi theo byte đầu khi tên không có đuôi", () => {
    assert.equal(store.ensureAudioFileName("tep-tai-ve", "mp4/m4a"), "tep-tai-ve.m4a");
    assert.equal(store.ensureAudioFileName("abc123", "aac-adts"), "abc123.m4a");
  });
  it("đổi đuôi .aac (router từ chối) thành .m4a theo byte đầu", () => {
    assert.equal(store.ensureAudioFileName("7816b69338deda8083cf.aac", "aac-adts"), "7816b69338deda8083cf.m4a");
  });
  it("giữ nguyên khi đuôi đã là audio hợp lệ", () => {
    assert.equal(store.ensureAudioFileName("voice.m4a", "unknown(00)"), "voice.m4a");
    assert.equal(store.ensureAudioFileName("a.WAV", "wav"), "a.WAV");
  });
  it("không nhận ra định dạng thì giữ nguyên tên", () => {
    assert.equal(store.ensureAudioFileName("tep-tai-ve", "unknown(00)"), "tep-tai-ve");
  });
});

describe("transcribeBatchVoice - AAC thô của Zalo qua ffmpeg", () => {
  const aac = Buffer.from([0xff, 0xf1, 0x50, 0x80, 0x02, 0x1f, 0xfc, 1, 2, 3]);
  const scopeAgent = (): Parameters<typeof store.transcribeBatchVoice>[0] =>
    ({ tenantId: 0, agent: { sttEnabled: true, sttBaseUrl: "http://stt", sttModel: "m", sttApiKey: "k" } }) as never;

  it("gửi cho STT bản đã chuyển (m4a) với tên có đuôi .m4a", async () => {
    const seen: { name: string; data: string }[] = [];
    const msgs = [{ voiceUrl: "u", text: "", msgId: "1" }];
    await store.transcribeBatchVoice(
      scopeAgent(),
      msgs,
      async () => ({ data: aac, mediaType: "audio/aac", fileName: "abc.aac" }),
      async (data, name) => {
        seen.push({ name, data: data.toString() });
        return "xin chào";
      },
      undefined,
      async () => ({ data: Buffer.from("M4A!"), ext: "m4a", via: "copy" }),
    );
    assert.deepEqual(seen, [{ name: "abc.m4a", data: "M4A!" }]);
    assert.equal(msgs[0]!.text, "xin chào");
  });

  it("ffmpeg không chạy được (null) -> vẫn gửi file gốc như cũ", async () => {
    const seen: string[] = [];
    await store.transcribeBatchVoice(
      scopeAgent(),
      [{ voiceUrl: "u", text: "", msgId: "2" }],
      async () => ({ data: aac, mediaType: "audio/aac", fileName: "abc.aac" }),
      async (data) => {
        seen.push(data.toString("hex"));
        return "ok";
      },
      undefined,
      async () => null,
    );
    assert.deepEqual(seen, [aac.toString("hex")]);
  });
});

describe("laAoGiacWhisper - câu bịa quảng cáo của Whisper", () => {
  it("bắt đúng câu đã đo thật và biến thể", () => {
    assert.equal(store.laAoGiacWhisper("Các bạn hãy đăng ký kênh LalaSchool để không bỏ lỡ những video hấp dẫn nhé!"), true);
    assert.equal(store.laAoGiacWhisper("Hãy subscribe cho kênh để không bỏ lỡ video hấp dẫn"), true);
  });
  it("không loại nhầm lời nói thật", () => {
    assert.equal(store.laAoGiacWhisper("Anh muốn đăng ký kênh bán hàng mới cho cửa hàng"), false);
    assert.equal(store.laAoGiacWhisper("Đúng rồi thì nó gọi như là bây giờ"), false);
    assert.equal(store.laAoGiacWhisper(""), false);
  });
});
