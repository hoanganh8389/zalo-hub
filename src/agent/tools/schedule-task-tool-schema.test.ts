import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { zodSchema } from "ai";
import { scheduleTaskInputSchema } from "./schedule-task-tool-schema.js";

// [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.97 S97-W5 — ca thật "nhắc lịch anh 10 phút nữa gọi cho Hưng Trịnh": model điền trường không dùng
// bằng null / "" hoặc số phút dạng chữ, Zod từ chối cả lượt dù trường bắt buộc đã đủ.
const base = { action: "create", name: "Gọi cho Hưng Trịnh", kind: "message", payload: "Anh ơi, đến giờ gọi cho Hưng Trịnh." };

function parse(v: unknown) {
  return scheduleTaskInputSchema.safeParse(v);
}

describe("schedule_task schema chịu được cách điền của model (S97-W5)", () => {
  it("dạng chuẩn once + inMinutes vẫn đạt", () => {
    const r = parse({ ...base, schedule: { kind: "once", inMinutes: 10 } });
    assert.equal(r.success, true);
    if (r.success && r.data.action === "create") assert.deepEqual(r.data.schedule, { kind: "once", inMinutes: 10 });
  });

  it("trường không dùng là null hoặc chuỗi rỗng ⇒ coi như vắng, không từ chối", () => {
    for (const extra of [{ id: null, publish_scenario: null, skill: null }, { id: "", publish_scenario: "", skill: "  " }]) {
      const r = parse({ ...base, ...extra, schedule: { kind: "once", inMinutes: 10 } });
      assert.equal(r.success, true, JSON.stringify(extra));
      if (r.success && r.data.action === "create") {
        assert.equal(r.data.publish_scenario, undefined);
        assert.equal(r.data.skill, undefined);
      }
    }
  });

  it("số phút dạng chữ ⇒ số; thiếu kind mà có inMinutes ⇒ once; once + minutes ⇒ inMinutes", () => {
    for (const schedule of [{ kind: "once", inMinutes: "10" }, { inMinutes: 10 }, { kind: "once", minutes: 10 }, { kind: "once", minutes: "10" }]) {
      const r = parse({ ...base, schedule });
      assert.equal(r.success, true, JSON.stringify(schedule));
      if (r.success && r.data.action === "create") assert.deepEqual(r.data.schedule, { kind: "once", inMinutes: 10 });
    }
  });

  it("every + minutes dạng chữ vẫn là every", () => {
    const r = parse({ ...base, schedule: { kind: "every", minutes: "30" } });
    assert.equal(r.success, true);
    if (r.success && r.data.action === "create") assert.deepEqual(r.data.schedule, { kind: "every", minutes: 30 });
  });

  it("ca thật turn 2823: kind='message' kèm publish_scenario/skill rác ⇒ bỏ hai trường đó, KHÔNG từ chối", () => {
    for (const junk of [{ publish_scenario: "skill", skill: "oops" }, { publish_scenario: "x", skill: "xonsense" }]) {
      const r = parse({ ...base, schedule: { kind: "once", inMinutes: 10 }, ...junk });
      assert.equal(r.success, true, JSON.stringify(junk));
      if (r.success && r.data.action === "create") {
        assert.equal(r.data.kind, "message");
        assert.equal("publish_scenario" in r.data, false);
        assert.equal("skill" in r.data, false);
      }
    }
  });

  it("kind='agent' vẫn giữ publish_scenario và skill để doCreate kiểm", () => {
    const r = parse({ ...base, kind: "agent", schedule: { kind: "once", inMinutes: 10 }, publish_scenario: "web_post", skill: "nghien-cuu-dinh-duong" });
    assert.equal(r.success, true);
    if (r.success && r.data.action === "create") {
      assert.equal(r.data.publish_scenario, "web_post");
      assert.equal(r.data.skill, "nghien-cuu-dinh-duong");
    }
  });

  it("thiếu trường BẮT BUỘC thật sự vẫn bị từ chối, nêu đúng tên trường", () => {
    const miss = parse({ action: "create", kind: "message", payload: "x", schedule: { kind: "once", inMinutes: 10 } });
    assert.equal(miss.success, false);
    if (!miss.success) assert.ok(miss.error.issues.some((i) => i.path.join(".") === "name"));
    const noSched = parse({ ...base, schedule: null });
    assert.equal(noSched.success, false);
    if (!noSched.success) assert.ok(noSched.error.issues.some((i) => i.path.join(".") === "schedule"));
    assert.equal(parse({ action: "cancel", id: "" }).success, false, "cancel không id");
  });

  it("JSON Schema gửi cho model vẫn type:object, chỉ action bắt buộc, trường còn mô tả", () => {
    const js = zodSchema(scheduleTaskInputSchema).jsonSchema as { type?: string; required?: string[]; properties?: Record<string, { description?: string }> };
    assert.equal(js.type, "object");
    assert.deepEqual(js.required, ["action"]);
    for (const k of ["name", "kind", "payload", "schedule", "id", "publish_scenario", "skill"]) {
      assert.ok(js.properties?.[k]?.description, `${k} còn mô tả`);
    }
  });
});
