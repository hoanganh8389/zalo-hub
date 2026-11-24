// @axis twin-agent-axis@1 surface twinchat
// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-13 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.106 S106-B4 (D106-6) — `cell-output@1`: one file the cell made in a turn.

/**
 * Rides in `files[]` of `twin-agent-turn-complete@1.2` so the site can list "Tệp đã tạo" per session and pull the bytes later
 * (by `media_id`, through the Hub). No URL, no bytes, no UID, no phone here - the name is what the tool chose.
 */
// [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §13 (R-FILE-VERSION FV-7) — 1.1.0 (chỉ thêm): `version` = file này là bản thứ mấy của tài liệu nào,
// kèm ghi chú đã sửa gì ⇒ site ghi vào dòng sổ (summary + card + tag `fv:<family>`), web nhóm theo họ và xem từng bản. Site cũ bỏ qua trường lạ.
export const CELL_OUTPUT_CONTRACT = "cell-output@1.1.0";

export type CellOutputVersion = { family: string; v: number; parent_v: number | null; at: string; note: string; /** [2026-10-19 11:43 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W4 (FV-12) — họ thuộc nhóm ⇒ site gắn tag grp-<gid> */ group?: { gid: string; ref: string } };

export type CellOutputKind = "spreadsheet" | "document" | "presentation" | "pdf" | "image" | "audio" | "video" | "text";

export type CellOutput = {
  contract: typeof CELL_OUTPUT_CONTRACT;
  output_id: string;
  kind: CellOutputKind;
  name: string;
  mime: string;
  bytes: number;
  media_id: string;
  expires_at: string;
  trace_id: string;
  session_id: string;
  via: "cell_chat" | "zalo";
  version?: CellOutputVersion;
};

const EXT_KIND: Record<string, CellOutputKind> = {
  xlsx: "spreadsheet", xls: "spreadsheet", csv: "spreadsheet",
  docx: "document", doc: "document",
  pptx: "presentation", ppt: "presentation",
  pdf: "pdf",
  md: "text", txt: "text", html: "text", htm: "text", json: "text",
};

/** Kind from mime first (media), then the file extension (documents) - pure */
export function cellOutputKind(mime: string, name: string): CellOutputKind {
  const m = (mime ?? "").toLowerCase();
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("audio/")) return "audio";
  if (m.startsWith("video/")) return "video";
  if (m === "application/pdf") return "pdf";
  if (m.includes("spreadsheet") || m.includes("ms-excel") || m === "text/csv") return "spreadsheet";
  if (m.includes("presentation") || m.includes("powerpoint")) return "presentation";
  if (m.includes("wordprocessing") || m === "application/msword") return "document";
  const ext = (name ?? "").toLowerCase().split(".").pop() ?? "";
  return EXT_KIND[ext] ?? "text";
}

/** One saved file ⇒ its `cell-output@1` record (pure). `output_id` is derived from the media id, so a replayed turn-complete names the same output. */
export function toCellOutput(
  saved: { mediaId: string; name: string; mime: string; bytes: number; expiresAt: number },
  turn: { traceId: string; sessionId: string; via: "cell_chat" | "zalo" },
): CellOutput {
  return {
    contract: CELL_OUTPUT_CONTRACT,
    output_id: `co_${saved.mediaId.replace(/^cm_/, "")}`,
    kind: cellOutputKind(saved.mime, saved.name),
    name: saved.name.slice(0, 200),
    mime: saved.mime,
    bytes: saved.bytes,
    media_id: saved.mediaId,
    expires_at: new Date(saved.expiresAt).toISOString(),
    trace_id: turn.traceId,
    session_id: turn.sessionId,
    via: turn.via,
  };
}
