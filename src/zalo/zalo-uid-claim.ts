import { findAccountByZaloUid, setAccountStatus, updateAccount, type AccountConfig } from "../config/account-store.js";
import { env } from "../config/env.js";
import { getDb } from "../db/index.js";
import { hashIdentifier } from "../hub-sink/hub-client.js";
import { emitHubEvent, isHubAccount } from "../hub-sink/hub-sink.js";
import { createLogger } from "../shared/logger.js";
import { audit } from "../tenant/audit-log.js";

const log = createLogger("zalo-uid-claim");

/**
 * Một Zalo uid chỉ sống ở MỘT account trong cell - bất kể account đó thuộc
 * tenant nào (10 §2, parity `sessionManager.getOwnId` của zca). Zalo chỉ cho
 * một listener web mỗi uid nên phiên của account cũ đã chết thật; ta đá nó ra
 * để trạng thái khớp thực tế và để chủ cũ biết lý do.
 *
 * Kịch bản chính: tenant B quét QR bằng số Zalo đang chạy ở tenant A. Quét QR
 * cần cầm điện thoại đang đăng nhập số đó nên B hợp lệ - không thể từ chối (Zalo
 * cũng sẽ đá A) mà phải xử lý sạch:
 *   - account của A: `logged_out` + `enabled=false` + xoá uid (QR của A sẽ bật lại);
 *     KHÔNG xoá tin/contact/trí nhớ của A - dữ liệu thuộc A, không thuộc số điện thoại;
 *   - A nhận `supersede_notify` qua outbox của CHÍNH tenant A; khi khác tenant thì
 *     `new_account_id` để rỗng (id account của B không được sang site của A);
 *   - dấu vết audit ở CẢ HAI tenant, mỗi bên chỉ thấy phần của mình;
 *   - dữ liệu của A và B tách hẳn: contact/thread/tin theo account, không trộn.
 * Hai QR chạy đồng thời cùng uid: chỉ MỘT thắng nhờ UNIQUE `zalo_uid` ở DB
 * (migration 005); bên thua thấy lỗi trùng, đá bên thắng rồi thử lại (tối đa
 * `MAX_ATTEMPTS`) - nghĩa là "người quét sau cùng thắng", đúng ý người dùng.
 *
 * Không xử lý được ở cell (cần Hub): uid đang chạy ở provider zca, hoặc ở cell
 * khác - Zalo vẫn đá phiên cũ nhưng cell này không biết cho tới khi listener báo lỗi.
 */

export type ZaloUidClaimResult = {
  /** Account bị đá (nếu có) */
  supersededAccountId?: string;
  /** Account bị đá thuộc tenant khác với account đang quét */
  crossTenant: boolean;
};

const MAX_ATTEMPTS = 3;

function laLoiTrungUid(err: unknown): boolean {
  const m = err instanceof Error ? err.message : String(err);
  return /UNIQUE constraint failed: accounts\.zalo_uid|uq_accounts_zalo_uid|Duplicate entry/i.test(m);
}

export async function claimZaloUid(
  config: Pick<AccountConfig, "id" | "tenantId">,
  selfId: string,
  stopAccount: (accountId: string) => void,
): Promise<ZaloUidClaimResult> {
  const ketQua: ZaloUidClaimResult = { crossTenant: false };
  for (let lan = 1; lan <= MAX_ATTEMPTS; lan++) {
    const cu = await findAccountByZaloUid(selfId);
    if (cu && cu.id !== config.id) {
      const khacTenant = cu.tenantId !== config.tenantId;
      stopAccount(cu.id);
      await setAccountStatus(cu.id, "logged_out", ""); // giải phóng uid TRƯỚC khi account mới nhận
      await updateAccount(cu.id, { enabled: false });
      log.warn(
        { accountId: config.id, supersededAccountId: cu.id, crossTenant: khacTenant },
        "Uid Zalo đã đăng nhập ở account khác - account cũ bị đá",
      );
      if (isHubAccount(cu.id)) {
        await emitHubEvent(cu.id, {
          event: "supersede_notify",
          bridge_instance_id: env.CELL_ID,
          superseded_account_id: cu.id,
          new_account_id: khacTenant ? "" : config.id,
          reason: khacTenant ? "same_zalo_uid_logged_in_by_another_tenant" : "same_zalo_uid_logged_in_elsewhere",
          trace_id: hashIdentifier(`superseded:${cu.id}:${config.id}`),
        });
      }
      if (cu.tenantId > 0) {
        await audit({
          tenantId: cu.tenantId,
          accountId: cu.id,
          actor: "cell",
          action: "account.superseded",
          detail: { reason: khacTenant ? "another_tenant" : "same_tenant" },
        });
      }
      if (config.tenantId > 0) {
        await audit({
          tenantId: config.tenantId,
          accountId: config.id,
          actor: "cell",
          action: "account.took_zalo_uid",
          detail: { displaced: khacTenant ? "another_tenant_account" : "own_account" },
        });
      }
      ketQua.supersededAccountId = cu.id;
      ketQua.crossTenant = khacTenant;
    }
    try {
      // Đặt chỗ uid NGAY (trước khi bật listener) - UNIQUE ở DB chốt người thắng
      await getDb().run("UPDATE accounts SET zalo_uid = ? WHERE id = ?", [selfId, config.id]);
      return ketQua;
    } catch (err) {
      if (!laLoiTrungUid(err) || lan === MAX_ATTEMPTS) throw err;
      log.warn({ accountId: config.id, lan }, "Hai QR cùng uid chạy đồng thời - đá bên vừa thắng rồi thử lại");
    }
  }
  return ketQua;
}
