/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bizcityChatModelId } from "./chat-model-id.js";

describe("bizcityChatModelId", () => {
  it("bỏ :batch (biến thể chỉ cho Batch API)", () => {
    assert.equal(bizcityChatModelId("openai/gpt-5.6-luna:batch"), "openai/gpt-5.6-luna");
    assert.equal(bizcityChatModelId("openai/gpt-5.6-luna:BATCH"), "openai/gpt-5.6-luna");
  });
  it("giữ các hậu tố hợp lệ với chat và id thường", () => {
    for (const id of ["openai/gpt-5.6-luna", "meta/llama:free", "x/y:nitro", "x/y:online", "batch/model"]) {
      assert.equal(bizcityChatModelId(id), id);
    }
  });
});
