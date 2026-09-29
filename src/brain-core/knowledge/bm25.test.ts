import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { performance } from "node:perf_hooks";
import { Bm25Index, foldVi, normalizeVi, tokenizeVi, type Bm25Doc } from "./bm25.js";

// Module thuần - không DB/env.

const CHUNKS: Bm25Doc[] = [
  { id: "c01", title: "Dinh dưỡng mẹ bầu", text: "Mẹ bầu nên bổ sung axit folic, sắt và canxi mỗi ngày trong ba tháng đầu thai kỳ." },
  { id: "c02", title: "Thực đơn tuần 1", text: "Thực đơn tuần 1 cho mẹ bầu: cháo yến mạch, cá hồi hấp, rau cải luộc, sữa chua." },
  { id: "c03", title: "Thực đơn tuần 2", text: "Thực đơn tuần 2: canh bí đỏ, thịt bò xào, trứng luộc, trái cây tươi theo mùa." },
  { id: "c04", title: "Chính sách vận chuyển", text: "Giao hàng toàn quốc từ 2 đến 5 ngày làm việc, miễn phí vận chuyển đơn từ 500 nghìn." },
  { id: "c05", title: "Giờ mở cửa", text: "Cửa hàng mở cửa từ 8 giờ sáng đến 21 giờ tối, kể cả thứ bảy và chủ nhật." },
  { id: "c06", title: "Chính sách đổi trả", text: "Chính sách đổi trả: sản phẩm lỗi được đổi mới trong 7 ngày, hoàn tiền nếu hết hàng." },
  { id: "c07", title: "Thanh toán", text: "Hỗ trợ thanh toán chuyển khoản ngân hàng, ví điện tử và tiền mặt khi nhận hàng." },
  { id: "c08", title: "Bảo hành", text: "Bảo hành máy xay sữa hạt 12 tháng, đổi máy mới nếu lỗi động cơ trong 30 ngày." },
  { id: "c09", title: "Ốm nghén", text: "Giảm ốm nghén bằng cách chia nhỏ bữa ăn, uống nước gừng ấm và nghỉ ngơi đủ giấc." },
  { id: "c10", title: "Khám thai định kỳ", text: "Lịch khám thai định kỳ: tuần 12 siêu âm độ mờ da gáy, tuần 22 siêu âm hình thái." },
  { id: "c11", title: "Tiêm phòng", text: "Mẹ bầu cần tiêm phòng uốn ván hai mũi trước khi sinh ít nhất một tháng." },
  { id: "c12", title: "Sữa bầu", text: "Sữa bầu giàu DHA giúp phát triển trí não thai nhi, uống hai ly mỗi ngày." },
  { id: "c13", title: "Khuyến mãi", text: "Khuyến mãi tháng 10: giảm 15% cho khách hàng mới, tặng kèm túi vải." },
  { id: "c14", title: "Liên hệ", text: "Hotline tư vấn 1900 1234, email hỗ trợ và fanpage phản hồi trong 30 phút." },
  { id: "c15", title: "Tập thể dục", text: "Bà bầu có thể đi bộ nhẹ nhàng, tập yoga hoặc bơi lội ba buổi mỗi tuần." },
  { id: "c16", title: "Thực phẩm kiêng", text: "Tránh ăn đồ sống, cá nhiều thủy ngân, rượu bia và hạn chế cà phê khi mang thai." },
  { id: "c17", title: "Đặt hàng online", text: "Đặt hàng qua website hoặc Zalo, xác nhận đơn trong vòng 1 giờ làm việc." },
  { id: "c18", title: "Theo dõi đơn", text: "Tra cứu mã vận đơn trên trang đơn vị giao hàng để theo dõi tình trạng đơn." },
  { id: "c19", title: "Thành viên", text: "Tích điểm thành viên: mỗi 100 nghìn được 1 điểm, đổi quà khi đủ 50 điểm." },
  { id: "c20", title: "Ngủ ngon", text: "Mẹ bầu nên nằm nghiêng bên trái, kê gối dưới bụng để ngủ ngon hơn." },
];

describe("normalizeVi / foldVi", () => {
  it("normalizeVi: chữ thường + NFC", () => {
    assert.equal(normalizeVi("THỰC Đơn"), "thực đơn");
    assert.equal(normalizeVi("thé"), "thé"); // NFD → NFC
  });

  it("foldVi: bỏ dấu, đ → d", () => {
    assert.equal(foldVi("đ"), "d");
    assert.equal(foldVi("Đổi Trả"), "doi tra");
    assert.equal(foldVi("Thực đơn tuần"), "thuc don tuan");
  });
});

describe("tokenizeVi", () => {
  it("'Thực đơn TUẦN 1' ⇒ cả bản có dấu và bỏ dấu, giữ số 1", () => {
    const t = tokenizeVi("Thực đơn TUẦN 1");
    for (const x of ["thực", "thuc", "đơn", "don", "tuần", "tuan", "1"]) {
      assert.ok(t.includes(x), `thiếu ${x}: ${JSON.stringify(t)}`);
    }
    assert.equal(t.filter((x) => x === "1").length, 1, "token không dấu không bị nhân đôi");
  });

  it("bỏ stopword và token 1 ký tự không phải số", () => {
    const t = tokenizeVi("Chị ơi, shop có bán sữa bầu không ạ? a b 7");
    for (const s of ["chị", "ơi", "shop", "có", "không", "ạ", "a", "b"]) {
      assert.ok(!t.includes(s), `không được giữ ${s}`);
    }
    assert.ok(t.includes("sữa") && t.includes("sua") && t.includes("bầu") && t.includes("7"));
  });

  it("chuỗi rỗng / toàn dấu câu ⇒ []", () => {
    assert.deepEqual(tokenizeVi(""), []);
    assert.deepEqual(tokenizeVi("... !!! ??"), []);
  });
});

describe("Bm25Index", () => {
  const idx = new Bm25Index(CHUNKS);

  it("size", () => {
    assert.equal(idx.size, 20);
    assert.equal(new Bm25Index([]).size, 0);
    assert.deepEqual(new Bm25Index([]).search("gì đó"), []);
  });

  it("truy vấn có dấu 'chính sách đổi trả' ⇒ c06 đứng đầu", () => {
    const r = idx.search("chính sách đổi trả");
    assert.equal(r[0]?.id, "c06");
  });

  it("truy vấn không dấu 'chinh sach doi tra' ⇒ c06 đứng đầu", () => {
    const r = idx.search("chinh sach doi tra");
    assert.equal(r[0]?.id, "c06");
  });

  it("các truy vấn khác trả đúng chunk", () => {
    assert.equal(idx.search("giờ mở cửa")[0]?.id, "c05");
    assert.equal(idx.search("mien phi van chuyen")[0]?.id, "c04");
    assert.equal(idx.search("thực đơn tuần 1")[0]?.id, "c02");
    assert.equal(idx.search("om nghen")[0]?.id, "c09");
  });

  it("không khớp ⇒ []", () => {
    assert.deepEqual(idx.search("xyzabc quuux"), []);
    assert.deepEqual(idx.search("và là của"), []); // toàn stopword
    assert.deepEqual(idx.search(""), []);
  });

  it("giới hạn k và thứ tự xác định", () => {
    const r1 = idx.search("mẹ bầu", 2);
    assert.equal(r1.length, 2);
    const all = idx.search("mẹ bầu", 100);
    assert.ok(all.length > 2);
    assert.deepEqual(r1, all.slice(0, 2));
    for (let i = 1; i < all.length; i++) {
      const a = all[i - 1];
      const b = all[i];
      assert.ok(a.score > b.score || (a.score === b.score && a.id < b.id), "score giảm dần, hoà thì id tăng dần");
      assert.ok(b.score > 0);
    }
    assert.deepEqual(idx.search("mẹ bầu", 100), all, "chạy lại cho kết quả y hệt");
    assert.deepEqual(idx.search("mẹ bầu", 0), []);
  });

  it("hoà điểm ⇒ sắp theo id tăng dần", () => {
    const tie = new Bm25Index([
      { id: "b", text: "trà sữa" },
      { id: "a", text: "trà sữa" },
      { id: "c", text: "trà sữa" },
    ]);
    assert.deepEqual(tie.search("tra sua").map((x) => x.id), ["a", "b", "c"]);
  });

  it("titleWeight: token tiêu đề được cộng vào doc", () => {
    const docs: Bm25Doc[] = [
      { id: "x", title: "Bảo hành", text: "máy xay" },
      { id: "y", text: "máy xay bảo hành" },
    ];
    assert.equal(new Bm25Index(docs, { titleWeight: 0 }).search("bảo hành")[0]?.id, "y");
    assert.equal(new Bm25Index(docs, { titleWeight: 3 }).search("bảo hành")[0]?.id, "x");
  });
});

describe("Bm25Index hiệu năng", () => {
  // PRNG xác định (mulberry32)
  function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  it("5000 chunk × ~60 từ: search trung bình < 50 ms", () => {
    const rnd = mulberry32(20260927);
    const onsets = ["b", "c", "d", "đ", "g", "h", "k", "l", "m", "n", "ph", "qu", "s", "t", "th", "tr", "v", "x", "ng", "nh"];
    const nuclei = ["a", "ă", "â", "e", "ê", "i", "o", "ô", "ơ", "u", "ư", "ai", "ao", "ua", "ươ", "iê", "oa", "uy", "ơi", "ưa"];
    const codas = ["", "n", "m", "ng", "nh", "t", "c"];
    const vocabSet = new Set<string>();
    while (vocabSet.size < 2000) {
      const pick = <T>(arr: T[]) => arr[Math.floor(rnd() * arr.length)];
      vocabSet.add(pick(onsets) + pick(nuclei) + pick(codas));
    }
    const vocab = [...vocabSet];
    const word = () => vocab[Math.floor(rnd() * vocab.length)];

    const docs: Bm25Doc[] = [];
    for (let i = 0; i < 5000; i++) {
      const len = 50 + Math.floor(rnd() * 21);
      const words: string[] = [];
      for (let j = 0; j < len; j++) words.push(word());
      docs.push({ id: `d${String(i).padStart(5, "0")}`, text: words.join(" ") });
    }

    const t0 = performance.now();
    const big = new Bm25Index(docs);
    const buildMs = performance.now() - t0;
    assert.equal(big.size, 5000);

    const queries: string[] = [];
    for (let q = 0; q < 20; q++) {
      const n = 2 + Math.floor(rnd() * 4);
      const ws: string[] = [];
      for (let j = 0; j < n; j++) ws.push(word());
      queries.push(q % 2 === 0 ? ws.join(" ") : foldVi(ws.join(" ")));
    }
    big.search(queries[0], 4); // warm-up

    let hits = 0;
    const s0 = performance.now();
    for (const q of queries) hits += big.search(q, 4).length;
    const avgMs = (performance.now() - s0) / queries.length;

    console.log(`[bm25 perf] 5000 chunks: build ${buildMs.toFixed(1)} ms, search avg ${avgMs.toFixed(3)} ms over ${queries.length} queries`);
    assert.ok(hits > 0, "truy vấn tổng hợp phải có kết quả");
    assert.ok(avgMs < 50, `search trung bình ${avgMs.toFixed(3)} ms ≥ 50 ms`);
  });
});
