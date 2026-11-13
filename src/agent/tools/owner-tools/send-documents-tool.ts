/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-27 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B5 (doc 20 §4 send-documents@1, C-13 "không gửi nhiều") — new file.
//
// Chủ: "tìm tất cả ảnh có cái cây" ⇒ journal_find thấy 7 tệp ⇒ model liệt kê đủ 7 + gọi send_documents{doc_codes:[…7]}:
//   Lượt 1 (không confirm_token): KHÔNG gửi gì — trả MỘT thẻ hỏi (R-ONE-ASK, R-ASK-SUGGEST: 1 = "Gửi cả 7 tệp", chủ trả "ok" = 1), thẻ sống 15 phút.
//   Lượt 2 (chủ "ok"): model gọi lại kèm confirm_token ⇒ cell gửi lại ĐÚNG các mã của thẻ (model không đổi được giữa thẻ và "ok"), từng tệp qua đúng đường
//   send_document (document.file.link ⇒ tải an toàn ⇒ deliverFile); mỗi tệp một biên nhận {ref, version_ref, sha256, bytes, status, error?}; một tệp lỗi không dừng tệp sau.
// > 10 mã ⇒ từ chối, chỉ cách chia đợt. Chỉ chủ / nhân sự, chỉ vào chính chat này (`to` ≠ current ⇒ cổng outreach 0.120, không đi đây).
// Một mã ⇒ gửi luôn như send_document (Q121-9: gửi lại cho chính người hỏi không cần xác nhận). Thẻ chờ nằm trong RAM theo (số, cuộc trò chuyện): mất khi khởi động
// lại ⇒ lời gọi kèm token nói "thẻ hết hạn" và model hỏi lại MỘT lần — không bao giờ gửi nhầm.
import { createHash, randomBytes } from "node:crypto";
import { tool } from "ai";
import { z } from "zod";
import { turnSiteScopeOf } from "../../../brain-core/mcp/site-tools.js";
import { isAgentRole } from "../../turn-role.js";
import { DELIVERED_NOTE } from "../deliver-generated-file.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";
import { sendManyDocsTool } from "../core-toolset.js"; // [2026-11-13 07:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 4 — câu dặn nêu đúng tên tool đang có
import { fetchAndDeliverDocument, normalizeDocCode, SEND_DOCUMENT_GATE, SEND_DOCUMENT_NOT_READY, SEND_DOCUMENT_SITE_TOOL, type SendDocumentDeps, type SiteScope } from "./send-document-tool.js";

/** same gate as send_document: mode notebook, action group (executor document.file.send, R1, thread scope) */
export const SEND_DOCUMENTS_GATE = SEND_DOCUMENT_GATE;
export const SEND_DOCUMENTS_MAX = 10;
export const SEND_DOCUMENTS_TTL_MS = 15 * 60_000;
const PENDING_MAX = 500;
const GO = new Set(["ok", "oke", "okay", "1", "có", "co", "yes", "gửi", "gui", "đồng ý", "dong y"]);
const VERSION_RE = /^[A-Z]{2}-\d{1,12}@v\d{1,6}$/;

export type SendDocumentsReceipt = { ref: string; version_ref: string; sha256: string; bytes: number; status: "sent" | "failed"; error?: string };

type Pending = { codes: string[]; token: string; expiresAt: number };
const pending = new Map<string, Pending>();
/** tests only */
export function resetSendDocumentsPendingForTest(): void {
  pending.clear();
}

export type SendDocumentsDeps = SendDocumentDeps & {
  now?: () => number;
  token?: () => string;
  /** "TL-47" ⇒ "TL-47@v<n>" when the site link did not say it (default: evidence-record.versionRefOf, one journal.get) */
  versionOf?: (scope: SiteScope, code: string) => Promise<string>;
};

type Ctx = Pick<ToolContext, "axis" | "isolated" | "port" | "account" | "message" | "ghiNhanDaGui">;

/** THUẦN: the person's codes ⇒ normalized, de-duplicated (order kept) + the ones that are not codes */
export function sendDocumentsCodes(raw: readonly string[]): { codes: string[]; bad: string[] } {
  const codes: string[] = [];
  const bad: string[] = [];
  for (const r of raw) {
    const c = normalizeDocCode(r);
    if (!c) bad.push(r);
    else if (!codes.includes(c)) codes.push(c);
  }
  return { codes, bad };
}

/** THUẦN: the one confirmation card (R-ONE-ASK + R-ASK-SUGGEST: option 1 = send all, "ok" = 1) */
export function sendDocumentsCard(codes: readonly string[], token: string): string {
  const n = codes.length;
  return [
    `THẺ HỎI — CHƯA GỬI tệp nào. Đọc cho chủ đúng một câu hỏi này rồi dừng lượt (đã liệt kê tên tệp thì giữ nguyên danh sách):`,
    `"Em gửi ${n} tệp gốc vào đây nhé? 1 = Gửi cả ${n} tệp (anh trả "ok" là em gửi) · 2 = Chọn số tệp muốn gửi · 3 = Thôi"`,
    `Mã trên thẻ: ${codes.join(", ")}. Thẻ hết hạn sau 15 phút.`,
    `Ở tin SAU: chủ trả "ok" / "1" ⇒ gọi lại ${sendManyDocsTool()} với doc_codes = đúng các mã này và confirm_token="${token}" (nhớ mã thẻ không được thì confirm_token="ok"). ` +
      `Chủ chọn vài số trong danh sách ⇒ gọi lại với CHỈ các mã đã chọn, confirm_token như trên (không hỏi lại). "3" / "thôi" ⇒ không gọi. Không bao giờ tự xác nhận thay chủ.`,
  ].join("\n");
}

const keyOf = (ctx: Ctx): string => `${ctx.account.id}|${ctx.message.threadId}`;

export function createSendDocumentsTool(ctx: Ctx, deps: SendDocumentsDeps = {}) {
  const now = deps.now ?? Date.now;
  return tool({
    description:
      "Gửi FILE GỐC của NHIỀU tài liệu đã lưu (2–10 mã TL-…) vào chính cuộc trò chuyện này, sau MỘT câu hỏi xác nhận. Mã lấy từ journal_find (đã liệt kê đủ cho người dùng). " +
      "Lần gọi đầu (không confirm_token) chỉ trả thẻ hỏi, CHƯA gửi; người dùng trả \"ok\" / \"1\" ở tin sau thì gọi lại kèm confirm_token của thẻ. Quá 10 tệp: chia đợt 10. " +
      "Chỉ gửi cho người đang hỏi; gửi cho người khác thì dùng send_to_contact.",
    inputSchema: z.object({
      doc_codes: z.array(z.string().trim().min(1).max(24)).min(1).max(50).describe("Các mã tài liệu dạng TL-123 (tối đa 10 một đợt)"),
      confirm_token: z.string().trim().max(64).optional().describe("Mã trên thẻ hỏi (hoặc \"ok\") - chỉ gửi khi người dùng đã đồng ý ở tin sau"),
      to: z.string().trim().max(40).optional().describe("Bỏ trống hoặc \"current\" = chính cuộc trò chuyện này"),
    }),
    execute: async ({ doc_codes, confirm_token, to }) => {
      const axis = ctx.axis;
      if (!axis || !isAgentRole(axis.role)) return ketQuaLoi("Chỉ chủ tài khoản hoặc nhân sự mới lấy lại được tài liệu đã lưu.");
      if (to && !["current", "here", "đây", "day", "me"].includes(to.toLowerCase())) {
        return ketQuaLoi(`${sendManyDocsTool()} chỉ gửi vào CHÍNH cuộc trò chuyện này. Gửi cho người khác: gửi về đây trước rồi dùng send_to_contact kèm file (nháp + chủ duyệt).`);
      }
      const { codes, bad } = sendDocumentsCodes(doc_codes);
      if (bad.length) return ketQuaLoi(`Không phải mã tài liệu: ${bad.slice(0, 5).map((b) => `"${b.slice(0, 24)}"`).join(", ")}. Tìm tệp bằng journal_find (split "words"), mã TL-… ở đầu mỗi dòng kết quả; không đoán mã.`);
      if (codes.length > SEND_DOCUMENTS_MAX) {
        return ketQuaLoi(`too_many: tối đa ${SEND_DOCUMENTS_MAX} tệp một đợt (đang có ${codes.length}). Gọi ${sendManyDocsTool()} với doc_codes = ${SEND_DOCUMENTS_MAX} mã đầu (${codes.slice(0, SEND_DOCUMENTS_MAX).join(", ")}); gửi xong hỏi chủ có gửi tiếp đợt sau (còn ${codes.length - SEND_DOCUMENTS_MAX} tệp) không.`);
      }
      const scope = (deps.scopeOf ?? turnSiteScopeOf)(axis, ctx.isolated === true, SEND_DOCUMENT_SITE_TOOL);
      if (!scope || !(axis.siteTools ?? []).some((d) => d.name === SEND_DOCUMENT_SITE_TOOL)) return ketQuaLoi(SEND_DOCUMENT_NOT_READY);

      const key = keyOf(ctx);
      const t = now();
      if (pending.size > PENDING_MAX) for (const [k, v] of pending) if (v.expiresAt <= t) pending.delete(k);
      const live = pending.get(key);
      const p = live && live.expiresAt > t ? live : undefined;
      if (live && !p) pending.delete(key);

      let toSend: string[] | null = null;
      if (codes.length === 1) toSend = codes; // one file to the asker = send_document (no card)
      else if (confirm_token) {
        if (!p) return ketQuaLoi(`confirm_expired: thẻ hỏi đã hết hạn (15 phút) hoặc chưa có - CHƯA gửi gì. Gọi lại ${sendManyDocsTool()} (doc_codes) KHÔNG kèm confirm_token để hỏi chủ lại MỘT lần.`);
        const tok = confirm_token.trim();
        const tokOk = tok === p.token || GO.has(tok.toLowerCase());
        if (tokOk && codes.every((c) => p.codes.includes(c))) toSend = codes; // the card's codes, or the subset the owner picked from it
      }
      if (!toSend) {
        const token = (deps.token ?? (() => `SD-${randomBytes(4).toString("hex")}`))();
        pending.delete(key); // a new card replaces the old one (one ask per conversation)
        pending.set(key, { codes, token, expiresAt: t + SEND_DOCUMENTS_TTL_MS });
        return sendDocumentsCard(codes, token);
      }
      pending.delete(key); // one confirmation = one attempt

      const receipts: SendDocumentsReceipt[] = [];
      const notes: string[] = [];
      for (const [i, code] of toSend.entries()) {
        try {
          const got = await fetchAndDeliverDocument(ctx, axis, scope, code, deps, (name) => `📎 ${name} (${code}) · ${i + 1}/${toSend!.length}`);
          if (!got.ok) {
            receipts.push({ ref: code, version_ref: "", sha256: "", bytes: 0, status: "failed", error: got.error.slice(0, 300) });
            continue;
          }
          const sha = createHash("sha256").update(got.data).digest("hex");
          const fromSite = [got.site.version_ref, got.site.source_ref].find((v) => typeof v === "string" && VERSION_RE.test(v)) as string | undefined;
          const version = fromSite ?? (await (deps.versionOf ?? defaultVersionOf)(scope, code).catch(() => `${code}@v1`));
          receipts.push({ ref: code, version_ref: version, sha256: sha, bytes: got.data.length, status: "sent" });
          notes.push(got.note);
          // PHASE-0.133 S133-E3 (same as send_document): pin sha ⇒ version; a staff member receiving it = a delivery. Detached.
          void import("../../../brain-api/evidence-record.js").then(async (ev) => {
            ev.rememberSentDoc(sha, version);
            const rcpt = axis.contact?.person_ref ?? axis.contact?.platform_ref ?? "";
            if (axis.role === "staff" && rcpt) await ev.bizcityRecordDelivery(scope, { versionRef: version, recipientRef: rcpt, sha256: sha });
          }).catch(() => false);
        } catch (err) {
          receipts.push({ ref: code, version_ref: "", sha256: "", bytes: 0, status: "failed", error: (err instanceof Error ? err.message : String(err)).slice(0, 300) });
        }
      }
      const out = sendDocumentsResultText(receipts, notes);
      // [2026-10-27 10:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B14 integration — every file went out ⇒ the pilot quick ask of case B145-22 (several original files
      // sent; flag CASE_FEEDBACK_ASK off ⇒ null); never after a partial / failed send (doc 55 §6)
      if (typeof out === "string" && receipts.length > 0 && receipts.every((r) => r.status === "sent")) {
        // dynamic: schedule-task-guard ⇄ tool catalog ⇄ this file is an import cycle (SEND_DOCUMENTS_GATE TDZ) when loaded statically
        const [{ callerOf }, { maybeAskCaseFeedback }] = await Promise.all([import("../schedule-task-guard.js"), import("../../../ops/case-feedback-ask.js")]);
        const caller = callerOf(ctx);
        const line = await maybeAskCaseFeedback({ accountId: ctx.account.id, tenantId: ctx.account.tenantId ?? 0, threadId: ctx.message.threadId, senderId: caller.senderId, principal: caller.principal, role: caller.role }, receipts.length > 1 ? "B145-22" : "B145-18").catch(() => null);
        if (line) return `${out}\n(Cuối câu trả lời, thêm nguyên văn dòng hỏi nhanh này cho người dùng: ${line})`;
      }
      return out;
    },
  });
}

async function defaultVersionOf(scope: SiteScope, code: string): Promise<string> {
  const ev = await import("../../../brain-api/evidence-record.js");
  return ev.versionRefOf(scope, code);
}

/** THUẦN: what the model reads after the sends — the count, one line per file, the receipt JSON (send-documents@1) */
export function sendDocumentsResultText(receipts: readonly SendDocumentsReceipt[], notes: readonly string[]): string | ReturnType<typeof ketQuaLoi> {
  const sent = receipts.filter((r) => r.status === "sent").length;
  const n = receipts.length;
  const deferred = notes.some((x) => /NGAY SAU câu trả lời/.test(x));
  const lines = receipts.map((r) => (r.status === "sent" ? `- ${r.version_ref} · đã gửi · ${Math.round(r.bytes / 1024)} KB · sha256 ${r.sha256.slice(0, 12)}…` : `- ${r.ref} · LỖI: ${r.error ?? "không rõ"}`));
  const receipt = JSON.stringify({ contract: "send-documents@1", sent, failed: n - sent, items: receipts });
  if (sent === 0) return ketQuaLoi([`Chưa gửi được tệp nào (0/${n}). Nói thật với chủ từng lý do, nhờ thử lại sau; không nói là đã gửi.`, ...lines, `biên nhận: ${receipt}`].join("\n"));
  return [
    `${DELIVERED_NOTE} Đã gửi ${sent}/${n} tệp gốc vào chat này${deferred ? " (các file đi NGAY SAU câu trả lời của lượt này: viết câu trả lời trước, nói \"file em gửi ngay bên dưới\")" : ""}. Báo chủ đúng con số "${sent}/${n}"${sent < n ? ", kể rõ tệp nào lỗi và vì sao" : ""}.`,
    ...lines,
    `biên nhận: ${receipt}`,
  ].join("\n");
}
