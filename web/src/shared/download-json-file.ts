/**
 * Tải 1 object thành file JSON. Ưu tiên `showSaveFilePicker` (Chrome/Edge) để
 * hỏi THẬT nơi lưu; không hỗ trợ (Firefox/Safari) hoặc lỗi thì rơi về cách cũ
 * `Blob` + `<a download>` (luôn chạy được, chỉ là không hỏi nơi lưu).
 */
export async function taiXuongJson(filename: string, data: unknown): Promise<void> {
  const text = JSON.stringify(data, null, 2);

  type SaveFilePicker = (options: {
    suggestedName: string;
    types: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<{ createWritable: () => Promise<{ write: (data: string) => Promise<void>; close: () => Promise<void> }> }>;
  const showSaveFilePicker = (window as unknown as { showSaveFilePicker?: SaveFilePicker }).showSaveFilePicker;

  if (showSaveFilePicker) {
    try {
      const handle = await showSaveFilePicker({
        suggestedName: filename,
        types: [{ description: "JSON", accept: { "application/json": [".json"] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(text);
      await writable.close();
      return;
    } catch (err) {
      // Người dùng bấm Hủy trên hộp thoại chọn nơi lưu - không phải lỗi
      if (err instanceof DOMException && err.name === "AbortError") return;
      // Lỗi khác (vd gọi trong context không cho phép) - rơi về cách cũ bên dưới
    }
  }

  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
