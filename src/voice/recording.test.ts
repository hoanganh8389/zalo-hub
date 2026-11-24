// [2026-10-18 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M1 (Q121-31) — tệp ghi âm: độ dài, cắt đoạn, nhận tệp, tool chuyển chữ (hỏi trước khi > 60 phút)
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { TurnAxis } from "../agent/turn-axis.js";

let dataDir: string;
let rec: typeof import("./recording-transcribe.js");
let intake: typeof import("./recording-intake.js");
let toolMod: typeof import("../agent/tools/owner-tools/transcribe-recording-tool.js");
let media: typeof import("../conversation/media-store.js");
let store: typeof import("../meeting/meeting-store.js");
let capture: typeof import("../agent/owner-capture.js");

before(async () => {
  dataDir = setupTestEnv({ BOT_TIMEZONE: "Asia/Ho_Chi_Minh" });
  rec = await import("./recording-transcribe.js");
  intake = await import("./recording-intake.js");
  toolMod = await import("../agent/tools/owner-tools/transcribe-recording-tool.js");
  media = await import("../conversation/media-store.js");
  store = await import("../meeting/meeting-store.js");
  capture = await import("../agent/owner-capture.js");
});
after(async () => {
  await (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

const SCOPE = { tenantId: 0, agent: { sttEnabled: true, sttBaseUrl: "http://stt", sttModel: "m", sttApiKey: "k" } } as never;
const OFF = { tenantId: 0, agent: { sttEnabled: false, sttBaseUrl: "http://stt", sttModel: "m", sttApiKey: "k" } } as never;

/** m4a có hộp mvhd v0: timescale 1000, duration = sec*1000 */
function m4aOf(sec: number, pad = 0): Buffer {
  const mvhd = Buffer.alloc(4 + 4 + 8 + 4 + 4);
  mvhd.write("mvhd", 0, "ascii");
  mvhd.writeUInt32BE(1000, 4 + 4 + 8);
  mvhd.writeUInt32BE(Math.round(sec * 1000), 4 + 4 + 8 + 4);
  return Buffer.concat([Buffer.from("....ftypM4A "), mvhd, Buffer.alloc(pad)]);
}
function wavOf(sec: number): Buffer {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0, "ascii");
  h.write("WAVE", 8, "ascii");
  h.writeUInt32LE(32000, 28); // 16 kHz mono 16-bit
  return Buffer.concat([h, Buffer.alloc(32000 * sec)]);
}
function mp3Of(sec: number): Buffer {
  const head = Buffer.from([0xff, 0xfb, 0x90, 0x00]); // MPEG1 L3 128 kbps
  return Buffer.concat([head, Buffer.alloc(16000 * sec - 4)]);
}

describe("PHASE-0.121 S121-M1 recording duration (pure)", () => {
  it("reads m4a mvhd, wav byte rate, mp3 first frame; unknown ⇒ estimate (not exact)", () => {
    assert.deepEqual(rec.recordingDuration(m4aOf(3725), "m4a"), { sec: 3725, exact: true });
    assert.deepEqual(rec.recordingDuration(wavOf(3), "wav"), { sec: 3, exact: true });
    const mp3 = rec.recordingDuration(mp3Of(10), "mp3");
    assert.equal(mp3.exact, true);
    assert.ok(Math.abs(mp3.sec - 10) < 0.01);
    assert.deepEqual(rec.recordingDuration(Buffer.alloc(80000), "amr"), { sec: 10, exact: false });
    assert.equal(rec.clockOf(3725), "1:02:05");
    assert.equal(rec.clockOf(65), "1:05");
    assert.equal(rec.isRecordingExtension("M4A"), true);
    assert.equal(rec.isRecordingExtension("pdf"), false);
  });
});

describe("PHASE-0.121 S121-M1 splitRecording (ffmpeg stubbed - the dev machine has none; the cell image does)", () => {
  it("asks ffmpeg for mono 16 kHz AAC 32 kbps 10-minute segments, returns them in order, cleans the temp dir; ffmpeg error ⇒ null", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    let seen: string[] = [];
    const parts = await rec.splitRecording(Buffer.from("audio"), "m4a", 600, async (args) => {
      seen = args;
      const pattern = args[args.length - 1]!;
      for (const [k, body] of [["002", "c"], ["000", "a"], ["001", "b"]]) fs.writeFileSync(pattern.replace("%03d", k!), body!);
      fs.writeFileSync(path.join(path.dirname(pattern), "junk.txt"), "x");
    });
    assert.deepEqual(parts?.map((b) => b.toString()), ["a", "b", "c"]);
    assert.deepEqual(seen.slice(2), ["-vn", "-ac", "1", "-ar", "16000", "-c:a", "aac", "-b:a", "32k", "-f", "segment", "-segment_time", "600", "-reset_timestamps", "1", seen[seen.length - 1]]);
    assert.equal(fs.existsSync(path.dirname(seen[1]!)), false, "temp dir removed");
    assert.equal(await rec.splitRecording(Buffer.from("x"), "mp3", 600, async () => { throw new Error("ffmpeg: not found"); }), null);
  });
});

describe("PHASE-0.121 S121-M1 transcribeRecording", () => {
  it("segments transcribed in order with time marks; a failed segment is marked, not fatal", async () => {
    let n = 0;
    const r = await rec.transcribeRecording(SCOPE, { data: m4aOf(1500), fileName: "hop.m4a", ext: "m4a" }, { accountId: "acc-r", callId: "c1" }, {
      split: async () => [Buffer.from("a"), Buffer.from("b"), Buffer.from("c")],
      transcribe: async () => {
        n++;
        if (n === 2) throw new Error("timeout");
        return `đoạn ${n}`;
      },
    });
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.text, "[0:00] đoạn 1\n[10:00 - đoạn này chưa nghe được]\n[20:00] đoạn 3");
    assert.equal(r.segments, 3);
    assert.equal(r.failedSegments, 1);
  });

  it("STT off / ffmpeg failed / > 3 h / nothing heard ⇒ honest code, never a fake transcript", async () => {
    assert.equal((await rec.transcribeRecording(OFF, { data: m4aOf(60), fileName: "a.m4a", ext: "m4a" }, { accountId: "a", callId: "c" })).ok, false);
    const split = await rec.transcribeRecording(SCOPE, { data: m4aOf(60), fileName: "a.m4a", ext: "m4a" }, { accountId: "a", callId: "c" }, { split: async () => null });
    assert.equal(!split.ok && split.code, "split_failed");
    const long = await rec.transcribeRecording(SCOPE, { data: m4aOf(4 * 3600), fileName: "a.m4a", ext: "m4a" }, { accountId: "a", callId: "c" }, { split: async () => [Buffer.from("x")] });
    assert.equal(!long.ok && long.code, "too_long");
    const empty = await rec.transcribeRecording(SCOPE, { data: m4aOf(60), fileName: "a.m4a", ext: "m4a" }, { accountId: "a", callId: "c" }, { split: async () => [Buffer.from("x")], transcribe: async () => "" });
    assert.equal(!empty.ok && empty.code, "empty");
  });
});

describe("PHASE-0.121 S121-M1 intake + readBatchDocuments", () => {
  const msgOf = (name: string, msgId: string) => ({ documentUrl: "https://x/f", documentFileName: name, text: "", threadId: "thR", msgId });
  const deps = { split: async () => [Buffer.from("x")], transcribe: async () => "Chốt giá gạch 1.200đ" };

  it("short recording ⇒ transcribed now and kept; long ⇒ one line asking first (> 60 min says it is billed); customers ⇒ no STT", async () => {
    const short = msgOf("hop-ngan.m4a", "r1");
    const long = msgOf("hop-dai.m4a", "r2");
    const huge = msgOf("hop-ca-ngay.m4a", "r3");
    const pdf = msgOf("bao-gia.pdf", "r4");
    const files: Record<string, Buffer> = { r1: m4aOf(120), r2: m4aOf(20 * 60), r3: m4aOf(90 * 60) };
    let i = 0;
    const order = ["r1", "r2", "r3"];
    const n = await intake.transcribeBatchRecordings(SCOPE, [short, long, huge, pdf], { accountId: "acc-r", threadId: "thR" }, { allowStt: true, download: async () => ({ data: files[order[i++]!]!, fileName: "x" }), deps });
    assert.equal(n, 3, "the pdf is not a recording");
    assert.equal(short.text, "[Ghi âm hop-ngan.m4a - 2:00]\n[0:00] Chốt giá gạch 1.200đ");
    assert.match(long.text, /dài 20:00, CHƯA chuyển chữ\. Hỏi chủ/);
    assert.match(huge.text, /dài 1:30:00, CHƯA chuyển chữ\. Dài hơn 60 phút.*tính phí theo phút.*confirm_long=true/);
    assert.equal(pdf.text, "");
    assert.deepEqual(media.listStoredDocuments("acc-r", "thR").map((d) => d.fileName).sort(), ["hop-ca-ngay.m4a", "hop-dai.m4a", "hop-ngan.m4a"]);
    const guest = msgOf("khach.m4a", "g1");
    await intake.transcribeBatchRecordings(SCOPE, [guest], { accountId: "acc-g", threadId: "thG" }, { allowStt: false, download: async () => ({ data: m4aOf(30), fileName: "x" }), deps: { ...deps, transcribe: async () => assert.fail("no STT for customers") } });
    assert.equal(guest.text, "[Tệp ghi âm khach.m4a - dài 0:30]");
  });

  it("readBatchDocuments leaves a recording's text alone (no 'định dạng chưa hỗ trợ')", async () => {
    const m = { documentUrl: "https://x/f", documentFileName: "hop.mp3", text: "[Ghi âm hop.mp3 - 1:00]\n…", threadId: "t", msgId: "m" };
    await media.readBatchDocuments([m], async () => assert.fail("never downloaded as a document"));
    assert.equal(m.text, "[Ghi âm hop.mp3 - 1:00]\n…");
  });

  it("a recording file goes to the site as kind audio; a pdf stays file", () => {
    const base = { accountId: "a", threadId: "t", threadType: 0, isGroup: false, senderId: "u", senderName: "", text: "", images: [], cliMsgId: "", isSelf: false, mentionsMe: false, rawData: {} };
    const items = capture.attachmentsOf([{ ...base, msgId: "1", documentUrl: "https://x/a", documentFileName: "hop.m4a" }, { ...base, msgId: "2", documentUrl: "https://x/b", documentFileName: "bg.pdf" }] as never);
    assert.deepEqual(items.map((x) => x.item.kind), ["audio", "file"]);
  });
});

describe("PHASE-0.121 S121-M1 transcribe_recording tool", () => {
  function axisOf(role: "owner" | "customer"): TurnAxis {
    return { surface: "zalo_personal", role, modes: ["notebook"], blocks: [], userHash: "h".repeat(64), traceId: "t", tenantId: 0, accountId: "acc-t", capture: { files: true, remember: true }, anchorMsgId: "x", packsRead: [], captured: 0, rememberCalls: 0 } as TurnAxis;
  }
  function harness(role: "owner" | "customer", sec: number) {
    const remembered: { title?: string; text: string; card?: { tags: string[]; kind: string } }[] = [];
    let calls = 0;
    const t = toolMod.createTranscribeRecordingTool(
      { axis: axisOf(role), agent: { sttEnabled: true, sttBaseUrl: "http://stt", sttModel: "m", sttApiKey: "k" } as never, account: { id: "acc-t" } as never, message: { threadId: "thT" } as never },
      {
        list: () => [
          { relPath: "media/a/t/doc-m9--hop-ncc.m4a", fileName: "hop-ncc.m4a", msgId: "m9", bytes: 10, savedAt: 2 },
          { relPath: "media/a/t/doc-m8--bao-gia.pdf", fileName: "bao-gia.pdf", msgId: "m8", bytes: 10, savedAt: 1 },
        ],
        load: () => m4aOf(sec),
        recording: { split: async () => [Buffer.from("1"), Buffer.from("2")], transcribe: async () => (calls++, `ý ${calls}`) },
        remember: async (_t, input) => (remembered.push(input as never), "queued"),
      },
    );
    return { run: (i: Record<string, unknown>) => (t.execute as (x: unknown) => Promise<unknown>)(i), remembered, calls: () => calls };
  }
  const text = (o: unknown) => (typeof o === "string" ? o : JSON.stringify(o));

  it("> 60 min without the owner's yes ⇒ refused and nothing billed; with confirm_long ⇒ transcribed, saved as a note, added to the open meeting", async () => {
    const h = harness("owner", 75 * 60);
    assert.match(text(await h.run({ file_name: "hop" })), /hơn 60 phút\)\. Hỏi chủ trước/);
    assert.equal(h.calls(), 0);
    const { session } = await store.startMeeting({ accountId: "acc-t", threadId: "thT", userHash: "u", topic: "NCC gạch", now: new Date(), timeZone: "Asia/Ho_Chi_Minh" });
    const out = (await h.run({ file_name: "hop", confirm_long: true })) as { transcript: string; in_meeting: string; saved_to_notebook: boolean; length: string };
    assert.equal(out.transcript, "[0:00] ý 1\n[10:00] ý 2");
    assert.equal(out.length, "1:15:00");
    assert.equal(out.in_meeting, "NCC gạch");
    assert.equal(out.saved_to_notebook, true);
    assert.equal(h.remembered[0]!.card!.kind, "common.note");
    assert.deepEqual(h.remembered[0]!.card!.tags, [session.tag]);
    const items = (await store.getMeeting(session.id))!.items;
    assert.equal(items[0]!.t, "audio");
    assert.match(items[0]!.text ?? "", /ý 1/);
  });

  it("only recordings are picked (never the pdf); customers refused", async () => {
    const h = harness("owner", 120);
    assert.match(text(await h.run({ file_name: "bao gia" })), /Không thấy tệp ghi âm khớp/);
    assert.match(text(await harness("customer", 120).run({})), /Chỉ chủ tài khoản/);
  });
});
