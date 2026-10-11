import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { API } from "zca-js";
import { ThreadType } from "zca-js";
import type { AccountConfig } from "../../config/account-store.js";
import type { ParsedMessage } from "../../zalo/zalo-message-parser.js";
import { ketQuaThanhCong, loiCuaTool } from "./tool-failure-result-test-helper.js";
import {
  createSetGroupInviteLinkTool,
  createRenameGroupTool,
  createChangeGroupAvatarTool,
  createPinGroupNoteTool,
} from "./group-admin-settings-tools.js";

const OWNER = "123456789012345678";
const account = (ownerUserId: string): AccountConfig => ({ id: "acc-1", ownerUserId }) as AccountConfig;

const msg = (senderId = OWNER): ParsedMessage =>
  ({
    accountId: "acc-1",
    threadId: "nhom-1",
    threadType: ThreadType.Group,
    isGroup: true,
    senderId,
    senderName: "Chủ",
    text: "",
    images: [],
    msgId: "m0",
    cliMsgId: "c0",
    isSelf: false,
    mentionsMe: false,
    rawData: {},
  }) as ParsedMessage;

/* eslint-disable @typescript-eslint/no-explicit-any */
const chay = (tool: unknown, input: unknown): Promise<unknown> => (tool as any).execute(input, {});
const ctxOf = (api: Partial<API>): any => ({ port: { surface: "zalo_personal", zalo: api as API }, account: account(OWNER), message: msg() });
const ctxKhongPhaiChu = (api: Partial<API>): any => ({ port: { surface: "zalo_personal", zalo: api as API }, account: account(OWNER), message: msg("nguoi-la") });

describe("set_group_invite_link", () => {
  it("enabled=true gọi enableGroupLink, trả về link", async () => {
    const ctx = ctxOf({ enableGroupLink: async () => ({ link: "https://zalo.me/g/abc", expiration_date: 0, enabled: 1 }) });
    const ra = ketQuaThanhCong(
      await chay(createSetGroupInviteLinkTool(ctx), { groupId: "g1", enabled: true, confirm: "YES" }),
    );
    assert.match(ra, /https:\/\/zalo\.me\/g\/abc/);
  });

  it("enabled=false gọi disableGroupLink", async () => {
    let goi = false;
    const ctx = ctxOf({ disableGroupLink: async () => ((goi = true), "") });
    const ra = ketQuaThanhCong(
      await chay(createSetGroupInviteLinkTool(ctx), { groupId: "g1", enabled: false, confirm: "YES" }),
    );
    assert.equal(goi, true);
    assert.match(ra, /tắt link mời/i);
  });

  it("không phải chủ: bị chặn", async () => {
    const ctx = ctxKhongPhaiChu({ enableGroupLink: async () => ({ link: "x", expiration_date: 0, enabled: 1 }) });
    const ra = await chay(createSetGroupInviteLinkTool(ctx), { groupId: "g1", enabled: true, confirm: "YES" });
    assert.match(loiCuaTool(ra), /chỉ chủ tài khoản/i);
  });
});

describe("rename_group", () => {
  it("thành công", async () => {
    const ctx = ctxOf({ changeGroupName: async () => ({ status: 0 }) });
    const ra = ketQuaThanhCong(
      await chay(createRenameGroupTool(ctx), { groupId: "g1", name: "Tên mới", confirm: "YES" }),
    );
    assert.match(ra, /Tên mới/);
  });

  it("bỏ trống groupId -> tự dùng threadId của nhóm đang chat", async () => {
    let gidNhanDuoc = "";
    const ctx = ctxOf({
      changeGroupName: async (_name, groupId) => ((gidNhanDuoc = groupId), { status: 0 }),
    });
    await chay(createRenameGroupTool(ctx), { name: "Tên mới", confirm: "YES" });
    assert.equal(gidNhanDuoc, "nhom-1", "phải rơi về threadId của tin đang xử lý, không phải chuỗi rỗng/undefined");
  });
});

describe("pin_group_note", () => {
  it("thành công, gọi createNote với pinAct:true", async () => {
    let thamSo: unknown;
    const ctx = ctxOf({
      createNote: async (options: unknown) => {
        thamSo = options;
        return {} as never;
      },
    });
    const ra = ketQuaThanhCong(
      await chay(createPinGroupNoteTool(ctx), { groupId: "g1", title: "Thông báo quan trọng", confirm: "YES" }),
    );
    assert.match(ra, /Đã ghim/);
    assert.deepEqual(thamSo, { title: "Thông báo quan trọng", pinAct: true });
  });
});

describe("change_group_avatar - chỉ đo phần gate (phần tải ảnh dùng chung hạ tầng send_file đã test riêng)", () => {
  it("không phải chủ: bị chặn TRƯỚC khi tải ảnh", async () => {
    let taiAnh = false;
    const ctx = ctxKhongPhaiChu({
      changeGroupAvatar: async () => ((taiAnh = true), ""),
    });
    const ra = await chay(createChangeGroupAvatarTool(ctx), {
      groupId: "g1",
      imageUrl: "https://example.com/a.png",
      confirm: "YES",
    });
    assert.match(loiCuaTool(ra), /chỉ chủ tài khoản/i);
    assert.equal(taiAnh, false);
  });
});
