// @axis twin-agent-axis@1 block owner_agent
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OWNER_OVERLAY, STAFF_OVERLAY, axisPersonaSections, overlayForSurface } from "./owner-agent-prompt.js";
import { toolPersonaSections } from "./persona-tool-rules.js";

/**
 * PHASE-0.89: on the website the owner/staff prompt must not talk about "this number", and searching the notebooks must not start
 * with the Zalo "ask first" rule. Zalo bytes stay exactly as they were.
 */

const axis = (surface: "zalo_personal" | "twinchat" | "gpt", role: "owner" | "staff") =>
  ({ role, modes: ["notebook"], capture: { files: false, remember: false }, surface }) as never;

describe("web owner/staff overlay", () => {
  it("Zalo is byte-for-byte unchanged; web talks about the website, not 'số này'", () => {
    assert.equal(overlayForSurface(OWNER_OVERLAY, "zalo_personal"), OWNER_OVERLAY);
    assert.equal(overlayForSurface(OWNER_OVERLAY, undefined), OWNER_OVERLAY);
    assert.equal(overlayForSurface(STAFF_OVERLAY, "zalo_personal"), STAFF_OVERLAY);
    for (const surface of ["twinchat", "gpt"] as const) {
      const o = axisPersonaSections(axis(surface, "owner")).join("\n");
      assert.match(o, /chat với bạn trên website là CHỦ của website này/);
      assert.doesNotMatch(o, /của số này|nhắn riêng với bạn/);
      const s = axisPersonaSections(axis(surface, "staff")).join("\n");
      assert.match(s, /chat với bạn trên website là NHÂN SỰ của shop/);
      assert.doesNotMatch(s, /nhắn riêng với bạn là NHÂN SỰ/);
    }
    const z = axisPersonaSections(axis("zalo_personal", "owner")).join("\n");
    assert.match(z, /nhắn riêng với bạn là CHỦ tài khoản của số này/);
  });

  it("notebook rule: Zalo keeps 'ask first'; the web variant searches at once and cites; they never appear together", () => {
    const zalo = toolPersonaSections(["notebook_search", "notebook_search:mine"]).join("\n");
    assert.match(zalo, /HỎI TRƯỚC/);
    const web = toolPersonaSections(["notebook_search", "notebook_search:mine_web"]).join("\n");
    assert.match(web, /gọi notebook_search ngay/);
    assert.match(web, /KHÔNG hỏi lại xin phép/);
    assert.doesNotMatch(web, /HỎI TRƯỚC/);
    assert.match(web, /nêu nguồn/);
    assert.doesNotMatch(zalo, /KHÔNG hỏi lại xin phép/);
  });
});
