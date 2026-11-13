// @axis twin-agent-axis@1 pack projection-pack@1
import { PACK_KIND_MODE, readPack, type PackKind, type PackRefusal, type StoredPack } from "../../../brain-core/packs/store.js";
import { refreshPacksIfOld } from "../../../brain-core/packs/sync.js";
import { recordPackRead, type TurnAxis } from "../../turn-axis.js";
import { isAgentRole } from "../../turn-role.js";
import { asOfWithLocal } from "../as-of-local.js"; // [2026-10-11 10:05 PM Johnny Chu - Chu Hoàng Anh] giờ địa phương cạnh as_of (UTC)
import { ketQuaLoi, type KetQuaLoiTool } from "../tool-failure-result.js";

/**
 * PHASE-0.87 BC-4 - the one read path of the owner data tools (biz_*, astro_self). Goes through `readPack` (role → mode
 * → principal, R-TAA-8), asks for a background re-check when the copy is older than the 60 s window (never awaited),
 * records `{kind, version, as_of}` in the turn's `packs_read`, and turns every refusal into a `ketQuaLoi` whose text
 * tells the model what to say (the code first, so tests and traces can match it).
 */

const MODE_LABEL: Record<string, string> = {
  sales: "doanh số",
  orders: "đơn hàng",
  customers: "khách hàng",
  stock: "tồn kho",
  astro_self: "lá số của chủ",
  notebook: "sổ ghi chú",
};

export function ownerPackRefusal(code: PackRefusal, kind: PackKind): string {
  const what = MODE_LABEL[PACK_KIND_MODE[kind]] ?? kind;
  switch (code) {
    case "not_owner_turn":
      return `not_owner_turn: chỉ chủ tài khoản (nhắn riêng cho số này) mới xem được dữ liệu ${what}.`;
    case "mode_not_allowed":
      return `mode_not_allowed: chủ số chưa được cấp quyền xem ${what} qua Agent (Bot Studio - Agent của chủ).`;
    case "not_own_notebook":
      return `not_own_notebook: dữ liệu ${what} đang lưu ở máy chủ trả lời thuộc người khác - không đọc được.`;
    case "pack_missing":
      return `pack_missing: dữ liệu ${what} của số này chưa được đồng bộ về máy chủ trả lời (hoặc website chưa có nguồn này). Nói thật với chủ là chưa xem được, thử lại sau ít phút; không đoán số.`;
  }
}

export type OwnerPackOk<T> = { ok: true; pack: StoredPack; items: T[] };

export async function readOwnerPack<T>(axis: TurnAxis | undefined, kind: PackKind): Promise<OwnerPackOk<T> | KetQuaLoiTool> {
  if (!axis) return ketQuaLoi(ownerPackRefusal("not_owner_turn", kind));
  const r = await readPack<T>(axis.tenantId, axis.accountId, kind, { role: axis.role, modes: axis.modes, userHash: axis.userHash });
  if (isAgentRole(axis.role)) refreshPacksIfOld(axis.tenantId, axis.accountId);
  if (!r.ok) return ketQuaLoi(ownerPackRefusal(r.code, kind));
  recordPackRead(axis, { kind, version: r.pack.version, as_of: r.pack.asOf });
  return { ok: true, pack: r.pack, items: r.items };
}

/** One header line every owner data tool starts with: the model must quote the time of the data (R-TAA-8, §3 `as_of`) */
export function asOfLine(pack: StoredPack): string {
  const stale = pack.stale ? " - đang được đồng bộ lại, có thể chưa có thay đổi mới nhất" : "";
  return `as_of ${asOfWithLocal(pack.asOf)}${stale}`;
}

const nf = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 0 });

export function money(v: number, currency: string): string {
  return `${nf.format(v)} ${currency === "VND" ? "đ" : currency}`;
}
