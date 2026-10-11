import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { s81Body } from "../s81-fixture.js";
import { s85Body } from "../s85-fixture.js";
import { tenantSnapshotSchema } from "./schema.js";

/**
 * PHASE-0.85 §Z2 (S85-A2): `tenantSnapshotSchema` giờ nhận `bizcity-provider-plane/1.0 | 1.1` - Hub
 * cũ (0.81) gửi 1.0 không có `capabilities`/`currency`/`tz` vẫn phải qua được nguyên vẹn.
 */
describe("tenantSnapshotSchema (Z2)", () => {
  it("snapshot 1.0 (Hub 0.81, không có capabilities) vẫn hợp lệ - cell mới không vỡ với Hub cũ", () => {
    const body = s81Body<Record<string, unknown>>("tenant-snapshot.put");
    assert.equal(body.contract, "bizcity-provider-plane/1.0");
    const parsed = tenantSnapshotSchema.parse(body);
    assert.equal(parsed.capabilities, undefined);
    assert.equal(parsed.currency, undefined);
  });

  it("snapshot 1.1 (PHASE-0.85) hợp lệ với capabilities/currency/tz", () => {
    const body = s85Body<Record<string, unknown>>("tenant-snapshot.v11");
    assert.equal(body.contract, "bizcity-provider-plane/1.1");
    const parsed = tenantSnapshotSchema.parse(body);
    assert.ok(parsed.capabilities);
    assert.equal(parsed.capabilities!.create_image!.allowed, true);
    assert.equal(parsed.currency?.code, "USD");
    assert.equal(parsed.tz, "Asia/Ho_Chi_Minh");
  });

  it("contract lạ (không phải 1.0 hay 1.1) ⇒ từ chối", () => {
    const body = { ...s85Body<Record<string, unknown>>("tenant-snapshot.v11"), contract: "bizcity-provider-plane/2.0" };
    assert.equal(tenantSnapshotSchema.safeParse(body).success, false);
  });
});
