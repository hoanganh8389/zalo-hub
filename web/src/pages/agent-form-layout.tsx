import type { ReactNode } from "react";
import type { PlatformMediaView } from "../dashboard-api-client";
import { AgentApifySection } from "./agent-apify-section";
import type { AgentDetailForm } from "./agent-detail-form";
import { AgentModelSection } from "./agent-model-section";
import { AgentPlatformMediaNote } from "./agent-platform-media-note";
import { AgentMusicSection } from "./agent-music-section";
import { AgentSttSection } from "./agent-stt-section";
import { AgentToolsSection } from "./agent-tools-section";
import { AgentTtsSection } from "./agent-tts-section";
import { AgentVideoSection } from "./agent-video-section";

/**
 * Bố cục 3 nhóm của form agent, dùng chung cho màn TẠO và màn SỬA.
 *
 * Tách ra vì hai màn khác nhau ở chỗ khác - nút bấm, cách lưu, cách hỏi trước
 * khi rời trang - chứ không phải ở cách xếp các nhóm. Để mỗi bên tự dựng thì
 * chỉnh cột bên này quên bên kia là hai màn lệch nhau ngay.
 *
 * Nhóm "Danh tính" truyền vào dạng node vì hai màn khai khác nhau: màn tạo cho
 * sửa id, màn sửa thì không.
 */
export function AgentFormLayout({
  danhTinh,
  form,
  onChange,
  soTaiKhoan,
  agentId,
  tenantId = 0,
  platformMedia = null,
  platformMediaLoi = false,
}: {
  danhTinh: ReactNode;
  form: AgentDetailForm;
  onChange: (patch: Partial<AgentDetailForm>) => void;
  soTaiKhoan: number;
  /** id agent đã lưu (màn Sửa) - cho nút Test kết nối lấy key đã lưu. Màn Tạo bỏ trống. */
  agentId?: string;
  /** D85-10 Z8-1: > 0 = agent của tenant - nhạc/video/TTS đọc cấu hình NỀN TẢNG, các mục riêng thay bằng ghi chú. Màn Tạo luôn 0 (dashboard chỉ tạo agent của cell) */
  tenantId?: number;
  /** Trạng thái nền tảng cho ghi chú (chỉ cần khi tenantId > 0) */
  platformMedia?: PlatformMediaView | null;
  platformMediaLoi?: boolean;
}) {
  const laTenant = tenantId > 0;
  return (
    <div className="space-y-5">
      {/* Danh tính bên trái, Model bên phải - hai nhóm ngắn, xếp dọc nối nhau
          thì trang dài ra mà nửa màn hình bên phải bỏ trống.
          KHÔNG `items-start`: để mặc định `stretch` cho hai thẻ cao BẰNG NHAU,
          mép dưới thẳng hàng. Thẻ nào ít nội dung hơn thì thừa khoảng trắng,
          đổi lại hai khối không so le. Dưới xl về một cột, nửa màn quá hẹp. */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        {danhTinh}
        <AgentModelSection form={form} onChange={onChange} agentId={agentId} />
      </div>
      {/* Giọng nói (TTS) chiếm trọn bề ngang: base URL + model + giọng + key */}
      {laTenant ? (
        <AgentPlatformMediaNote kind="tts" view={platformMedia} loadError={platformMediaLoi} />
      ) : (
        <AgentTtsSection form={form} onChange={onChange} agentId={agentId} />
      )}
      {/* Giọng nói đến (STT) chiếm trọn bề ngang: base URL + model + key -
          đặt ngay cạnh TTS cho dễ tìm (2 mặt của cùng một khái niệm giọng nói) */}
      {laTenant ? (
        <AgentPlatformMediaNote kind="stt" view={platformMedia} loadError={platformMediaLoi} />
      ) : (
        <AgentSttSection form={form} onChange={onChange} agentId={agentId} />
      )}
      {/* Tạo nhạc chiếm trọn bề ngang: model + voice + format + key */}
      {laTenant ? (
        <AgentPlatformMediaNote kind="music" view={platformMedia} loadError={platformMediaLoi} />
      ) : (
        <AgentMusicSection form={form} onChange={onChange} agentId={agentId} />
      )}
      {/* Tạo video chiếm trọn bề ngang: model + key */}
      {laTenant ? (
        <AgentPlatformMediaNote kind="video" view={platformMedia} loadError={platformMediaLoi} />
      ) : (
        <AgentVideoSection form={form} onChange={onChange} agentId={agentId} />
      )}
      {/* Cào dữ liệu (Apify) chiếm trọn bề ngang: token + 4 actor, mỗi ô 1 dòng */}
      {laTenant ? (
        <AgentPlatformMediaNote kind="apify" view={platformMedia} loadError={platformMediaLoi} />
      ) : (
        <AgentApifySection form={form} onChange={onChange} />
      )}
      {/* Công cụ chiếm trọn bề ngang: mỗi dòng có mô tả riêng - nhét
          vào nửa màn là mô tả vỡ dòng liên tục */}
      <AgentToolsSection
        disabledTools={form.disabledTools}
        soTaiKhoan={soTaiKhoan}
        onChange={(disabledTools) => onChange({ disabledTools })}
      />
    </div>
  );
}
