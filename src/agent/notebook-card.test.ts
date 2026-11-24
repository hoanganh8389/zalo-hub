// [2026-10-12 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P31 (doc 70 §3.3) — thẻ sổ (skeleton của site) vào chấm điểm chọn sổ
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decideFocus, scoreNotebooks, type FocusCandidate } from "./notebook-focus.js";
import { cardOf } from "./notebook-candidates.js";
import { cleanPackItems } from "../brain-core/packs/pack-items.js";
const cleanPackItem = (kind: "notebook_meta", o: unknown) => cleanPackItems(kind, [o])[0];

const now = Date.parse("2026-10-11T22:05:00Z");
const day = (id: number, d: string, extra: Partial<FocusCandidate> = {}): FocusCandidate => ({
  id, layer: "L1", title: `Zalo …899 · ${d}/10`, dayKey: `202610${d}`, updatedAt: `2026-10-${d}T10:00:00Z`, hits: 0, ...extra,
});

describe("thẻ sổ: chiều tìm (K)", () => {
  it("sổ ngày có tag khớp chủ đề lên đầu, không cần đoạn khớp", () => {
    const cands = [
      day(1, "01", { topic: "Dinh dưỡng của bé", tags: ["bé trai", "còi xương", "lactose"] }),
      day(2, "02", { topic: "Kho hàng tháng 10", tags: ["kho", "tồn"] }),
      day(3, "03"),
      day(4, "04"), day(5, "05"), day(6, "06"),
    ];
    const s = scoreNotebooks("về bé còi xương thì sổ nào", cands, { now });
    assert.equal(s[0]!.id, 1);
    assert.ok(s[0]!.k > 0, "K có điểm");
    assert.equal(s.find((x) => x.id === 2)!.k, 0);
  });

  it("tóm tắt khớp tính 0.8, nhỏ hơn khớp tag", () => {
    const [a, b] = [day(1, "01", { tags: ["lactose"] }), day(2, "01", { summary: "bé kém hấp thu lactose" })];
    const s = scoreNotebooks("lactose", [a, b], { now });
    const ka = s.find((x) => x.id === 1)!.k;
    const kb = s.find((x) => x.id === 2)!.k;
    assert.ok(ka > kb && kb > 0, `${ka} > ${kb} > 0`);
  });

  it("sổ không có thẻ chấm y như trước (k = 0)", () => {
    const s = scoreNotebooks("doanh thu", [day(1, "01", { hits: 2 })], { now });
    assert.equal(s[0]!.k, 0);
    assert.equal(s[0]!.score, s[0]!.n + s[0]!.c + s[0]!.r);
  });

  it("L2: thẻ gộp vào N (topic như tên, summary như mô tả), cùng trần", () => {
    const l2: FocusCandidate = { id: 9, layer: "L2", title: "Tài liệu chung", updatedAt: "2026-09-01T00:00:00Z", topic: "Hợp đồng khách A" };
    const s = scoreNotebooks("hợp đồng khách A", [l2], { now });
    assert.equal(s[0]!.n, 75);
    assert.equal(s[0]!.k, 0);
  });

  it("có tag khớp ⇒ F3 tìm thẳng thay vì hỏi khi có > 5 sổ ngày", () => {
    const cands = [day(1, "01", { tags: ["bé", "còi xương"] }), day(2, "02"), day(3, "03"), day(4, "04"), day(5, "05"), day(6, "06"), day(7, "07")];
    const d = decideFocus(scoreNotebooks("bé còi xương", cands, { now }), { threshold: 60, round: 0, role: "owner" });
    assert.equal(d.kind, "results");
  });
});

describe("thẻ sổ: chiều ghi tới cell", () => {
  it("gói notebook_meta giữ thẻ đã cắt; site cũ không có thẻ vẫn hợp lệ", () => {
    const full = cleanPackItem("notebook_meta", { notebook_id: 7, title: "Zalo · 07/10", day_key: "20261007", topic: "Dinh dưỡng của bé", summary: "x".repeat(400), tags: ["a", "", "b", ...Array(20).fill("c")], skeleton_status: "ready" }) as Record<string, unknown>;
    assert.equal(full.topic, "Dinh dưỡng của bé");
    assert.equal(String(full.summary).length, 240);
    assert.equal((full.tags as string[]).length, 12);
    assert.equal(full.skeleton_status, "ready");
    const old = cleanPackItem("notebook_meta", { notebook_id: 8, title: "Zalo · 08/10" }) as Record<string, unknown>;
    assert.ok(!("topic" in old) && !("tags" in old));
  });

  it("cardOf bỏ trường rỗng", () => {
    assert.deepEqual(cardOf({ topic: " ", tags: [] }), {});
    assert.deepEqual(cardOf({ topic: "Kho", tags: ["kho", " "] }), { topic: "Kho", tags: ["kho"] });
  });
});
