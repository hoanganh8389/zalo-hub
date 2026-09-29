import { useState } from "react";
import { IconEye, IconEyeOff } from "./dashboard-icons";

/**
 * Textarea NHIỀU DÒNG cho secret (API key) - dùng khi 1 field cần nhận NHIỀU
 * giá trị, mỗi dòng một cái (vd nhiều key TTS để bot tự xoay vòng khi 1 key
 * hết hạn mức). Cùng nút con mắt hiện/ẩn như `SecretInput`, nhưng `<textarea>`
 * không có `type="password"` nên phải che bằng CSS `-webkit-text-security`.
 *
 * Chrome/Edge/Safari hỗ trợ thuộc tính này; Firefox thì không - rơi về LUÔN
 * HIỆN chữ trần ở trình duyệt đó. Chấp nhận được vì đây chỉ là lớp che khỏi
 * nhìn lén lúc đang gõ/dán, không phải mã hóa - key thật vẫn mã hóa AES-256-GCM
 * khi lưu xuống DB như `SecretInput`.
 */
export function SecretTextarea({
  value,
  onChange,
  placeholder,
  className = "",
  id,
  rows = 4,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Class thêm cho WRAPPER (margin...) - textarea bên trong đã full width */
  className?: string;
  id?: string;
  rows?: number;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className={`relative ${className}`}>
      <textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        rows={rows}
        autoComplete="off"
        spellCheck={false}
        style={visible ? undefined : ({ WebkitTextSecurity: "disc" } as React.CSSProperties)}
        className="gc-input w-full resize-y pr-10 font-mono text-[13px] leading-[1.6]"
      />
      {/* tabIndex -1: Tab đi thẳng từ ô nhập sang control kế, không kẹt ở nút mắt */}
      <button
        type="button"
        tabIndex={-1}
        onClick={() => setVisible((v) => !v)}
        title={visible ? "Ẩn" : "Hiện"}
        aria-label={visible ? "Ẩn nội dung" : "Hiện nội dung"}
        className="absolute right-2.5 top-2.5 cursor-pointer p-0.5 text-ink-soft/60 transition-colors hover:text-ink"
      >
        {visible ? <IconEyeOff size={16} /> : <IconEye size={16} />}
      </button>
    </div>
  );
}
