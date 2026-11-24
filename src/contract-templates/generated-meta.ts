/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-17 11:27 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT3 — new file: bản ghi nhỏ về MỘT hợp đồng đã soạn (mẫu nào, bên B, đã thay gì) + cầu nối sang cổng gửi thay chủ.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "../config/env.js";
import { compactName } from "../agent/tools/owner-tools/read-file-tool.js";

/**
 * PHASE-0.120 doc 70 BR-7 / BR-9. Khi `compose_contract` dựng một file, nó ghi `data/contract-generated/<số>/<sha256 của file>.json`. Cổng gửi (`send_to_contact`)
 * đính kèm một file thì tra theo sha256 CỦA CHÍNH BYTE FILE: file đổi tên vẫn nhận ra, file bị sửa tay trong Word (byte khác) thì KHÔNG còn là "hợp đồng do cell soạn" và
 * đi đường gửi file thường. Không bảng DB mới; nằm dưới `data/` nên đi theo hạn dọn đĩa của cell, không đẩy lên Hub (BR-11).
 */
export type GeneratedMeta = {
  template: string;
  fileName: string;
  at: string;
  /** giá trị của trường được đánh dấu `role: "party"` (bên B), "" nếu mẫu không đánh dấu */
  party: string;
  changes: { label: string; to: string }[];
  /** [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] doc 82 §12 C4 — MỌI bên ký có trong file (bên A, bên B…; giá trị sau khi soạn). Gửi cho một bên nào trong đây không phải gửi nhầm. */
  parties?: string[];
};

const seg = (s: string): string => s.replace(/[^a-zA-Z0-9_-]/g, "_") || "x";
const dirOf = (accountId: string): string => path.join(dataDir, "contract-generated", seg(accountId));
export const sha256 = (data: Buffer): string => crypto.createHash("sha256").update(data).digest("hex");

export function saveGeneratedMeta(accountId: string, fileSha: string, meta: GeneratedMeta): void {
  try {
    const dir = dirOf(accountId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${seg(fileSha)}.json`), JSON.stringify(meta));
  } catch {
    /* thiếu bản ghi thì chỉ mất thẻ hợp đồng ở bước gửi, không được làm hỏng việc soạn */
  }
}

export function readGeneratedMeta(accountId: string, fileSha: string): GeneratedMeta | null {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(dirOf(accountId), `${seg(fileSha)}.json`), "utf8")) as GeneratedMeta;
    return m && typeof m.template === "string" && Array.isArray(m.changes) ? m : null;
  } catch {
    return null;
  }
}

/** Dòng cho chủ đọc trước khi duyệt gửi: tên file, bên B, mọi giá trị đã thay (có tổng tiền, ngày, số hợp đồng) */
export function contractCardLines(meta: GeneratedMeta): string[] {
  return [
    `📄 Hợp đồng theo mẫu «${meta.template}» - file ${meta.fileName}`,
    ...(meta.party ? [`Bên B: ${meta.party}`] : []),
    ...meta.changes.map((c) => `- ${c.label}: ${c.to}`),
  ];
}

/**
 * BR-9: tên bên B trong file KHÔNG liên quan tới tên người nhận ⇒ có thể gửi nhầm khách. "Liên quan" = chữ gộp không dấu của bên này chứa bên kia
 * (tên Zalo thường ngắn hơn tên công ty: "Nam Trần" ↔ "Công ty ABC - anh Nam Trần" vẫn khớp), hoặc chung một TỪ có từ 3 ký tự trở lên.
 * Không có tên bên B (mẫu không đánh dấu) ⇒ không thể kiểm ⇒ trả danh sách rỗng, KHÔNG chặn (cảnh báo nằm ở thẻ).
 */
export function mismatchedRecipients(party: string, recipientNames: readonly string[], otherParties: readonly string[] = []): string[] {
  const words = (s: string): string[] => s.normalize("NFD").replace(/\p{M}+/gu, "").replace(/đ/gi, "d").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
  // §12 C4: người nhận khớp BẤT KỲ bên ký nào (bên A hoặc bên B) ⇒ không phải gửi nhầm
  const sides = [party, ...otherParties].map((x) => ({ p: compactName(x), w: new Set(words(x)) })).filter((x) => x.p);
  if (sides.length === 0) return [];
  return recipientNames.filter((n) => {
    const r = compactName(n);
    if (!r) return true;
    return !sides.some(({ p, w }) => p.includes(r) || r.includes(p) || words(n).some((x) => w.has(x)));
  });
}
