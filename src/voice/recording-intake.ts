/**
 * Bizcity Central Brain - nhận TỆP ghi âm trong một lượt (PHASE-0.121 S121-M1).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-18 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M1 (Q121-31) — chạy sau phiên âm tin thoại, TRƯỚC readBatchDocuments (hàm đó bỏ qua đuôi ghi âm)
import type { ProviderScope } from "../brain-core/providers/registry.js";
import { persistDocumentBytes } from "../conversation/media-store.js";
import { downloadRecording, type DownloadedDocument } from "../shared/download-document.js";
import { extensionFromFileName } from "../zalo/zalo-message-parser.js";
import { clockOf, isRecordingExtension, recordingDuration, RECORDING_AUTO_MAX_SEC, RECORDING_CONFIRM_SEC, transcribeRecording, type RecordingDeps } from "./recording-transcribe.js";

export type RecordingMessage = { documentUrl?: string; documentFileName?: string; text: string; threadId?: string; msgId?: string; isSelf?: boolean };

/** Dòng chữ thay cho tệp ghi âm DÀI chưa chuyển chữ (pure) - model hỏi chủ rồi mới gọi transcribe_recording */
export function pendingRecordingLine(name: string, sec: number, exact: boolean): string {
  const len = `${exact ? "" : "khoảng "}${clockOf(sec)}`;
  const long = sec > RECORDING_CONFIRM_SEC;
  return (
    `[Tệp ghi âm ${name} - dài ${len}, CHƯA chuyển chữ. ` +
    (long
      ? "Dài hơn 60 phút: hỏi chủ có muốn chuyển chữ không (tính phí theo phút); đồng ý ⇒ gọi transcribe_recording với confirm_long=true.]"
      : "Hỏi chủ có muốn chuyển chữ không; đồng ý ⇒ gọi transcribe_recording.]")
  );
}

/**
 * Mỗi tin có tệp ghi âm (.m4a/.mp3/…): tải (≤ 150 MB), GIỮ BẢN GỐC trong kho chat (để transcribe_recording / read lại sau),
 * ngắn (≤ 5 phút) ⇒ chuyển chữ ngay, `msg.text` = "[Ghi âm <tên> - m:ss]" + bản chữ; dài ⇒ một dòng báo chưa chuyển chữ.
 * Chỉ chủ/nhân sự (`allowStt`); tin khách giữ một dòng mô tả, không tốn phí. Không throw.
 */
export async function transcribeBatchRecordings(
  scope: ProviderScope,
  messages: RecordingMessage[],
  identity: { accountId: string; threadId?: string; turnId?: number },
  o: { allowStt: boolean; download?: (url: string) => Promise<DownloadedDocument | null>; deps?: RecordingDeps } = { allowStt: true },
): Promise<number> {
  let n = 0;
  for (const msg of messages) {
    if (msg.isSelf || !msg.documentUrl) continue;
    const name = msg.documentFileName || "ghi-am";
    const ext = extensionFromFileName(name);
    if (!isRecordingExtension(ext)) continue;
    n++;
    try {
      const file = await (o.download ?? downloadRecording)(msg.documentUrl);
      if (!file) {
        msg.text = `[Tệp ghi âm ${name} - không tải được (lỗi mạng hoặc lớn hơn 150 MB)]`;
        continue;
      }
      if (identity.accountId && msg.threadId && msg.msgId) persistDocumentBytes(identity.accountId, msg.threadId, msg.msgId, name, file.data);
      const dur = recordingDuration(file.data, ext);
      if (!o.allowStt) {
        msg.text = `[Tệp ghi âm ${name} - dài ${dur.exact ? "" : "khoảng "}${clockOf(dur.sec)}]`;
        continue;
      }
      if (dur.sec > RECORDING_AUTO_MAX_SEC) {
        msg.text = pendingRecordingLine(name, dur.sec, dur.exact);
        continue;
      }
      const r = await transcribeRecording(scope, { data: file.data, fileName: name, ext }, { ...identity, callId: msg.msgId || `rec-${Date.now()}` }, o.deps);
      msg.text = r.ok ? `[Ghi âm ${name} - ${clockOf(r.sec)}]\n${r.text}` : `[Tệp ghi âm ${name} - chưa chuyển chữ được: ${r.message}]`;
    } catch {
      msg.text = `[Tệp ghi âm ${name} - lỗi xử lý, xem log terminal]`;
    }
  }
  return n;
}
