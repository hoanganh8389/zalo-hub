// @axis twin-agent-axis@1 tool notebook_digest
// [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P47 (doc 90 §3, MT3) — "sổ ghi chú của anh/chị có gì" trả lời
// được NGAY bằng danh sách tóm lược, đọc thuần từ pack notebook_meta (không site, không embedding).
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../../shared/test-env-setup.js";
import type { TurnAxis } from "../../turn-axis.js";

let dataDir: string;
let store: typeof import("../../../brain-core/packs/store.js");
let digest: typeof import("./notebook-digest-tool.js");

const KEY = 61;
const ACC = "610001";
const HASH = "ee".repeat(32);

const axis = (over: Partial<TurnAxis> = {}): TurnAxis => ({
  surface: "zalo_personal", role: "owner", modes: ["notebook"], blocks: ["base", "owner_agent"], userHash: HASH, traceId: "t-47",
  tenantId: KEY, accountId: ACC, capture: { files: true, remember: true }, anchorMsgId: "m", packsRead: [], captured: 0, rememberCalls: 0,
  ...over,
});

const item = (over: Partial<Parameters<typeof store.replacePack>[2]["items"][number]> = {}) => ({
  notebook_id: 1, title: "Sổ A", day_key: "main", workspace_id: "w", source_count: 1, updated_at: "2026-10-13T09:00:00Z",
  ...over,
});

before(async () => {
  dataDir = setupTestEnv();
  store = await import("../../../brain-core/packs/store.js");
  digest = await import("./notebook-digest-tool.js");
});

after(async () => {
  await (await import("../../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("notebook_digest · buildNotebookDigest + formatNotebookDigest", () => {
  it("không có axis / không phải vai chủ ⇒ từ chối trung thực, không đọc pack", async () => {
    const r1 = await digest.buildNotebookDigest(undefined);
    assert.equal(r1.ok, false);
    const r2 = await digest.buildNotebookDigest(axis({ role: "customer", modes: [] }));
    assert.equal(r2.ok, false);
  });

  it("chưa có sổ nào (pack_missing) ⇒ nói thật, không phải lỗi mơ hồ", async () => {
    const r = await digest.buildNotebookDigest(axis({ accountId: "610099" }));
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.match(r.loi, /Chưa có sổ ghi chú nào/);
  });

  it("xếp mới nhất trước, cắt ở DIGEST_MAX_NOTEBOOKS, đánh dấu truncated", async () => {
    await store.replacePack(KEY, ACC, {
      kind: "notebook_meta", userHash: HASH, version: "v-1", asOf: "2026-10-13T09:00:00Z",
      items: Array.from({ length: 9 }, (_, i) =>
        item({ notebook_id: i + 1, title: `Sổ ${i + 1}`, updated_at: `2026-10-${String(13 - i).padStart(2, "0")}T09:00:00Z` }),
      ),
    });
    const r = await digest.buildNotebookDigest(axis());
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.entries.length, digest.DIGEST_MAX_NOTEBOOKS);
    assert.equal(r.truncated, true);
    assert.deepEqual(r.entries.map((e) => e.title), ["Sổ 1", "Sổ 2", "Sổ 3", "Sổ 4", "Sổ 5", "Sổ 6", "Sổ 7"]);
  });

  it("ghi packs_read đúng kind/version của notebook_meta", async () => {
    await store.replacePack(KEY, ACC, {
      kind: "notebook_meta", userHash: HASH, version: "v-2", asOf: "2026-10-13T10:00:00Z",
      items: [item({ notebook_id: 5, title: "Sổ duy nhất" })],
    });
    const ax = axis();
    const r = await digest.buildNotebookDigest(ax);
    assert.equal(r.ok, true);
    assert.deepEqual(ax.packsRead, [{ kind: "notebook_meta", version: "v-2", as_of: "2026-10-13T10:00:00Z" }]);
  });

  it("formatNotebookDigest: mỗi dòng có tên sổ, số nguồn, câu lệnh hỏi sâu đúng tên sổ đó", () => {
    const r: Awaited<ReturnType<typeof digest.buildNotebookDigest>> = {
      ok: true,
      asOf: "2026-10-13T09:00:00Z",
      version: "v-1",
      truncated: false,
      entries: [
        { notebookId: 1, title: "Ghi chú ngày 13/10/2026", sourceCount: 4, topic: "giá ca máy", summary: "Chốt giá, nhập hàng, họp sale.", updatedAt: "2026-10-13T09:00:00Z" },
        { notebookId: 2, title: "Ghi chú ngày 12/10/2026", sourceCount: 1, updatedAt: "2026-10-12T09:00:00Z" },
      ],
    };
    const text = digest.formatNotebookDigest(r);
    assert.match(text, /1\. "Ghi chú ngày 13\/10\/2026" — 4 nguồn\. Chủ đề: giá ca máy\. Chốt giá, nhập hàng, họp sale\./);
    assert.match(text, /hỏi sâu: "tra sổ Ghi chú ngày 13\/10\/2026"/);
    assert.match(text, /2\. "Ghi chú ngày 12\/10\/2026" — 1 nguồn\./);
    assert.ok(!text.includes("Chủ đề:" + " undefined"), "sổ không có topic thì không bịa dòng Chủ đề");
  });

  it("formatNotebookDigest: không sổ nào ⇒ gợi ý cách bắt đầu, không câu lỗi kỹ thuật", () => {
    const text = digest.formatNotebookDigest({ ok: true, asOf: "", version: "", truncated: false, entries: [] });
    assert.match(text, /Chưa có sổ ghi chú nào được lưu/);
    assert.match(text, /ghi nhớ giúp/);
  });

  it("formatNotebookDigest: còn sổ cũ hơn thì nói rõ đã cắt bớt", () => {
    const text = digest.formatNotebookDigest({
      ok: true, asOf: "2026-10-13T09:00:00Z", version: "v-1", truncated: true,
      entries: [{ notebookId: 1, title: "Sổ 1", sourceCount: 1, updatedAt: "2026-10-13T09:00:00Z" }],
    });
    assert.match(text, /còn sổ cũ hơn/);
  });
});

describe("createNotebookDigestTool", () => {
  beforeEach(async () => {
    await store.replacePack(KEY, ACC, {
      kind: "notebook_meta", userHash: HASH, version: "v-tool", asOf: "2026-10-13T09:00:00Z",
      items: [item({ notebook_id: 9, title: "Sổ công cụ", source_count: 2 })],
    });
  });

  it("execute() trả thẳng chuỗi đã định dạng, không bọc thêm", async () => {
    const ax = axis();
    const out = await digest.createNotebookDigestTool({ axis: ax }).execute!({}, { toolCallId: "1", messages: [] } as never);
    assert.match(String(out), /Sổ công cụ/);
    assert.match(String(out), /2 nguồn/);
  });

  it("khách (không có axis vai chủ) ⇒ trả về object lỗi có ok:false, không throw", async () => {
    const out = await digest.createNotebookDigestTool({ axis: axis({ role: "customer", modes: [] }) }).execute!({}, { toolCallId: "1", messages: [] } as never);
    assert.equal((out as { ok: boolean }).ok, false);
  });
});
