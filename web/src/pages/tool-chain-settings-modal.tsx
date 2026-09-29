import { useState } from "react";
import type { FetchSettings, SearchSettings, ToolCatalogItem } from "../dashboard-api-client";
import { api } from "../dashboard-api-client";
import { useConfirmDialog } from "../shared/confirm-dialog";
import { SecretInput } from "../shared/secret-input";
import { SecretTextarea } from "../shared/secret-textarea";
import { ChainStep, modalButton, ToolModalShell } from "./tool-settings-modal-shell";

/**
 * Danh sách key ĐANG LƯU của 1 provider (Tavily/Exa/Linkup) + nút "Xóa toàn
 * bộ" - y hệt khối đã dùng cho `ttsApiKeyMaskedList` ở `agent-tts-section.tsx`,
 * lặp lại ở đây vì đây là 2 trang khác nhau (agent riêng vs cấu hình tool
 * chung), không có chỗ dùng chung tự nhiên để tách component.
 */
function DanhSachKeyDaLuu({
  maskedList,
  dangXoa,
  onXoaHetKey,
}: {
  maskedList: string[];
  dangXoa: boolean;
  onXoaHetKey: () => void;
}) {
  if (maskedList.length === 0) return null;
  return (
    <div className="mb-2 rounded-lg border border-line bg-tile p-2.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[12px] font-medium text-ink-soft">
          Đã lưu {maskedList.length} key{maskedList.length > 1 ? " - bot tự xoay vòng khi 1 key hỏng" : ""}:
        </p>
        <button
          type="button"
          onClick={onXoaHetKey}
          disabled={dangXoa}
          className="shrink-0 text-[12px] font-medium text-red-600 hover:underline disabled:opacity-50 dark:text-red-400"
        >
          {dangXoa ? "Đang xóa..." : "Xóa toàn bộ"}
        </button>
      </div>
      <ol className="mt-1.5 space-y-0.5 font-mono text-[12px] text-ink-soft">
        {maskedList.map((k, i) => (
          <li key={i}>
            {i + 1}. {k}
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * Modal chuỗi nguồn của web_search / web_fetch.
 *
 * Bậc CUỐI của mỗi chuỗi khoá cứng (không có toggle) - đó là thứ bảo đảm tool
 * không bao giờ rơi vào trạng thái "chưa cấu hình": web_search luôn còn
 * DuckDuckGo, web_fetch luôn còn tầng tự tải.
 */
export function ToolChainSettingsModal({
  tool,
  search,
  fetchSettings,
  onClose,
  onSaved,
}: {
  tool: ToolCatalogItem;
  search: SearchSettings;
  fetchSettings: FetchSettings;
  onClose: () => void;
  onSaved: (next: { search?: SearchSettings; fetch?: FetchSettings }) => void;
}) {
  const isSearch = tool.key === "web_search";

  const [braveOn, setBraveOn] = useState(search.provider === "brave");
  const [apiKey, setApiKey] = useState("");
  const [tavilyKey, setTavilyKey] = useState("");
  const [exaKey, setExaKey] = useState("");
  const [linkupKey, setLinkupKey] = useState("");
  const [jinaOn, setJinaOn] = useState(fetchSettings.fallbackEnabled);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const { confirm, confirmDialog } = useConfirmDialog();

  const keyAvailable = search.hasBraveApiKey || apiKey.trim().length > 0;
  const blocked = isSearch && braveOn && !keyAvailable;

  async function save() {
    if (blocked || saving) return;
    setSaving(true);
    setError("");
    try {
      if (isSearch) {
        const res = await api.updateSearchSettings({
          provider: braveOn ? "brave" : "duckduckgo",
          ...(apiKey.trim() ? { braveApiKey: apiKey.trim() } : {}),
          ...(tavilyKey.trim() ? { tavilyApiKey: tavilyKey.trim() } : {}),
          ...(exaKey.trim() ? { exaApiKey: exaKey.trim() } : {}),
          ...(linkupKey.trim() ? { linkupApiKey: linkupKey.trim() } : {}),
        });
        onSaved({ search: res.search });
      } else {
        const res = await api.updateFetchSettings({ fallbackEnabled: jinaOn });
        onSaved({ fetch: res.fetch });
      }
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  /** Xóa hẳn key Brave khỏi DB - trường hợp DUY NHẤT còn 1 key nên "xóa" = gửi chuỗi rỗng */
  async function clearBraveKey() {
    const ok = await confirm({
      title: "Xóa API key Brave?",
      message: "Web search sẽ chỉ còn DuckDuckGo (miễn phí) cho tới khi bạn nhập key mới.",
    });
    if (!ok) return;
    setSaving(true);
    setError("");
    try {
      const res = await api.updateSearchSettings({ braveApiKey: "" });
      setApiKey("");
      setBraveOn(false); // xóa key thì provider tự hạ về duckduckgo ở tầng store
      onSaved({ search: res.search });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  /**
   * Xóa SẠCH toàn bộ danh sách key (Tavily/Exa/Linkup nhận NHIỀU key, mỗi
   * dòng 1 key - xem `runtime-tool-settings.ts`'s `tinhDsKeyMoi`) - hành động
   * RIÊNG, gọi API ngay lập tức thay vì qua nút Lưu chung, vì đây là thao tác
   * không hoàn tác được. Dùng chung cho cả 3 provider, chỉ khác field nào gửi
   * lên và ô state nào cần dọn.
   */
  async function xoaHetKey(
    field: "tavilyApiKeyClearAll" | "exaApiKeyClearAll" | "linkupApiKeyClearAll",
    label: string,
    soKey: number,
  ) {
    const ok = await confirm({
      title: `Xóa toàn bộ key ${label}?`,
      message: `Sẽ xóa sạch cả ${soKey} key đang lưu, không thể hoàn tác - phải dán lại từ đầu nếu cần dùng lại.`,
    });
    if (!ok) return;
    setSaving(true);
    setError("");
    try {
      const res = await api.updateSearchSettings({ [field]: true });
      if (field === "tavilyApiKeyClearAll") setTavilyKey("");
      else if (field === "exaApiKeyClearAll") setExaKey("");
      else setLinkupKey("");
      onSaved({ search: res.search });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
    <ToolModalShell
      title={`${tool.label} - chuỗi nguồn`}
      subtitle="Thử lần lượt từ trên xuống, dừng ở bậc đầu tiên cho kết quả dùng được."
      onClose={onClose}
      footer={
        <>
          {/* Tavily/Exa/Linkup có nút "Xóa toàn bộ" RIÊNG ngay cạnh danh sách key
              của từng provider (xem DanhSachKeyDaLuu bên dưới) - không lặp lại ở
              đây nữa, chỉ Brave (1 key duy nhất) còn giữ nút gọn ở footer. */}
          {isSearch && search.hasBraveApiKey && (
            <div className="mr-auto flex gap-2">
              {search.hasBraveApiKey && (
                <button
                  type="button"
                  onClick={clearBraveKey}
                  disabled={saving}
                  className={modalButton.danger}
                >
                  Xóa key Brave
                </button>
              )}
            </div>
          )}
          <button type="button" onClick={onClose} className={modalButton.cancel}>
            Hủy
          </button>
          <button
            type="button"
            onClick={save}
            disabled={blocked || saving}
            className={modalButton.primary}
          >
            {saving ? "Đang lưu..." : "Lưu"}
          </button>
        </>
      }
    >
      {isSearch ? (
        <>
          <ChainStep
            index={1}
            title="Tavily"
            description="Ưu tiên CAO NHẤT khi có key - dùng ngay, không cần bật, hết quota/lỗi thì tự rơi xuống bậc dưới (nhiều key thì xoay key trước, hết cả list mới rơi xuống Exa)."
            enabled
            locked
          >
            <label className="block text-[13px] font-medium text-ink" htmlFor="tavily-key">
              API key
            </label>
            <DanhSachKeyDaLuu
              maskedList={search.tavilyApiKeyMaskedList}
              dangXoa={saving}
              onXoaHetKey={() => xoaHetKey("tavilyApiKeyClearAll", "Tavily", search.tavilyApiKeyMaskedList.length)}
            />
            <SecretTextarea
              id="tavily-key"
              value={tavilyKey}
              onChange={setTavilyKey}
              placeholder={
                search.hasTavilyApiKey
                  ? "Dán thêm key mới ở đây rồi bấm Lưu - key đã lưu ở trên KHÔNG bị mất, key mới được CỘNG THÊM vào danh sách"
                  : "Dán 1 key mỗi dòng - key kế tiếp tự dùng khi key trước hết hạn mức"
              }
              className="mt-1.5"
            />
            <p className="mt-1.5 text-[12px] leading-[1.6] text-ink-soft">
              Lấy key tại{" "}
              <a
                href="https://tavily.com"
                target="_blank"
                rel="noreferrer"
                className="text-zalo-600 hover:underline"
              >
                tavily.com
              </a>
              . Nhập được NHIỀU key, mỗi dòng một key - hết hạn mức/bị từ chối ở key nào thì bot tự chuyển sang key kế tiếp.
            </p>
          </ChainStep>

          <ChainStep
            index={2}
            title="Exa"
            description="Ưu tiên thứ 2, sau Tavily - cùng cơ chế: có key là dùng luôn."
            enabled
            locked
          >
            <label className="block text-[13px] font-medium text-ink" htmlFor="exa-key">
              API key
            </label>
            <DanhSachKeyDaLuu
              maskedList={search.exaApiKeyMaskedList}
              dangXoa={saving}
              onXoaHetKey={() => xoaHetKey("exaApiKeyClearAll", "Exa", search.exaApiKeyMaskedList.length)}
            />
            <SecretTextarea
              id="exa-key"
              value={exaKey}
              onChange={setExaKey}
              placeholder={
                search.hasExaApiKey
                  ? "Dán thêm key mới ở đây rồi bấm Lưu - key đã lưu ở trên KHÔNG bị mất, key mới được CỘNG THÊM vào danh sách"
                  : "Dán 1 key mỗi dòng - key kế tiếp tự dùng khi key trước hết hạn mức"
              }
              className="mt-1.5"
            />
            <p className="mt-1.5 text-[12px] leading-[1.6] text-ink-soft">
              Lấy key tại{" "}
              <a
                href="https://exa.ai"
                target="_blank"
                rel="noreferrer"
                className="text-zalo-600 hover:underline"
              >
                exa.ai
              </a>
              . Nhập được NHIỀU key, mỗi dòng một key - hết hạn mức/bị từ chối ở key nào thì bot tự chuyển sang key kế tiếp.
            </p>
          </ChainStep>

          <ChainStep
            index={3}
            title="Linkup"
            description="Ưu tiên thứ 3, sau Exa - cùng cơ chế: có key là dùng luôn."
            enabled
            locked
          >
            <label className="block text-[13px] font-medium text-ink" htmlFor="linkup-key">
              API key
            </label>
            <DanhSachKeyDaLuu
              maskedList={search.linkupApiKeyMaskedList}
              dangXoa={saving}
              onXoaHetKey={() => xoaHetKey("linkupApiKeyClearAll", "Linkup", search.linkupApiKeyMaskedList.length)}
            />
            <SecretTextarea
              id="linkup-key"
              value={linkupKey}
              onChange={setLinkupKey}
              placeholder={
                search.hasLinkupApiKey
                  ? "Dán thêm key mới ở đây rồi bấm Lưu - key đã lưu ở trên KHÔNG bị mất, key mới được CỘNG THÊM vào danh sách"
                  : "Dán 1 key mỗi dòng - key kế tiếp tự dùng khi key trước hết hạn mức"
              }
              className="mt-1.5"
            />
            <p className="mt-1.5 text-[12px] leading-[1.6] text-ink-soft">
              Lấy key tại{" "}
              <a
                href="https://linkup.so"
                target="_blank"
                rel="noreferrer"
                className="text-zalo-600 hover:underline"
              >
                linkup.so
              </a>
              . Nhập được NHIỀU key, mỗi dòng một key - hết hạn mức/bị từ chối ở key nào thì bot tự chuyển sang key kế tiếp.
            </p>
          </ChainStep>

          <ChainStep
            index={4}
            title="Brave Search"
            description="Kết quả tốt hơn DuckDuckGo, cần API key. Hết quota hoặc lỗi thì tự rơi xuống bậc dưới."
            enabled={braveOn}
            onToggle={() => setBraveOn((v) => !v)}
          >
            <label className="block text-[13px] font-medium text-ink" htmlFor="brave-key">
              API key
              <span className="ml-2 font-normal text-ink-soft">
                (hiện tại: {search.braveApiKeyMasked})
              </span>
            </label>
            <SecretInput
              id="brave-key"
              value={apiKey}
              onChange={setApiKey}
              placeholder={search.hasBraveApiKey ? "Để trống nếu giữ key cũ" : "Dán key vào đây"}
              className="mt-1.5"
            />
            <p className="mt-1.5 text-[12px] leading-[1.6] text-ink-soft">
              Lấy key miễn phí tại{" "}
              <a
                href="https://brave.com/search/api/"
                target="_blank"
                rel="noreferrer"
                className="text-zalo-600 hover:underline"
              >
                brave.com/search/api
              </a>
              .
            </p>
          </ChainStep>

          <ChainStep
            index={5}
            title="DuckDuckGo"
            description="Miễn phí, không cần key. Là bậc cuối nên web search không bao giờ thiếu nguồn."
            enabled
            locked
          />

          {blocked && (
            <div className="rounded-xl border border-amber-100 dark:border-amber-900/50 bg-amber-50 dark:bg-amber-950/40 px-4 py-2.5 text-[13px] text-amber-800 dark:text-amber-200">
              Nhập API key Brave trước rồi mới bật được bậc này.
            </div>
          )}
        </>
      ) : (
        <>
          <ChainStep
            index={1}
            title="Tự tải trực tiếp"
            description="Nhanh, riêng tư, đã chặn IP nội bộ chống SSRF. Không đọc được trang render bằng JavaScript."
            enabled
            locked
          />
          <ChainStep
            index={2}
            title="Jina Reader (r.jina.ai)"
            description="Dùng khi bậc 1 hỏng hoặc ra quá ít chữ: render được trang JavaScript, qua được một phần chặn bot. Chậm hơn nhiều và URL đi qua dịch vụ bên thứ ba."
            enabled={jinaOn}
            onToggle={() => setJinaOn((v) => !v)}
          />
        </>
      )}

      {error && (
        <div className="rounded-xl border border-red-100 dark:border-red-900/50 bg-red-50 dark:bg-red-950/40 px-4 py-2.5 text-[13px] text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
    </ToolModalShell>
    {confirmDialog}
    </>
  );
}
