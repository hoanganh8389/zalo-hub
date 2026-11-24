import { Link } from "react-router-dom";
import type { PlatformMediaView } from "../dashboard-api-client";
import { Badge } from "../shared/ui-bits";
import { AgentFormSection } from "./agent-form-field";
import { platformApifyLabel, platformMusicModelLabel, platformTtsLabel } from "./platform-tool-settings-modal";

/**
 * D85-10 Z8-1 (2026-10-02) - thay mục Tạo nhạc / Tạo video / Giọng nói (TTS) /
 * Giọng nói đến (STT) / Cào dữ liệu (Apify)
 * trên trang Agents khi agent thuộc TENANT (`tenantId > 0`).
 *
 * Agent tenant KHÔNG đọc các ô riêng của agent cho các mục này - registry.ts
 * (resolveMusic/resolveVideo/resolveTts/resolveStt/resolveApify, nhánh isTenant) chỉ đọc cấu hình NỀN
 * TẢNG. Để nguyên ô nhập + nút Test ở đây là bẫy thật: chủ cell đã dán key nhạc
 * vào đây, bật create_music, và bot vẫn báo "chưa có công cụ tạo file âm thanh"
 * (owner chat 2026-10-02). Nên hiện ghi chú + trạng thái nền tảng (KHÔNG bao
 * giờ hiện key) + nút dẫn tới đúng chỗ cấu hình ở trang Tools.
 */

export type PlatformMediaKind = "music" | "video" | "tts" | "stt" | "apify";

const META: Record<PlatformMediaKind, { title: string; toolKey: string; toolLabel: string }> = {
  music: { title: "Tạo nhạc", toolKey: "create_music", toolLabel: "Tạo nhạc AI" },
  video: { title: "Tạo video", toolKey: "create_video", toolLabel: "Tạo video AI" },
  tts: { title: "Giọng nói (TTS)", toolKey: "create_voice", toolLabel: "Tạo giọng nói (voice)" },
  // STT không phải tool - dòng riêng "Phiên âm tin nhắn thoại (STT)" trên trang Tools, deep link key "stt"
  stt: { title: "Giọng nói đến (STT)", toolKey: "stt", toolLabel: "Phiên âm tin nhắn thoại (STT)" },
  apify: { title: "Cào dữ liệu (Apify)", toolKey: "scrape_social_data", toolLabel: "Cào dữ liệu mạng xã hội" },
};

/** Trạng thái nền tảng hiển thị được - model/nhà cung cấp, không bao giờ key */
export function platformMediaStatus(
  kind: PlatformMediaKind,
  view: PlatformMediaView,
): { configured: boolean; detail: string } {
  if (kind === "music") {
    return { configured: view.music.configured, detail: platformMusicModelLabel(view.music) };
  }
  if (kind === "video") return { configured: view.video.configured, detail: view.video.model };
  if (kind === "stt") return { configured: view.stt.configured, detail: view.stt.model };
  if (kind === "apify") return { configured: view.apify.configured, detail: platformApifyLabel(view.apify) };
  return { configured: view.tts.configured, detail: platformTtsLabel(view.tts) };
}

export function AgentPlatformMediaNote({
  kind,
  view,
  loadError,
}: {
  kind: PlatformMediaKind;
  /** null = đang tải hoặc tải lỗi (xem `loadError`) */
  view: PlatformMediaView | null;
  loadError?: boolean;
}) {
  const m = META[kind];
  const st = view ? platformMediaStatus(kind, view) : null;
  const where = `Tools → ${m.toolLabel} → Settings`;

  return (
    <AgentFormSection title={m.title}>
      <div className="space-y-3">
        <div className="rounded-xl border border-neutral-200 bg-neutral-100 px-4 py-3 text-[13px] leading-[1.7] text-neutral-900">
          Agent của tenant dùng cấu hình nền tảng — cấu hình ở {where}. Tenant không mang khoá nhà cung cấp riêng, nên các ô
          cấu hình riêng của agent không có hiệu lực cho mục này.
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink-soft">
            <span>Trạng thái nền tảng:</span>
            {loadError ? (
              <Badge tone="amber">Không đọc được trạng thái</Badge>
            ) : !st ? (
              <span>Đang tải...</span>
            ) : st.configured ? (
              <>
                <Badge tone="green">Đã cấu hình</Badge>
                {st.detail && (
                  <code className="rounded bg-tile px-1.5 py-0.5 text-[12px] text-ink-soft">{st.detail}</code>
                )}
              </>
            ) : (
              <Badge tone="amber">
                {kind === "stt" ? "Chưa cấu hình — tin nhắn thoại sẽ không được phiên âm" : "Chưa cấu hình — agent sẽ không thấy tool này"}
              </Badge>
            )}
          </div>
          <Link
            to={`/tools?settings=${m.toolKey}`}
            className="rounded-lg border border-line bg-surface px-4 py-2 text-[14px] font-medium text-ink hover:bg-tile"
          >
            Mở cấu hình ở Tools
          </Link>
        </div>
      </div>
    </AgentFormSection>
  );
}
