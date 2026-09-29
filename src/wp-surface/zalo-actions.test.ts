import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

// zalo-actions.ts kéo zca-js + safe-remote-download (env) ⇒ import động sau setupTestEnv.
let dataDir: string;
let za: typeof import("./zalo-actions.js");
let Reactions: typeof import("zca-js").Reactions;

before(async () => {
  dataDir = setupTestEnv();
  za = await import("./zalo-actions.js");
  ({ Reactions } = await import("zca-js"));
});

after(() => {
  cleanupTestEnv(dataDir);
});

describe("ACTION_SPECS", () => {
  it("bảng đóng, cùng tên zca (D-H5), scope/destructive hợp lý", () => {
    assert.equal(za.ACTION_NAMES.length, 20);
    assert.deepEqual(za.ACTION_NAMES.filter((n) => za.ACTION_SPECS[n]!.scope === "thread"), ["react", "send_sticker", "typing", "mark_seen", "undo"]);
    assert.deepEqual(za.ACTION_NAMES.filter((n) => za.ACTION_SPECS[n]!.scope === "account"), ["lock_poll", "create_group"]);
    assert.ok(za.ACTION_SPECS.kick_member!.destructive);
    assert.ok(!za.ACTION_SPECS.react!.destructive);
    assert.deepEqual(za.REACTION_KEYS, ["heart", "like", "haha", "wow", "ok", "rose", "kiss", "cry", "angry"]);
  });
});

describe("parseActionParams", () => {
  const bad = (name: string, body: Record<string, unknown>, re: RegExp, status = 400) => {
    assert.throws(
      () => za.parseActionParams(name, body),
      (err: unknown) => err instanceof za.ActionError && err.httpStatus === status && err.code === "invalid_param" && re.test(err.message),
      `${name} ${JSON.stringify(body)}`,
    );
  };

  it("react: reaction hợp lệ (không phân biệt hoa thường), msg_id bắt buộc", () => {
    assert.deepEqual(za.parseActionParams("react", { reaction: " LIKE ", msg_id: 123, cli_msg_id: "c" }), { reaction: "like", msg_id: "123", cli_msg_id: "c" });
    bad("react", { reaction: "thumbs", msg_id: "1" }, /reaction must be one of/);
    bad("react", { reaction: "like" }, /msg_id is required/);
    bad("react", { msg_id: "1" }, /reaction is required/);
  });

  it("send_sticker / lock_poll: id nguyên dương", () => {
    assert.deepEqual(za.parseActionParams("send_sticker", { sticker_id: "12", cate_id: "3" }), { sticker_id: 12, cate_id: 3, type: 0, keyword: "" });
    bad("send_sticker", { sticker_id: 0 }, /sticker_id/);
    bad("send_sticker", { sticker_id: 1.5 }, /sticker_id/);
    assert.deepEqual(za.parseActionParams("lock_poll", { poll_id: 9 }), { poll_id: 9 });
    bad("lock_poll", {}, /poll_id/);
  });

  it("typing / list_pending_members / get_group_admins không cần tham số", () => {
    for (const n of ["typing", "list_pending_members", "get_group_admins"]) assert.deepEqual(za.parseActionParams(n, {}), {});
  });

  it("mark_seen: msg_ids mảng không rỗng, cắt 200, bỏ rỗng", () => {
    assert.deepEqual(za.parseActionParams("mark_seen", { msg_ids: ["a", "", 5] }), { msg_ids: ["a", "5"] });
    bad("mark_seen", { msg_ids: [] }, /msg_ids/);
    bad("mark_seen", {}, /msg_ids/);
    const nhieu = za.parseActionParams("mark_seen", { msg_ids: Array.from({ length: 300 }, (_, i) => String(i)) });
    assert.equal((nhieu.msg_ids as string[]).length, 200);
  });

  it("undo: cần msg_id + cli_msg_id", () => {
    assert.deepEqual(za.parseActionParams("undo", { msg_id: "m", cli_msg_id: "c" }), { msg_id: "m", cli_msg_id: "c" });
    bad("undo", { msg_id: "m" }, /cli_msg_id/);
  });

  it("create_poll: 2..20 lựa chọn, cờ chấp nhận nhiều dạng", () => {
    assert.deepEqual(za.parseActionParams("create_poll", { question: "Ăn gì?", options: ["Phở", "", "Bún"], allow_multi_choices: "1", is_anonymous: "false", expired_minutes: "30" }), {
      question: "Ăn gì?",
      options: ["Phở", "Bún"],
      allow_multi_choices: true,
      is_anonymous: false,
      expired_minutes: 30,
    });
    assert.equal(za.parseActionParams("create_poll", { question: "q", options: ["a", "b"], expired_minutes: -5 }).expired_minutes, 0);
    bad("create_poll", { question: "q", options: ["a"] }, /options needs 2\.\.20/);
    bad("create_poll", { question: "q", options: Array.from({ length: 21 }, (_, i) => `o${i}`) }, /options needs/);
    bad("create_poll", { options: ["a", "b"] }, /question is required/);
  });

  it("uid: 3..32 chữ số", () => {
    assert.deepEqual(za.parseActionParams("kick_member", { user_id: 123456 }), { user_id: "123456" });
    bad("kick_member", { user_id: "12" }, /user_id must be a Zalo uid/);
    bad("kick_member", { user_id: "abc" }, /user_id/);
    bad("transfer_group_owner", {}, /user_id/);
  });

  it("set_group_deputy / set_member_blocked / set_invite_link / review_pending_member: boolean bắt buộc", () => {
    assert.deepEqual(za.parseActionParams("set_group_deputy", { user_id: "123", is_deputy: "true" }), { user_id: "123", is_deputy: true });
    bad("set_group_deputy", { user_id: "123" }, /is_deputy must be boolean/);
    bad("set_group_deputy", { user_id: "123", is_deputy: "yes" }, /is_deputy/);
    assert.deepEqual(za.parseActionParams("set_member_blocked", { user_id: "123", blocked: 0 }), { user_id: "123", blocked: false });
    assert.deepEqual(za.parseActionParams("set_invite_link", { enabled: 1 }), { enabled: true });
    bad("set_invite_link", {}, /enabled/);
    assert.deepEqual(za.parseActionParams("review_pending_member", { user_ids: ["111", "111", "222"], approve: false }), { user_ids: ["111", "222"], approve: false });
    assert.deepEqual(za.parseActionParams("review_pending_member", { user_id: "333", approve: true }), { user_ids: ["333"], approve: true });
    bad("review_pending_member", { user_ids: [], approve: true }, /non-empty array/);
    bad("review_pending_member", { user_ids: Array.from({ length: 51 }, () => "123"), approve: true }, /at most 50/);
  });

  it("rename_group / pin_note / change_group_avatar / create_group / add_group_members", () => {
    assert.deepEqual(za.parseActionParams("rename_group", { name: " Nhóm mới " }), { name: "Nhóm mới" });
    bad("rename_group", { name: "" }, /name is required/);
    assert.equal((za.parseActionParams("rename_group", { name: "x".repeat(200) }).name as string).length, 100);
    assert.deepEqual(za.parseActionParams("pin_note", { title: "Ghi chú" }), { title: "Ghi chú" });
    assert.deepEqual(za.parseActionParams("change_group_avatar", { image_url: "https://a/b.png" }), { image_url: "https://a/b.png" });
    bad("change_group_avatar", { image_url: "ftp://a/b.png" }, /http\(s\)/);
    assert.deepEqual(za.parseActionParams("create_group", { member_ids: ["123", "456"] }), { name: "", member_ids: ["123", "456"] });
    bad("create_group", { name: "x" }, /member_ids/);
    bad("add_group_members", { member_ids: ["1"] }, /member_ids/);
    bad("add_group_members", { member_ids: Array.from({ length: 101 }, () => "123") }, /at most 100/);
  });

  it("action lạ ⇒ ActionError 404 unknown_action", () => {
    assert.throws(
      () => za.parseActionParams("hack", {}),
      (err: unknown) => err instanceof za.ActionError && err.httpStatus === 404 && err.code === "unknown_action",
    );
  });
});

describe("runZaloAction", () => {
  const calls: [string, unknown[]][] = [];
  const api = new Proxy({} as Record<string, (...a: unknown[]) => Promise<unknown>>, {
    get: (_, prop: string) => async (...args: unknown[]) => {
      calls.push([prop, args]);
      switch (prop) {
        case "addReaction":
          return { msgIds: ["m1"] };
        case "sendSticker":
          return { msgId: 55 };
        case "createPoll":
          return { poll_id: 77 };
        case "getPendingGroupMembers":
          return { users: [{ uid: "1" }], time: 1 };
        case "getGroupInfo":
          return { gridInfoMap: { "123": { creatorId: "9", adminIds: ["8"], name: "G", totalMember: 4 } } };
        case "removeUserFromGroup":
          return { errorMembers: args[0] === "666" ? ["666"] : [] };
        case "reviewPendingMemberRequest":
          return { "1": 0 };
        case "enableGroupLink":
          return { link: "https://zalo.me/g/x" };
        case "createGroup":
          return { groupId: "g1", errorMembers: ["3"], sucessMembers: ["1", "2"] };
        case "addUserToGroup":
          return { errorMembers: [] };
        default:
          return {};
      }
    },
  });
  const target = { threadId: "123", kind: 1 as import("zca-js").ThreadType };
  const run = (name: string, p: Record<string, unknown>, t = target) => za.runZaloAction(api as unknown as import("zca-js").API, name, p, t);

  it("react: map key → Reactions, rơi về HEART khi lạ", async () => {
    calls.length = 0;
    assert.deepEqual(await run("react", { reaction: "like", msg_id: "m", cli_msg_id: "c" }, { threadId: "5", kind: 0 as import("zca-js").ThreadType }), { msg_ids: ["m1"] });
    assert.deepEqual(calls[0], ["addReaction", [Reactions.LIKE, { data: { msgId: "m", cliMsgId: "c" }, threadId: "5", type: 0 }]]);
    await run("react", { reaction: "khong-co", msg_id: "m" });
    assert.equal((calls[1]![1] as unknown[])[0], Reactions.HEART);
  });

  it("send_sticker / typing / mark_seen / undo / lock_poll", async () => {
    calls.length = 0;
    assert.deepEqual(await run("send_sticker", { sticker_id: 1, cate_id: 2, type: 3 }), { message_id: "55" });
    assert.deepEqual(calls[0], ["sendSticker", [{ id: 1, cateId: 2, type: 3 }, "123", 1]]);
    assert.deepEqual(await run("typing", {}), {});
    assert.deepEqual(calls[1], ["sendTypingEvent", ["123", 1]]);
    const seen = await run("mark_seen", { msg_ids: ["a"] });
    assert.equal(seen.unverified, true);
    assert.deepEqual(await run("undo", { msg_id: "m", cli_msg_id: "c" }), {});
    assert.deepEqual(calls[2], ["undo", [{ msgId: "m", cliMsgId: "c" }, "123", 1]]);
    assert.deepEqual(await run("lock_poll", { poll_id: 4 }), {});
    assert.deepEqual(calls[3], ["lockPoll", [4]]);
  });

  it("create_poll: expiredTime tính từ phút, 0 khi không đặt", async () => {
    calls.length = 0;
    const before = Date.now();
    assert.deepEqual(await run("create_poll", { question: "q", options: ["a", "b"], allow_multi_choices: true, is_anonymous: false, expired_minutes: 10 }), { poll_id: 77 });
    const arg = (calls[0]![1] as [Record<string, unknown>, string])[0];
    assert.equal(arg.question, "q");
    assert.deepEqual(arg.options, ["a", "b"]);
    assert.equal(arg.allowMultiChoices, true);
    assert.ok((arg.expiredTime as number) >= before + 10 * 60_000);
    await run("create_poll", { question: "q", options: ["a", "b"], expired_minutes: 0 });
    assert.equal((calls[1]![1] as [Record<string, unknown>])[0].expiredTime, 0);
  });

  it("nhóm: list_pending_members, get_group_admins, kick_member (errorMembers ⇒ 502 provider_rejected)", async () => {
    calls.length = 0;
    assert.deepEqual(await run("list_pending_members", {}), { members: [{ uid: "1" }] });
    assert.deepEqual(await run("get_group_admins", {}), { creator_id: "9", admin_ids: ["8"], name: "G", total_member: 4 });
    assert.deepEqual(await run("kick_member", { user_id: "555" }), { error_members: [] });
    await assert.rejects(
      run("kick_member", { user_id: "666" }),
      (err: unknown) => err instanceof za.ActionError && err.httpStatus === 502 && err.code === "provider_rejected",
    );
  });

  it("các action im lặng ⇒ unverified:true; link/ tạo nhóm trả kết quả", async () => {
    calls.length = 0;
    assert.deepEqual(await run("transfer_group_owner", { user_id: "1" }), { unverified: true });
    assert.deepEqual(calls[0], ["changeGroupOwner", ["1", "123"]]);
    await run("set_group_deputy", { user_id: "1", is_deputy: true });
    await run("set_group_deputy", { user_id: "1", is_deputy: false });
    assert.equal(calls[1]![0], "addGroupDeputy");
    assert.equal(calls[2]![0], "removeGroupDeputy");
    assert.deepEqual(await run("review_pending_member", { user_ids: ["1"], approve: true }), { result: { "1": 0 } });
    assert.deepEqual(calls[3], ["reviewPendingMemberRequest", [{ members: ["1"], isApprove: true }, "123"]]);
    await run("set_member_blocked", { user_id: "1", blocked: true });
    await run("set_member_blocked", { user_id: "1", blocked: false });
    assert.equal(calls[4]![0], "addGroupBlockedMember");
    assert.equal(calls[5]![0], "removeGroupBlockedMember");
    assert.deepEqual(await run("set_invite_link", { enabled: true }), { link: "https://zalo.me/g/x" });
    assert.deepEqual(await run("set_invite_link", { enabled: false }), {});
    assert.equal(calls[7]![0], "disableGroupLink");
    assert.deepEqual(await run("rename_group", { name: "N" }), {});
    assert.deepEqual(calls[8], ["changeGroupName", ["N", "123"]]);
    assert.deepEqual(await run("pin_note", { title: "T" }), {});
    assert.deepEqual(calls[9], ["createNote", [{ title: "T", pinAct: true }, "123"]]);
    assert.deepEqual(await run("create_group", { name: "", member_ids: ["1", "2", "3"] }), { group_id: "g1", error_members: ["3"], success_members: ["1", "2"] });
    assert.deepEqual(await run("add_group_members", { member_ids: ["1"] }), { error_members: [] });
    assert.deepEqual(calls[11], ["addUserToGroup", [["1"], "123"]]);
  });

  it("action lạ ⇒ 404 unknown_action", async () => {
    await assert.rejects(run("hack", {}), (err: unknown) => err instanceof za.ActionError && err.httpStatus === 404);
  });
});
