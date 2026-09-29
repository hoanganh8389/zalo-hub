import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mapQrStatus } from "./qr-status-map.js";
import type { QrSessionStatus } from "./runtime.js";

// Module thuần (chỉ import type) - kiểm từng ô của bảng ánh xạ Libe → zca.
const ALL: QrSessionStatus["status"][] = ["idle", "starting", "waiting_scan", "scanned", "success", "declined", "error", "timeout"];

describe("mapQrStatus", () => {
  it("đang chạy ⇒ connected bất kể phiên QR / credentials", () => {
    for (const status of ALL) {
      for (const creds of [true, false]) {
        assert.deepEqual(mapQrStatus({ status }, true, creds), { status: "connected", session_live: true, runtime_status: "connected" }, `${status}/${creds}`);
      }
    }
  });

  it("bảng ánh xạ khi KHÔNG chạy", () => {
    const base = { session_live: false, runtime_status: "session_unavailable" as const };
    const table: [QrSessionStatus, boolean, Record<string, unknown>][] = [
      [{ status: "starting" }, false, { ...base, status: "pending_qr" }],
      [{ status: "scanned" }, false, { ...base, status: "pending_qr" }],
      [{ status: "waiting_scan", qrDataUri: "data:image/png;base64,QUJD" }, false, { ...base, status: "pending_qr", qr_base64: "QUJD" }],
      [{ status: "waiting_scan" }, false, { ...base, status: "pending_qr", qr_base64: undefined }],
      [{ status: "success" }, false, { status: "connected", session_live: true, runtime_status: "connected" }],
      [{ status: "declined" }, true, { ...base, status: "logged_out" }],
      [{ status: "declined" }, false, { ...base, status: "logged_out" }],
      [{ status: "error", error: "boom" }, true, { ...base, status: "expired" }],
      [{ status: "timeout" }, false, { ...base, status: "expired" }],
      [{ status: "idle" }, true, { ...base, status: "expired" }],
      [{ status: "idle" }, false, { ...base, status: "logged_out" }],
    ];
    for (const [session, creds, expected] of table) {
      assert.deepEqual(mapQrStatus(session, false, creds), expected, `${session.status}/creds=${creds}`);
    }
  });

  it("qr_base64 chỉ bỏ tiền tố data:image/png;base64, - URI khác giữ nguyên", () => {
    assert.equal(mapQrStatus({ status: "waiting_scan", qrDataUri: "data:image/jpeg;base64,XYZ" }, false, false).qr_base64, "data:image/jpeg;base64,XYZ");
    assert.equal(mapQrStatus({ status: "waiting_scan", qrDataUri: "ABC" }, false, false).qr_base64, "ABC");
  });

  it("trạng thái lạ rơi về nhánh idle", () => {
    const r = mapQrStatus({ status: "la" as QrSessionStatus["status"] }, false, true);
    assert.equal(r.status, "expired");
  });
});
