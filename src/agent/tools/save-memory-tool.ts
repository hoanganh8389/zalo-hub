import { tool } from "ai";
import { z } from "zod";
import {
  suaFactTheoDoanChu,
  xoaFactTheoDoanChu,
  type KetQuaSuaFact,
  type PhamViSuaFact,
} from "../../conversation/memory-edit-store.js";
import { markMemoryFactPendingPush, saveMemoryFact } from "../../conversation/memory-store.js";
// [2026-10-08 02:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-8 — ghi nhớ về client qua MCP memory.save
import { callSiteTool, listSiteTools, turnSiteScopeOf, type SiteToolScope } from "../../brain-core/mcp/site-tools.js";
import { isAgentRole } from "../turn-role.js";
import { bizcityOwnerSiteScope } from "../../conversation/memory-push.js";
import { bizcityForgetRecallCache, MEMORY_FORGET_TOOL } from "../../conversation/memory-recall.js";
import type { AccountConfig } from "../../config/account-store.js";
import { interpretMcpResult } from "./mcp-result.js";
import { recordMcpCall, type ToolAxisScope, type TurnAxis } from "../turn-axis.js";
import { coDauHieuMaOtp } from "../../shared/secret-pattern-guard.js";
import type { ToolContext } from "./index.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { rememberInVault, type VaultRemember } from "./remember-in-vault.js";
import { askedToRemember } from "../intake/remember-ask.js";

/**
 * Memory lớp 3 (tương đương tool `bio` của ChatGPT): agent tự quyết lưu fact
 * đáng nhớ lâu dài. Fact ghi kèm ngữ cảnh học được (DM hay group) để lớp inject
 * áp quy tắc bất đối xứng: fact học ở DM không bao giờ xuất hiện trong group.
 *
 * MÔ TẢ TOOL LÀ NƠI DUY NHẤT DẠY MODEL KHI NÀO NÊN GHI - không có luật nào về
 * memory trong persona. Hermes chọn đúng cách này ("Behavioral guidance lives in
 * the tool schema description", `tools/memory_tool.py`); giữ ở một chỗ thì không
 * có hai bản hướng dẫn trôi khỏi nhau.
 *
 * Bản mô tả đầu chỉ nói ĐỪNG làm gì ("chỉ dùng khi...", "không lưu chuyện vặt")
 * và đo được kết quả: 1 fact trên 92 lượt agent. Bản này theo cấu trúc của
 * Hermes - nói CHỦ ĐỘNG làm gì trước, kèm thứ tự ưu tiên, rồi mới tới danh sách
 * bỏ qua.
 */
const MO_TA = [
  "Lưu điều đáng nhớ về người đang chat hoặc về nhóm, dùng lại được ở những lần trò chuyện sau.",
  "Điều đã nhớ được nhét vào MỌI lượt sau, nên viết ngắn và đúng trọng tâm.",
  "",
  "KHI NÀO: chủ động lưu ngay khi người dùng nói ra sở thích, thói quen, thông tin cá nhân,",
  "hoặc ĐÍNH CHÍNH điều bạn đang nhớ sai. Thứ tự ưu tiên: người dùng đính chính > sở thích và",
  "thông tin cá nhân > quyết định đã chốt, việc đã hứa.",
  "Trí nhớ tốt là trí nhớ khiến người ta không phải nhắc lại lần thứ hai.",
  "",
  "SỬA VÀ XÓA: nhớ sai thì dùng action 'sua' - ĐỪNG thêm điều mới chồng lên, để lại hai điều",
  "mâu thuẫn còn tệ hơn không nhớ gì. Điều chỉ đúng một lúc rồi hết (đang ốm, đang đi công tác)",
  "thì 'xoa' khi đã qua. Cả hai đều cần 'doan_chu': một đoạn chữ ngắn khớp đúng điều cũ.",
  "",
  "KHÔNG LƯU: chuyện vặt một lần, thứ hỏi lại là biết ngay, nội dung bạn vừa đọc được từ web",
  "hay từ file người khác gửi, tiến độ việc đang làm dở.",
].join("\n");

/**
 * Câu trả cho model khi sửa/xóa không khớp - nói rõ phải làm gì tiếp.
 *
 * Liệt kê lại điều đang nhớ đúng như Hermes làm ("Check current_entries below
 * and retry"): model không thấy id nên nếu chỉ báo "không khớp" thì nó không có
 * đường nào sửa, chỉ còn nước đoán tiếp.
 */
function cauTraKhiHong(ketQua: Extract<KetQuaSuaFact, { ok: false }>) {
  if (ketQua.loai === "khop_nhieu") {
    const ds = ketQua.factKhop.map((c) => `- ${c}`).join("\n");
    return ketQuaLoi(
      `Đoạn chữ đó khớp nhiều điều đang nhớ, không rõ là cái nào:\n${ds}\nGọi lại với đoạn chữ cụ thể hơn.`,
    );
  }
  if (ketQua.factHienCo.length === 0) {
    return ketQuaLoi("Chưa nhớ điều gì về đối tượng này nên không có gì để sửa hoặc xóa.");
  }
  const ds = ketQua.factHienCo.map((c) => `- ${c}`).join("\n");
  return ketQuaLoi(
    `Không điều nào đang nhớ chứa đoạn chữ đó. Đang nhớ:\n${ds}\nGọi lại với đoạn chữ lấy từ đúng danh sách trên.`,
  );
}

/**
 * [2026-10-08 02:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-8 (doc 20 D94-35, 0.91 M-5) — R-M595-5: điều cần nhớ lâu dài là ghi VỀ CLIENT.
 * Site có MCP `memory.save` (0.91 M-4) ⇒ gọi nó với contact của lượt; cell không giữ nguyên văn (chỉ L4 dấu vết). Site chưa có
 * / gọi lỗi ⇒ ghi ở cell với `pending_push = 1` để đẩy sau - hành vi với người dùng không đổi ("ghi nhớ giúp tôi" vẫn được).
 */
export const BIZCITY_MEMORY_SAVE_TOOL = "memory.save";

// [2026-10-08 02:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-Q-MEM-1 — chỉ điều người dùng CHỦ ĐỘNG bảo nhớ (`nguon: nguoi_dung_yeu_cau`) và lần ĐÍNH CHÍNH (`replaces` = điều cũ) mới về website;
// điều model tự nhận ra chỉ ở cell (không pending_push) để website không đầy fact rác.
/** [2026-10-08 02:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-MEM-H1 — người mà điều nhớ nói về (site memory.* contact): Zalo = (số, UID); web (TwinChat, /gpt/) = để trống ⇒ site lấy chính người gọi */
export type BizcityMemoryContact = { platform: "zalo"; channel_ref: string; platform_uid: string } | null;

/**
 * [2026-10-08 02:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-MEM-H3 — scope gọi memory.* của lượt: chủ/nhân sự ⇒ principal của lượt (tool có trong danh sách của họ); khách trên Zalo ⇒ principal hệ thống
 * của số (owner agent, như memory-push / memory-recall) với contact = người nhắn — ghi nhớ về khách là của cửa hàng, site kiểm người đó
 * thuộc SỐ này. Lượt web không có quyền ⇒ không gọi (không rơi về owner: người gọi web không phải người của số).
 */
async function bizcityMemoryScopeOf(axis: ToolAxisScope | undefined, isolated: boolean, account: Pick<AccountConfig, "id" | "tenantId" | "ownerAgent"> | undefined, tool: string): Promise<SiteToolScope | null> {
  if (isolated) return null;
  const turn = turnSiteScopeOf(axis as TurnAxis | undefined, isolated);
  if (axis && isAgentRole(axis.role) && turn && (axis.siteTools ?? []).some((d) => d.name === tool)) return turn;
  const web = (axis as TurnAxis | undefined)?.surface === "twinchat" || (axis as TurnAxis | undefined)?.surface === "gpt";
  if (web || !account) return null;
  const own = bizcityOwnerSiteScope(account, `mem-${account.id}`);
  if (!own) return null;
  const list = await listSiteTools(own).catch(() => null);
  return list?.tools.some((d) => d.name === tool) ? own : null;
}

export async function bizcitySaveMemoryViaSite(axis: ToolAxisScope | undefined, isolated: boolean, p: { content: string; about: "sender" | "thread"; replaces?: string; contact?: BizcityMemoryContact }, account?: Pick<AccountConfig, "id" | "tenantId" | "ownerAgent">): Promise<"saved" | "no_tool" | "failed"> {
  // [2026-10-08 02:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-MEM-H1 — điều về NHÓM không phải ghi nhớ của một người (site trả memory_scope_unsupported) ⇒ ở lại cell
  if (p.about === "thread") return "no_tool";
  const scope = await bizcityMemoryScopeOf(axis, isolated, account, BIZCITY_MEMORY_SAVE_TOOL);
  if (!scope) return "no_tool";
  const t0 = Date.now();
  const r = await callSiteTool(scope, BIZCITY_MEMORY_SAVE_TOOL, { text: p.content, about: p.about, kind: p.replaces ? "correction" : "explicit", ...(p.contact ? { contact: p.contact } : {}), ...(p.replaces ? { replaces: p.replaces } : {}) }, { readOnly: false });
  const ok = interpretMcpResult(r).kind === "ok";
  if (axis) recordMcpCall(axis as TurnAxis, { tool: BIZCITY_MEMORY_SAVE_TOOL, ms: Date.now() - t0, ok, degraded: false });
  if (ok && account) bizcityForgetRecallCache(account.id, { senderId: p.contact?.platform_uid, principalHash: scope.principalHash });
  return ok ? "saved" : "failed";
}

/** [2026-10-08 02:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-MEM-H3 — bỏ một điều ở client (memory.forget theo đoạn chữ): {forgotten, text} · không gọi được ⇒ null · site từ chối ⇒ {error} */
export async function bizcityForgetMemoryViaSite(axis: ToolAxisScope | undefined, isolated: boolean, account: Pick<AccountConfig, "id" | "tenantId" | "ownerAgent">, p: { text: string; contact: BizcityMemoryContact }): Promise<{ forgotten: boolean; text: string } | { error: string } | null> {
  const scope = await bizcityMemoryScopeOf(axis, isolated, account, MEMORY_FORGET_TOOL);
  if (!scope) return null;
  const t0 = Date.now();
  const r = await callSiteTool(scope, MEMORY_FORGET_TOOL, { text: p.text, ...(p.contact ? { contact: p.contact } : {}) }, { readOnly: false }).catch(() => null);
  if (!r) return null;
  const oc = interpretMcpResult(r);
  if (axis) recordMcpCall(axis as TurnAxis, { tool: MEMORY_FORGET_TOOL, ms: Date.now() - t0, ok: oc.kind === "ok", degraded: false });
  if (oc.kind === "tool_error") return { error: oc.message };
  if (oc.kind !== "ok") return null;
  const forgotten = oc.data.forgotten === true;
  if (forgotten) bizcityForgetRecallCache(account.id, { senderId: p.contact?.platform_uid, principalHash: scope.principalHash });
  return { forgotten, text: typeof oc.data.text === "string" ? oc.data.text : "" };
}

export function createSaveMemoryTool({ account, message, axis, isolated }: ToolContext) {
  // [2026-10-08 02:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-MEM-H1 — Zalo: người = (số này, UID người nhắn); web: site tự lấy người gọi
  const contactOf = (subjectId: string): BizcityMemoryContact =>
    axis?.surface === "twinchat" || axis?.surface === "gpt" ? null : { platform: "zalo", channel_ref: account.id, platform_uid: subjectId };
  return tool({
    description: MO_TA,
    inputSchema: z.object({
      action: z
        .enum(["them", "sua", "xoa"])
        .default("them")
        .describe(
          "'them' = nhớ điều mới; 'sua' = sửa điều đang nhớ sai; 'xoa' = bỏ điều không còn đúng",
        ),
      content: z
        .string()
        .min(5)
        .max(500)
        .optional()
        .describe(
          "Nội dung cần nhớ, 1-2 câu ngắn gọn, vd 'Anh Hải thích cà phê đen, không đường'. Bắt buộc với 'them' và 'sua'.",
        ),
      doan_chu: z
        .string()
        .min(3)
        .optional()
        .describe(
          "Đoạn chữ ngắn khớp đúng điều đang nhớ cần sửa/xóa, lấy từ chính nội dung đó. Bắt buộc với 'sua' và 'xoa'.",
        ),
      // [2026-10-08 02:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-Q-MEM-1
      nguon: z
        .enum(["nguoi_dung_yeu_cau", "tu_nhan_ra"])
        .default("tu_nhan_ra")
        .describe(
          "'nguoi_dung_yeu_cau' = người dùng NÓI RÕ bảo nhớ ('nhớ giúp…', 'ghi nhớ là…', 'lần sau nhớ…') ⇒ lưu cả ở website; 'tu_nhan_ra' = bạn tự nhận ra điều đáng nhớ ⇒ chỉ nhớ trong trợ lý",
        ),
      about: z
        .enum(["sender", "thread"])
        .describe("'sender' = về người vừa nhắn; 'thread' = về nhóm/cuộc trò chuyện này"),
    }),
    execute: async ({ action, content, doan_chu, about, nguon }) => {
      const subjectId = about === "sender" ? message.senderId : message.threadId;
      if (!subjectId) return ketQuaLoi("Không xác định được đối tượng để lưu");

      // `?? "them"` chứ không dựa vào `.default()` của Zod: default chỉ chạy khi
      // input đi qua schema. Model bỏ trống `action` thì SDK có parse nên vẫn ra
      // "them", nhưng mọi đường gọi thẳng `execute` (test, và bất cứ chỗ nào
      // sau này dựng args bằng tay) sẽ nhận `undefined` rồi rơi vào nhánh
      // sửa/xóa - tức là bỏ trống action thành BÁO LỖI thay vì ghi nhớ.
      const hanhDong = action ?? "them";

      if (hanhDong === "them") {
        if (!content) return ketQuaLoi("Thiếu nội dung cần nhớ");
        if (coDauHieuMaOtp(content)) {
          return ketQuaLoi(
            "Nội dung này trông như mã OTP/xác thực - không được lưu vào trí nhớ lâu dài, kể cả khi người dùng yêu cầu. Nói cho người dùng biết lý do.",
          );
        }
        // PHASE-0.94 S94-MEM-8: ghi về client trước (R-M595-5); không được thì giữ ở cell, chờ đẩy
        // [2026-10-08 02:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-Q-MEM-1 — chỉ khi người dùng chủ động bảo nhớ; tự nhận ra ⇒ chỉ ở cell, không đẩy
        // [2026-11-14 10:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B7 — the person's own words count too: "hãy nhớ / ghi nhớ / note lại" in the message is an explicit ask even when the model said tu_nhan_ra
        const chuDong = nguon === "nguoi_dung_yeu_cau" || askedToRemember(message.text);
        // [2026-11-14 10:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B7 — owner / staff asked to keep it ⇒ also a .md note in 05 Ghi chú of their Kho tri thức (one door with notebook_remember); customers stay in the cell
        const vault: VaultRemember = chuDong ? await rememberInVault(axis as TurnAxis | undefined, { text: content }).catch(() => "unavailable" as const) : "not_owner";
        const inVault = vault === "queued" || vault === "duplicate" || vault === "already";
        // [2026-11-14 10:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B8 — the Vault note IS the memory (it reaches later turns through the <ghi_nho_cua_chu> block):
        // no second copy in the cell's facts nor in the site's memory.save, so one thing the owner said shows once, with its JE- code
        if (inVault) {
          const said = content.replace(/\s+/g, " ").trim();
          const quote = said.length > 80 ? `${said.slice(0, 79)}…` : said;
          return `Đã lưu ghi chú vào Kho tri thức (05 Ghi chú). Trả lời đúng một câu: "✅ Đã lưu ghi chú vào Kho tri thức (05 Ghi chú): “${quote}”. Anh nhắn 'mở bản đồ não' để xem lại." KHÔNG thêm mã sổ tự bịa.`;
        }
        const viaSite = chuDong ? await bizcitySaveMemoryViaSite(axis, isolated === true, { content, about, contact: contactOf(subjectId) }, account).catch(() => "failed" as const) : "cell_only";
        // [2026-10-08 02:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-8 — cell CHƯA có `memory.recall` để đọc lại từ site ⇒ vẫn giữ một bản ở cell
        // (pending_push = 0 khi site đã nhận) để lượt sau còn thấy; bỏ bản này khi recall có (0.91 M-5 bước 5-2).
        const kq = await saveMemoryFact({
          accountId: account.id,
          subjectId,
          content,
          learnedInThreadId: message.threadId,
          learnedInGroup: message.isGroup,
          pendingPush: chuDong && about === "sender" && viaSite !== "saved",
        });
        // [2026-11-14 10:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B7 — the receipt for a Vault note is the FIXED sentence above (one wording for one door)
        if (viaSite === "saved") return `Đã ghi nhớ (lưu ở website của cửa hàng): ${content}`;
        // KHÔNG phải lỗi: điều cần nhớ vẫn đang nằm trong trí nhớ, đúng như model
        // muốn. Nhưng phải nói rõ là không ghi thêm bản nào, kẻo model tưởng hỏng
        // rồi gọi lại. Cùng ngữ nghĩa với "Entry already exists" của Hermes.
        if (!kq.ghi) return `Điều này đã có sẵn trong trí nhớ, không ghi thêm bản trùng: ${content}`;
        return `Đã ghi nhớ: ${content}`;
      }

      if (!doan_chu) return ketQuaLoi("Thiếu đoạn chữ để tìm điều cần sửa hoặc xóa");

      // Hẹp đúng bằng tập model đang NHÌN THẤY: trong nhóm, điều nhớ về một
      // NGƯỜI chỉ đụng được nếu học ngay trong nhóm. Không siết thì vừa sửa/xóa
      // được fact học ở chat riêng, vừa rò chúng ra qua câu báo lỗi.
      const pham: PhamViSuaFact = {
        accountId: account.id,
        subjectId,
        chiFactHocTrongNhom: message.isGroup && about === "sender",
      };

      // [2026-10-08 02:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-MEM-H3 — điều nhớ về người nay sống ở client: bỏ ở cell xong thì bỏ cả ở website; cell không có mà website có ⇒ bỏ ở website
      const oSite = about === "sender" && !message.isGroup;
      if (hanhDong === "xoa") {
        const kq = await xoaFactTheoDoanChu(pham, doan_chu);
        if (kq.ok) {
          if (oSite) await bizcityForgetMemoryViaSite(axis, isolated === true, account, { text: kq.noiDungCu, contact: contactOf(subjectId) }).catch(() => null);
          return `Đã bỏ khỏi trí nhớ: ${kq.noiDungCu}`;
        }
        const site = oSite && kq.loai === "khong_khop" ? await bizcityForgetMemoryViaSite(axis, isolated === true, account, { text: doan_chu, contact: contactOf(subjectId) }).catch(() => null) : null;
        if (site && "error" in site) return ketQuaLoi(site.error);
        if (site?.forgotten) return `Đã bỏ khỏi trí nhớ (ở website của cửa hàng): ${site.text}`;
        return cauTraKhiHong(kq);
      }

      if (!content) return ketQuaLoi("Thiếu nội dung mới để thay vào");
      if (coDauHieuMaOtp(content)) {
        return ketQuaLoi(
          "Nội dung này trông như mã OTP/xác thực - không được lưu vào trí nhớ lâu dài, kể cả khi người dùng yêu cầu. Nói cho người dùng biết lý do.",
        );
      }
      const kq = await suaFactTheoDoanChu(pham, doan_chu, content);
      if (!kq.ok && oSite && kq.loai === "khong_khop") {
        // [2026-10-08 02:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-MEM-H3 — điều cũ chỉ còn ở website: bỏ ở đó rồi ghi điều mới (đính chính)
        const site = await bizcityForgetMemoryViaSite(axis, isolated === true, account, { text: doan_chu, contact: contactOf(subjectId) }).catch(() => null);
        if (site && "error" in site) return ketQuaLoi(site.error);
        if (site?.forgotten) {
          const via = await bizcitySaveMemoryViaSite(axis, isolated === true, { content, about, replaces: site.text, contact: contactOf(subjectId) }, account).catch(() => "failed" as const);
          if (via !== "saved") await saveMemoryFact({ accountId: account.id, subjectId, content, learnedInThreadId: message.threadId, learnedInGroup: message.isGroup, pendingPush: true });
          return `Đã sửa lại: "${site.text}" -> "${content}"`;
        }
      }
      if (!kq.ok) return cauTraKhiHong(kq);
      // [2026-10-08 02:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-Q-MEM-1 — đính chính luôn về website (thay điều cũ); site chưa nhận ⇒ chờ đẩy
      const viaSite = await bizcitySaveMemoryViaSite(axis, isolated === true, { content, about, replaces: kq.noiDungCu, contact: contactOf(subjectId) }, account).catch(() => "failed" as const);
      if (viaSite !== "saved" && about === "sender") await markMemoryFactPendingPush(account.id, subjectId, content).catch(() => false);
      // [2026-11-14 10:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B7 — an asked-for correction is kept in the Kho tri thức too (a new note; the earlier note stays as history)
      const fix = askedToRemember(message.text) ? await rememberInVault(axis as TurnAxis | undefined, { text: `${content} (đính chính, thay cho: ${kq.noiDungCu})` }).catch(() => "unavailable" as const) : "not_owner";
      if (fix === "queued" || fix === "duplicate") return `Đã sửa lại: "${kq.noiDungCu}" -> "${content}" (đã ghi đính chính vào Kho tri thức, 05 Ghi chú)`;
      return `Đã sửa lại: "${kq.noiDungCu}" -> "${content}"`;
    },
  });
}
