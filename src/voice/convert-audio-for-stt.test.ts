import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { convertAacForStt, type FfmpegExec } from "./convert-audio-for-stt.js";

const AAC = Buffer.from([0xff, 0xf1, 0x50, 0x80, 0x02, 0x1f, 0xfc, 1, 2, 3]);

/** ffmpeg giả: ghi file đầu ra (đối số cuối) với nội dung `noiDung`, hoặc ném lỗi */
const fake = (opts: { m4a?: Buffer | Error; wav?: Buffer | Error }): { exec: FfmpegExec; calls: string[][] } => {
  const calls: string[][] = [];
  const exec: FfmpegExec = async (args) => {
    calls.push(args);
    const out = args[args.length - 1]!;
    const r = out.endsWith(".m4a") ? opts.m4a : opts.wav;
    if (r instanceof Error) throw r;
    await writeFile(out, r ?? Buffer.alloc(0));
  };
  return { exec, calls };
};

describe("convertAacForStt", () => {
  it("ưu tiên bọc m4a (-c copy), không mã hoá lại", async () => {
    const f = fake({ m4a: Buffer.from("M4A!") });
    const r = await convertAacForStt(AAC, f.exec);
    assert.deepEqual(r && { ext: r.ext, via: r.via, data: r.data.toString() }, { ext: "m4a", via: "copy", data: "M4A!" });
    assert.equal(f.calls.length, 1);
    assert.ok(f.calls[0]!.includes("copy"));
  });

  it("bọc m4a lỗi -> mã hoá lại sang wav 16 kHz mono", async () => {
    const f = fake({ m4a: new Error("boom"), wav: Buffer.from("WAV!") });
    const r = await convertAacForStt(AAC, f.exec);
    assert.deepEqual(r && { ext: r.ext, via: r.via }, { ext: "wav", via: "reencode" });
    assert.ok(f.calls[1]!.includes("16000"));
  });

  it("cả hai đều lỗi (hoặc thiếu ffmpeg) -> null, không ném", async () => {
    const f = fake({ m4a: new Error("a"), wav: new Error("b") });
    assert.equal(await convertAacForStt(AAC, f.exec), null);
  });

  it("ffmpeg ra file rỗng -> null", async () => {
    const f = fake({ m4a: Buffer.alloc(0), wav: Buffer.alloc(0) });
    assert.equal(await convertAacForStt(AAC, f.exec), null);
  });
});
