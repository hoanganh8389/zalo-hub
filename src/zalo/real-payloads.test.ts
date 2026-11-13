// [2026-10-18 02:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 R-BCB-15 — mọi payload THẬT trong contracts/real-payloads/ phải được cell hiểu đúng như `expect`
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { extensionFromFileName, parseIncomingMessage } from "./zalo-message-parser.js";

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "contracts", "real-payloads");
type Real = {
  contract: string;
  platform: string;
  message_type: string;
  payload: unknown;
  expect: { documentFileName?: string; extension?: string; text?: string; images?: number; voice?: boolean };
};
const files = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => f.endsWith(".json")) : [];

describe("R-BCB-15 real platform payloads", () => {
  it("the folder has at least one real payload, every file is real-payload@1 with masked ids", () => {
    assert.ok(files.length >= 1);
    for (const f of files) {
      const raw = fs.readFileSync(path.join(DIR, f), "utf8");
      const j = JSON.parse(raw) as Real;
      assert.equal(j.contract, "real-payload@1", f);
      assert.doesNotMatch(raw, /\b\d{15,20}\b/, `${f}: looks like a raw Zalo UID`);
      assert.doesNotMatch(raw, /(?:\+?84|\b0)\d{9}\b/, `${f}: looks like a phone number`);
    }
  });

  for (const f of files) {
    const j = JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8")) as Real;
    if (j.platform !== "zalo_personal") continue;
    it(`${f}: ${j.message_type} parsed as expected`, () => {
      const m = parseIncomingMessage("acc-real", "self-real", j.payload);
      if (j.expect.documentFileName !== undefined) assert.equal(m.documentFileName, j.expect.documentFileName);
      if (j.expect.extension !== undefined) assert.equal(extensionFromFileName(m.documentFileName ?? ""), j.expect.extension);
      if (j.expect.text !== undefined) assert.equal(m.text, j.expect.text);
      if (j.expect.images !== undefined) assert.equal(m.images.length, j.expect.images);
      if (j.expect.voice !== undefined) assert.equal(Boolean(m.voiceUrl), j.expect.voice);
    });
  }
});
