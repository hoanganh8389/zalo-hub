import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { API } from "zca-js";
import { laAdminThat, layAdminThatCuaNhom } from "./group-admin-lookup.js";

/** Không chạm DB/env - test đồng bộ trực tiếp, không cần setupTestEnv */

function fakeApi(getGroupInfo: (threadId: string) => unknown): API {
  return { getGroupInfo } as unknown as API;
}

describe("layAdminThatCuaNhom", () => {
  it("đọc đúng creatorId/adminIds/tên từ gridInfoMap (đúng cách get-group-info-tool.ts đọc)", async () => {
    const api = fakeApi(() => ({
      gridInfoMap: {
        "t-1": {
          creatorId: "owner-1",
          adminIds: ["deputy-1", "deputy-2"],
          currentMems: [
            { id: "owner-1", dName: "Minh" },
            { id: "deputy-1", dName: "Trịnh" },
          ],
        },
      },
    }));
    const ra = await layAdminThatCuaNhom(api, "t-1");
    assert.deepEqual(ra, {
      ownerId: "owner-1",
      adminIds: ["deputy-1", "deputy-2"],
      names: { "owner-1": "Minh", "deputy-1": "Trịnh" },
    });
  });

  it("thiếu creatorId (chuỗi rỗng hoặc không phải string) -> ownerId null, không đoán", async () => {
    const api = fakeApi(() => ({ gridInfoMap: { "t-1": { creatorId: "", adminIds: [] } } }));
    const ra = await layAdminThatCuaNhom(api, "t-1");
    assert.equal(ra?.ownerId, null);
  });

  it("adminIds không phải mảng -> trả mảng rỗng thay vì crash", async () => {
    const api = fakeApi(() => ({ gridInfoMap: { "t-1": { creatorId: "o1", adminIds: null } } }));
    const ra = await layAdminThatCuaNhom(api, "t-1");
    assert.deepEqual(ra?.adminIds, []);
  });

  it("getGroupInfo ném lỗi -> trả null, KHÔNG throw ra ngoài", async () => {
    const api = fakeApi(() => {
      throw new Error("mất mạng");
    });
    const ra = await layAdminThatCuaNhom(api, "t-1");
    assert.equal(ra, null);
  });
});

describe("laAdminThat", () => {
  const admins = { ownerId: "owner-1", adminIds: ["deputy-1"], names: {} };

  it("đúng ownerId -> true", async () => assert.equal(laAdminThat(admins, "owner-1"), true));
  it("đúng 1 trong adminIds -> true", async () => assert.equal(laAdminThat(admins, "deputy-1"), true));
  it("không khớp ai -> false", async () => assert.equal(laAdminThat(admins, "nguoi-la"), false));
  it("admins = null (lấy thất bại) -> luôn false, KHÔNG coi ai cũng là admin", async () =>
    assert.equal(laAdminThat(null, "owner-1"), false));
});
