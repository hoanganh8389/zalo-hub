/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 09:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C13 — nhóm Cấu hình "Khoá công cụ": MỘT bảng tổng quan chỉ đọc (trạng thái · 4 ký tự cuối · vùng cổng cell phụ thuộc).
// Nút "Sửa" mở ĐÚNG modal đang dùng ở trang Công cụ (cùng khoá lưu, không có form thứ hai). Bảng màu sáng (trắng · đen · đỏ).
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { FetchSettings, ImageGenSettings, PlatformMediaSection, PlatformMediaView, SearchSettings, ToolCatalogItem, ToolKeyRow, VisionSettings } from "../dashboard-api-client";
import { api } from "../dashboard-api-client";
import { Badge } from "../shared/ui-bits";
import { ImageSettingsModal } from "./image-settings-modal";
import { PlatformMediaSettingsModal } from "./platform-media-settings-modal";
import { ToolChainSettingsModal } from "./tool-chain-settings-modal";
import { VisionSettingsModal } from "./vision-settings-modal";

type Data = {
  rows: ToolKeyRow[];
  webSearch: ToolCatalogItem | null;
  search: SearchSettings;
  fetchSettings: FetchSettings;
  vision: VisionSettings;
  imageGen: ImageGenSettings;
  platformMedia: PlatformMediaView;
};
type Editing = null | { kind: "search" | "image" | "vision" } | { kind: "platform"; tab: PlatformMediaSection };

export function ToolKeysSection() {
  const navigate = useNavigate();
  const [data, setData] = useState<Data | null>(null);
  const [loi, setLoi] = useState("");
  const [editing, setEditing] = useState<Editing>(null);

  const nap = useCallback(async () => {
    try {
      const [keys, tools, vision, imageGen, platformMedia] = await Promise.all([api.toolKeys(), api.tools(), api.vision(), api.imageGen(), api.platformMedia()]);
      setData({
        rows: keys.rows,
        webSearch: tools.items.find((t) => t.key === "web_search") ?? null,
        search: tools.search,
        fetchSettings: tools.fetch,
        vision,
        imageGen,
        platformMedia,
      });
      setLoi("");
    } catch (e) {
      setLoi((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void nap();
  }, [nap]);

  if (loi) return <div className="rounded-xl border border-red-100 bg-red-50 px-4 py-2.5 text-[13px] text-red-700">{loi}</div>;
  if (!data) return <div className="text-[13px] text-ink-soft">Đang tải...</div>;

  // Lưu xong ở modal nào thì nạp lại bảng từ server: một nguồn, không giữ bản sao lệch
  const afterSave = () => void nap();

  function open(r: ToolKeyRow) {
    const e = r.editor;
    if (e.kind === "link") navigate(e.to);
    else setEditing(e);
  }

  return (
    <div className="grid gap-4" data-tool-keys="1">
      <p className="text-[13px] leading-[1.6] text-ink-soft">
        Mỗi khoá chỉ lưu MỘT nơi. Nút Sửa mở đúng form ở trang Công cụ; khoá không bao giờ hiện đầy đủ, chỉ 4 ký tự cuối.
      </p>
      <div className="gc-card overflow-x-auto">
        <table className="w-full text-left text-[13px]">
          <thead>
            <tr className="border-b border-line text-[12px] text-ink-soft">
              <th className="px-4 py-2 font-medium">Khoá</th>
              <th className="px-4 py-2 font-medium">Trạng thái</th>
              <th className="px-4 py-2 font-medium">Vùng cổng cell cần khoá này</th>
              <th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {data.rows.map((r) => (
              <tr key={r.id} data-key-row={r.id} className="align-top">
                <td className="px-4 py-2.5 font-medium text-ink">{r.label}</td>
                <td className="px-4 py-2.5">
                  <Badge tone={r.configured ? "green" : "amber"} dot={false}>
                    {r.configured ? "Đã cấu hình" : "Chưa"}
                  </Badge>
                  {r.masked.length > 0 && <div className="mt-1 text-[12px] text-ink-soft">hiện tại: {r.masked.join(", ")}</div>}
                  {r.note && <div className="mt-1 text-[12px] text-ink-soft">{r.note}</div>}
                </td>
                <td className="px-4 py-2.5">
                  {r.areas.length === 0 ? (
                    <span className="text-[12px] text-ink-soft">—</span>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {r.areas.map((a) => (
                        <span key={a.area} className={`rounded px-1.5 py-0.5 text-[12px] ${a.ready ? "bg-tile text-emerald-700" : "bg-red-50 text-red-600"}`}>
                          {a.label}: {a.ready ? "Có" : "Không"}
                        </span>
                      ))}
                    </div>
                  )}
                </td>
                <td className="px-4 py-2.5 text-right">
                  <button type="button" onClick={() => open(r)} className="rounded-lg px-2.5 py-1 text-[13px] text-ink-soft transition-colors hover:bg-tile hover:text-ink">
                    {r.editor.kind === "link" ? "Mở" : "Sửa"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing?.kind === "search" && data.webSearch && (
        <ToolChainSettingsModal
          tool={data.webSearch}
          search={data.search}
          fetchSettings={data.fetchSettings}
          onClose={() => setEditing(null)}
          onSaved={afterSave}
        />
      )}
      {editing?.kind === "image" && <ImageSettingsModal settings={data.imageGen} onClose={() => setEditing(null)} onSaved={afterSave} />}
      {editing?.kind === "vision" && <VisionSettingsModal vision={data.vision} onClose={() => setEditing(null)} onSaved={afterSave} />}
      {editing?.kind === "platform" && (
        <PlatformMediaSettingsModal view={data.platformMedia} initialTab={editing.tab} onClose={() => setEditing(null)} onSaved={afterSave} />
      )}
    </div>
  );
}
