import { useEffect, useState } from "react";
import { api, type TenantPersonaState } from "../dashboard-api-client";
import { IconGear } from "../shared/dashboard-icons";

/** "Hỏi => Đáp" mỗi dòng - đủ cho vài câu FAQ chung, không cần bảng động */
function faqToText(faq: { q: string; a: string }[]): string {
  return faq.map((f) => `${f.q} => ${f.a}`).join("\n");
}

function textToFaq(text: string): { q: string; a: string }[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.split("=>"))
    .filter((p) => p.length >= 2 && p[0]!.trim() && p.slice(1).join("=>").trim())
    .map((p) => ({ q: p[0]!.trim(), a: p.slice(1).join("=>").trim() }));
}

const NGUON: Record<TenantPersonaState["effective_from"], string> = {
  platform: "Đang dùng bản do ops console đẩy xuống (platform config) - bản lưu ở đây chỉ dùng khi ops console bỏ bản đó.",
  cell_setting: "Đang dùng bản lưu ở đây.",
  builtin: "Chưa ai nhập - đang dùng bản dựng sẵn của cell.",
};

/**
 * PHASE-0.81 A5.3b (D-S81-4): persona mặc định cho MỌI số zalo-hub của tenant chưa cấu hình Bot Studio (hoặc Guru có
 * persona rỗng). Bundle của site tới thì Guru của site thay hẳn - hai persona không bao giờ trộn. Số vẫn phải có quyền
 * AI từ BizCity (snapshot) mới trả lời.
 */
export function TenantDefaultPersonaSection() {
  const [state, setState] = useState<TenantPersonaState | null>(null);
  const [instruction, setInstruction] = useState("");
  const [greeting, setGreeting] = useState("");
  const [faq, setFaq] = useState("");
  const [loi, setLoi] = useState("");
  const [xong, setXong] = useState("");
  const [dangGui, setDangGui] = useState(false);

  useEffect(() => {
    api.tenantPersona
      .get()
      .then((s) => {
        setState(s);
        setInstruction(s.value.instruction);
        setGreeting(s.value.greeting);
        setFaq(faqToText(s.value.faq));
      })
      .catch((e: Error) => setLoi(e.message));
  }, []);

  async function luu() {
    setLoi("");
    setXong("");
    if (!instruction.trim()) {
      setLoi("Lời dặn không được để trống.");
      return;
    }
    setDangGui(true);
    try {
      const s = await api.tenantPersona.save({ instruction, greeting, faq: textToFaq(faq) });
      setState(s);
      setXong("Đã lưu. Lượt kế tiếp của số chưa cấu hình sẽ dùng persona này.");
    } catch (e) {
      setLoi((e as Error).message);
    } finally {
      setDangGui(false);
    }
  }

  const o = "w-full rounded-lg border border-line bg-surface px-3 py-2 text-[13px] text-ink";
  return (
    <section>
      <div className="mb-4">
        <div className="flex items-center gap-2 text-[15px] font-semibold text-ink">
          <IconGear size={16} className="text-ink-soft" />
          Persona mặc định cho tenant chưa cấu hình
        </div>
        <p className="mt-1.5 max-w-3xl text-[13px] leading-[1.7] text-ink-soft">
          Dùng cho số zalo-hub của khách CHƯA cài Bot Studio (hoặc Guru để trống lời dặn). Khi site của khách đồng bộ cấu hình,
          Guru của khách thay hẳn persona này. {state ? NGUON[state.effective_from] : ""}
        </p>
      </div>
      {loi && <div className="mb-3 rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-[13px] text-red-700">{loi}</div>}
      {xong && <div className="mb-3 rounded-lg border border-emerald-100 bg-emerald-50 px-3 py-2 text-[13px] text-emerald-800">{xong}</div>}
      <div className="max-w-2xl space-y-3">
        <label className="block">
          <span className="mb-2 block text-[13px] font-medium text-ink">Lời dặn (giọng, cách xưng hô, việc được/không được làm)</span>
          <textarea className={o} rows={6} value={instruction} onChange={(e) => setInstruction(e.target.value)} />
        </label>
        <label className="block">
          <span className="mb-2 block text-[13px] font-medium text-ink">Câu chào</span>
          <input className={o} value={greeting} onChange={(e) => setGreeting(e.target.value)} />
        </label>
        <label className="block">
          <span className="mb-2 block text-[13px] font-medium text-ink">FAQ chung - mỗi dòng "Câu hỏi =&gt; Câu trả lời"</span>
          <textarea className={o} rows={4} value={faq} onChange={(e) => setFaq(e.target.value)} />
        </label>
        <button
          type="button"
          disabled={dangGui}
          onClick={() => void luu()}
          className="inline-flex items-center gap-2 rounded-xl bg-brand-500 px-4 py-2.5 text-[13px] font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
        >
          {dangGui ? "Đang lưu…" : "Lưu persona mặc định"}
        </button>
      </div>
    </section>
  );
}
