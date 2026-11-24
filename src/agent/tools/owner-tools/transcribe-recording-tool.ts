// @axis twin-agent-axis@1 tool transcribe_recording
/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-18 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M1 (doc 80 §3, Q121-31) — chuyển chữ một TỆP ghi âm đã gửi trong chat này (bản gốc giữ ở kho chat)
//
// Tệp ghi âm ≤ 5 phút đã được chuyển chữ ngay lúc nhận (recording-intake.ts). Dài hơn ⇒ model hỏi chủ rồi gọi tool này; dài hơn 60 phút
// cần `confirm_long: true` (chủ đã đồng ý chịu phí theo phút). Bản chữ: (1) trả cho model, (2) lên sổ thành MỘT dòng ghi chú (tìm được
// theo nội dung ở L1; mang tag cuộc họp nếu đang họp), (3) vào tư liệu cuộc họp đang mở.
import { tool } from "ai";
import { z } from "zod";
import { listStoredDocuments, loadStoredDocument } from "../../../conversation/media-store.js";
import { addMeetingItems, collectingMeeting } from "../../../meeting/meeting-store.js";
import { extensionFromFileName } from "../../../zalo/zalo-message-parser.js";
import { clockOf, isRecordingExtension, recordingDuration, RECORDING_CONFIRM_SEC, transcribeRecording, type RecordingDeps } from "../../../voice/recording-transcribe.js";
import { captureOwnerRemember, meetingCard } from "../../owner-capture.js";
import { isAgentRole } from "../../turn-role.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";
import { pickDocument } from "./read-file-tool.js";

/** gọi nhà cung cấp STT (tốn phí) ⇒ nhóm hành động, mode notebook như sổ ghi chú */
export const TRANSCRIBE_RECORDING_GATE = { mode: "notebook", group: "action" } as const;
export const TRANSCRIBE_RETURN_MAX = 12_000;

export type TranscribeRecordingDeps = {
  list?: typeof listStoredDocuments;
  load?: typeof loadStoredDocument;
  recording?: RecordingDeps;
  remember?: typeof captureOwnerRemember;
  now?: () => Date;
};

type Ctx = Pick<ToolContext, "axis" | "agent" | "account" | "message" | "turnId">;

export function createTranscribeRecordingTool(ctx: Ctx, deps: TranscribeRecordingDeps = {}) {
  return tool({
    description:
      "Chuyển chữ MỘT tệp ghi âm (.m4a/.mp3/.wav/…) đã gửi trong chat này khi chủ/nhân sự đồng ý (tệp dài chưa được chuyển chữ lúc nhận). Dài hơn 60 phút: phải hỏi chủ trước, chủ đồng ý mới gửi confirm_long=true. Bản chữ được lưu vào sổ ghi chú.",
    inputSchema: z.object({
      file_name: z.string().max(200).optional().describe("Một phần tên tệp ghi âm; bỏ trống = tệp ghi âm mới nhất trong chat này"),
      confirm_long: z.boolean().optional().describe("true CHỈ khi chủ đã đồng ý chuyển chữ ghi âm dài hơn 60 phút (tính phí theo phút)"),
    }),
    execute: async ({ file_name, confirm_long }) => {
      const axis = ctx.axis;
      if (!axis || !isAgentRole(axis.role) || !axis.userHash) return ketQuaLoi("Chỉ chủ tài khoản hoặc nhân sự mới chuyển chữ ghi âm được.");
      const recs = (deps.list ?? listStoredDocuments)(ctx.account.id, ctx.message.threadId).filter((d) => isRecordingExtension(extensionFromFileName(d.fileName)));
      const pick = pickDocument(recs, { file_name });
      if (!pick.chosen) {
        return ketQuaLoi(
          pick.reason === "none_stored"
            ? "Chưa có tệp ghi âm nào được giữ trong chat này (tệp gửi quá lâu đã bị dọn, hoặc gửi ở chat khác) - nhờ gửi lại tệp."
            : `Không thấy tệp ghi âm khớp "${file_name ?? ""}". Các tệp có: ${recs.slice(0, 5).map((d) => d.fileName).join(", ")}.`,
        );
      }
      const doc = pick.chosen;
      const data = (deps.load ?? loadStoredDocument)(doc.relPath);
      if (!data) return ketQuaLoi("Bản gốc tệp ghi âm không còn (đã quá hạn giữ) - nhờ gửi lại tệp.");
      const ext = extensionFromFileName(doc.fileName);
      const dur = recordingDuration(data, ext);
      if (dur.sec > RECORDING_CONFIRM_SEC && confirm_long !== true) {
        return ketQuaLoi(`Ghi âm "${doc.fileName}" dài ${dur.exact ? "" : "khoảng "}${clockOf(dur.sec)} (hơn 60 phút). Hỏi chủ trước: chuyển chữ tính phí theo phút; chủ đồng ý thì gọi lại với confirm_long=true.`);
      }
      const r = await transcribeRecording(
        { tenantId: axis.tenantId, agent: ctx.agent },
        { data, fileName: doc.fileName, ext },
        { accountId: ctx.account.id, threadId: ctx.message.threadId, turnId: ctx.turnId, callId: `rec-${doc.msgId}` },
        deps.recording,
      );
      if (!r.ok) return ketQuaLoi(`Chưa chuyển chữ được "${doc.fileName}": ${r.message}`);
      const now = (deps.now ?? (() => new Date()))();
      const meeting = await collectingMeeting(ctx.account.id, ctx.message.threadId, now).catch(() => null);
      const title = `Bản chữ ghi âm ${doc.fileName}`.slice(0, 200);
      const saved = await (deps.remember ?? captureOwnerRemember)(
        { tenantId: axis.tenantId, accountId: axis.accountId, userHash: axis.userHash, traceId: axis.traceId, role: axis.role },
        { msgId: doc.msgId, index: 80, title, text: r.text, card: { ...(meeting ? meetingCard(meeting.tag) : { kind: "", title: "", tags: [], fields: {}, confidence: 0 }), kind: "common.note", title } },
        now,
      ).catch(() => "unavailable" as const);
      if (meeting) await addMeetingItems(meeting.id, [{ t: "audio", msgId: doc.msgId, name: doc.fileName, text: r.text.slice(0, 4000), at: now.toISOString() }], now).catch(() => 0);
      const cut = r.text.length > TRANSCRIBE_RETURN_MAX;
      return {
        file: doc.fileName,
        length: `${r.exact ? "" : "khoảng "}${clockOf(r.sec)}`,
        segments: r.segments,
        failed_segments: r.failedSegments,
        saved_to_notebook: saved === "queued" || saved === "duplicate",
        in_meeting: meeting ? meeting.topic || "không tên" : null,
        transcript: cut ? `${r.text.slice(0, TRANSCRIBE_RETURN_MAX)}\n…(còn tiếp - bản đầy đủ đã lưu vào sổ, tìm bằng notebook_search)` : r.text,
        next: "Tóm tắt ý chính cho chủ (không dán nguyên văn dài). Đoạn ghi \"chưa nghe được\" thì nói rõ.",
      };
    },
  });
}
