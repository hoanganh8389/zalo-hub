import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { describe, it } from "node:test";
import { isSessionConflictClose, reconnectDelayMs, startListener } from "./zalo-listener.js";

/**
 * Lỗi ĐÃ XẢY RA THẬT: `Listener` của zca-js kế thừa `EventEmitter` của Node,
 * mà Node có luật RIÊNG cho tên event "error" - `.emit("error", ...)` mà
 * không ai `.on("error", ...)` lắng nghe thì Node NÉM LỖI RA NGOÀI thay vì im
 * lặng bỏ qua như mọi tên event khác. `startListener` từng chỉ gọi
 * `api.listener.onError(cb)` (callback setter thường của zca-js, không phải
 * `.on()`), nên không chặn được luật đó - một lần mất mạng bình thường lúc
 * kết nối làm SẬP CẢ PROCESS.
 *
 * Dùng EventEmitter THẬT của Node, không phải mock tự chế gọi `.emit()` tùy
 * ý: bug nằm đúng ở hành vi CỦA EventEmitter thật, mock giả sẽ không bắt được.
 */

/** Dựng lại đúng hình dạng `Listener` của zca-js: EventEmitter + 4 callback setter cũ */
function fakeZcaListener() {
  const emitter = new EventEmitter() as EventEmitter & {
    onConnected: (cb: () => void) => void;
    onClosed: (cb: (code: number, reason: string) => void) => void;
    /** Deprecated callback setter của zca-js - vẫn phải có mặt trên fixture để
     * bản code CŨ (chưa sửa) gọi được, nếu không test đỏ vì lý do sai (TypeError
     * thiếu method) chứ không phải vì bắt được đúng cái throw cần bắt. */
    onError: (cb: (error: unknown) => void) => void;
    start: () => void;
    stop: () => void;
  };
  emitter.onConnected = () => {};
  emitter.onClosed = () => {};
  emitter.onError = () => {};
  emitter.start = () => {};
  emitter.stop = () => {};
  return emitter;
}

describe("startListener - lỗi kết nối KHÔNG được làm sập process", () => {
  it("emit('error', ...) từ zca-js không ném ra ngoài - đây chính là bug đã dính thật", () => {
    const listener = fakeZcaListener();
    const api = { listener } as unknown as import("zca-js").API;

    startListener("acc-test", api, () => {});

    // Mô phỏng ĐÚNG tình huống: zca-js gọi this.emit("error", event) khi
    // WebSocket connect lỗi (vd mất mạng, DNS/route chưa thông lúc khởi động)
    assert.doesNotThrow(
      () => listener.emit("error", new Error("connect ETIMEDOUT 49.213.95.30:443")),
      "một lỗi kết nối bình thường không được phép làm sập cả process",
    );
  });

  it("đối chứng: EventEmitter THẬT của Node xác nhận đúng luật này tồn tại", () => {
    // Không liên quan gì zca-js hay code của repo - chỉ chứng minh hành vi gốc
    // của Node mà cả bug lẫn bản sửa đều dựa vào, để không ai nghi ngờ đây là
    // suy diễn sai.
    const emitterTrong = new EventEmitter();
    assert.throws(
      () => emitterTrong.emit("error", new Error("khong ai nghe")),
      /khong ai nghe/,
      "EventEmitter không có ai .on('error', ...) PHẢI ném - đây là luật của Node, không phải giả định",
    );
  });

  it("stop() vẫn gọi được api.listener.stop() sau khi có lỗi - không rơi vào trạng thái kẹt", () => {
    const listener = fakeZcaListener();
    let daGoiStop = false;
    listener.stop = () => {
      daGoiStop = true;
    };
    const api = { listener } as unknown as import("zca-js").API;

    const stop = startListener("acc-test", api, () => {});
    listener.emit("error", new Error("loi mang"));
    stop();

    assert.equal(daGoiStop, true);
  });
});

describe("reconnectDelayMs - phiên khác giữ nick không được đá qua đá lại", () => {
  it("3000/3003 là xung đột phiên, mã khác thì không", () => {
    assert.equal(isSessionConflictClose(3000), true);
    assert.equal(isSessionConflictClose(3003), true);
    assert.equal(isSessionConflictClose(1006), false);
  });

  it("đóng thường lùi 1s,2s,4s... tối đa 60s", () => {
    assert.equal(reconnectDelayMs(0, 1006), 1000);
    assert.equal(reconnectDelayMs(3, 1006), 8000);
    assert.equal(reconnectDelayMs(20, 1006), 60_000);
  });

  it("xung đột phiên lùi 30s trở lên, tối đa 5 phút", () => {
    assert.equal(reconnectDelayMs(0, 3000), 30_000);
    assert.equal(reconnectDelayMs(1, 3000), 60_000);
    assert.equal(reconnectDelayMs(20, 3003), 300_000);
  });
});
