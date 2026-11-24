import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clientRefOf, hostOf, platformGroup, platformOfAccount, PLATFORM_GROUP_LABEL } from "./client-ref.js";

/** R-CLIENT-TREE - the shared names of the dashboard tree (pure parts; clientRefs() is one SELECT over these) */
describe("client-ref", () => {
  it("platformGroup: R-CT-3 map, Messenger + comments under Facebook, wp/web_guest under Web", () => {
    assert.equal(platformGroup("zalo"), "zalo");
    assert.equal(platformGroup("messenger"), "facebook");
    assert.equal(platformGroup("fb"), "facebook");
    assert.equal(platformGroup("fb_group"), "facebook");
    assert.equal(platformGroup("wp"), "web");
    assert.equal(platformGroup("web_guest"), "web");
    assert.equal(platformGroup("ZALO_OA"), "zalo_oa");
    assert.equal(platformGroup("unknown"), "other");
    assert.equal(platformGroup(null), "other");
    assert.equal(PLATFORM_GROUP_LABEL.zalo, "Zalo cá nhân");
  });

  it("platformOfAccount: the tenant web home is the web channel", () => {
    assert.equal(platformOfAccount("web-12"), "wp");
    assert.equal(platformOfAccount("0562608899"), "zalo");
    assert.equal(platformOfAccount("web-abc"), "zalo");
  });

  it("clientRefOf: domain from the callback host (never the opaque instance id) + key", () => {
    assert.equal(hostOf("https://www.NhaKhoaMinhAn.vn/wp-json/bizcity/v1"), "nhakhoaminhan.vn");
    assert.equal(hostOf("not a url"), "");
    assert.deepEqual(clientRefOf(37, "https://nhakhoaminhan.vn/cb"), { tenantId: 37, key: "k-37", domain: "nhakhoaminhan.vn", label: "nhakhoaminhan.vn · k-37" });
    assert.equal(clientRefOf(12, "").label, "k-12");
    assert.equal(clientRefOf(0, null).label, "Số của cell");
  });
});
