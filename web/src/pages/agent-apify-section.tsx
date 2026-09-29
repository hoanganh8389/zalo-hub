import { SecretInput } from "../shared/secret-input";
import { AgentFormField, AgentFormRow, AgentFormSection } from "./agent-form-field";

export type AgentApifyForm = {
  /** Plaintext đang gõ; "" = giữ nguyên token đang lưu */
  apifyToken: string;
  hasApifyToken: boolean;
  apifyTokenMasked: string;
  apifyActorFacebook: string;
  apifyActorTiktok: string;
  apifyActorYoutube: string;
  apifyActorShopee: string;
};

/**
 * Nhóm "Cào dữ liệu (Apify)" của trang sửa agent - token + Actor ID RIÊNG cho
 * agent này (tool scrape_social_data). Mỗi "nhân sự" độc lập hoàn toàn, không
 * dùng chung.
 *
 * Bật/tắt tool nằm ở nhóm "Công cụ" bên dưới (scrape_social_data) - ở đây chỉ
 * là phần cấu hình. Tool chỉ thật sự dùng được khi agent này có token + ít
 * nhất 1 Actor ID.
 */
export function AgentApifySection({
  form,
  onChange,
}: {
  form: AgentApifyForm;
  onChange: (patch: Partial<AgentApifyForm>) => void;
}) {
  return (
    <AgentFormSection
      title="Cào dữ liệu (Apify)"
      hint="Token + Actor ID RIÊNG cho agent này, dùng cho công cụ scrape_social_data (Facebook/TikTok/YouTube/Shopee). Actor ID tự chọn trên Apify Store. Bật/tắt công cụ ở mục Công cụ bên dưới."
    >
      <AgentFormRow>
        <AgentFormField
          label="Apify API token"
          htmlFor="ag-apify-token"
          hint={
            form.hasApifyToken
              ? `Hiện tại: ${form.apifyTokenMasked}. Để trống nghĩa là giữ nguyên token này.`
              : "Lấy token tại console.apify.com > Settings > Integrations."
          }
        >
          <SecretInput
            id="ag-apify-token"
            value={form.apifyToken}
            onChange={(apifyToken) => onChange({ apifyToken })}
            placeholder={form.hasApifyToken ? "Bỏ trống để giữ token hiện tại" : "Dán Apify token của agent này"}
          />
        </AgentFormField>
      </AgentFormRow>

      <AgentFormRow>
        <AgentFormField label="Actor ID - Facebook" htmlFor="ag-apify-fb" hint="Để trống nếu agent này không cào Facebook">
          <input
            id="ag-apify-fb"
            className="gc-input w-full"
            value={form.apifyActorFacebook}
            onChange={(e) => onChange({ apifyActorFacebook: e.target.value })}
            placeholder="vd: apify/facebook-pages-scraper"
          />
        </AgentFormField>
      </AgentFormRow>

      <AgentFormRow>
        <AgentFormField label="Actor ID - TikTok" htmlFor="ag-apify-tt" hint="Để trống nếu agent này không cào TikTok">
          <input
            id="ag-apify-tt"
            className="gc-input w-full"
            value={form.apifyActorTiktok}
            onChange={(e) => onChange({ apifyActorTiktok: e.target.value })}
            placeholder="vd: clockworks/tiktok-scraper"
          />
        </AgentFormField>
      </AgentFormRow>

      <AgentFormRow>
        <AgentFormField label="Actor ID - YouTube" htmlFor="ag-apify-yt" hint="Để trống nếu agent này không cào YouTube">
          <input
            id="ag-apify-yt"
            className="gc-input w-full"
            value={form.apifyActorYoutube}
            onChange={(e) => onChange({ apifyActorYoutube: e.target.value })}
            placeholder="vd: streamers/youtube-scraper"
          />
        </AgentFormField>
      </AgentFormRow>

      <AgentFormRow>
        <AgentFormField label="Actor ID - Shopee" htmlFor="ag-apify-shopee" hint="Để trống nếu agent này không cào Shopee">
          <input
            id="ag-apify-shopee"
            className="gc-input w-full"
            value={form.apifyActorShopee}
            onChange={(e) => onChange({ apifyActorShopee: e.target.value })}
            placeholder="vd: tên-actor/shopee-scraper"
          />
        </AgentFormField>
      </AgentFormRow>
    </AgentFormSection>
  );
}
