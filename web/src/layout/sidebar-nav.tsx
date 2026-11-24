import type { MouseEvent, ReactNode, SVGProps } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import {
  IconBolt,
  IconClock,
  IconCpu,
  IconDatabase,
  IconBot,
  IconBrain,
  IconChat,
  IconClose,
  IconGear,
  IconGrid,
  IconLogout,
  IconSignal,
  IconUsers,
  IconPlug,
  IconStethoscope,
  IconFileText,
} from "../shared/dashboard-icons";
import { coCanHoiTruocKhiRoi, xinPhepRoiTrang } from "../shared/unsaved-changes-guard";
import { BIZCITY_LOGO_SIZE, BIZCITY_LOGO_URL } from "../brand";

/**
 * Sidebar theo mẫu GoClaw. Từ lg trở lên: cột cố định trong layout.
 * Dưới lg: drawer trượt từ trái, mở bằng nút hamburger ở topbar mobile.
 */

type IconFn = (p: SVGProps<SVGSVGElement> & { size?: number }) => ReactNode;

// [2026-10-08 11:44 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C9 — `badge`: huy hiệu "MỚI" một phiên bản cho mục vừa thêm
const SECTIONS: { title: string; items: { to: string; label: string; icon: IconFn; badge?: string }[] }[] = [
  { title: "Core", items: [{ to: "/", label: "Overview", icon: IconGrid }] },
  {
    title: "Hội thoại",
    items: [
      { to: "/sessions", label: "Sessions", icon: IconChat },
      { to: "/contacts", label: "Contacts", icon: IconUsers },
      // [2026-10-17 01:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-C1 - danh bạ để trợ lý gửi thay + sổ trace
      { to: "/outreach", label: "Danh bạ & gửi thay", icon: IconUsers, badge: "MỚI" },
      { to: "/schedule", label: "Lịch hẹn", icon: IconClock },
    ],
  },
  {
    title: "Dữ liệu",
    items: [
      { to: "/memory", label: "Memory", icon: IconBrain },
      // [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G7 — trang Tư vấn (vết tư vấn, khoảng trống, đề xuất) cạnh Memory
      { to: "/consult", label: "Tư vấn", icon: IconStethoscope, badge: "MỚI" },
      // [2026-10-13 03:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C4 — sổ cái token của cell (giá vốn, doanh thu, mốc chính sách, toàn vẹn)
      { to: "/ledger", label: "Sổ cái token", icon: IconFileText, badge: "MỚI" },
      // [2026-10-25 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-C2 — thống kê và phân loại đọc tài liệu hằng ngày (doc 35)
      { to: "/doc-reads", label: "📄 Đọc tài liệu", icon: IconFileText, badge: "MỚI" },
    ],
  },
  {
    title: "Hệ thống",
    items: [
      { to: "/accounts", label: "Accounts", icon: IconSignal },
      { to: "/agents", label: "Agents", icon: IconBot },
      { to: "/tools", label: "Tools", icon: IconBolt },
      // [2026-10-08 11:44 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C9 — giữa Tools (công cụ của cell) và Trace agent (cell đã dùng gì trong một lượt): client đưa gì cho cell
      { to: "/client-mcp", label: "Client & MCP", icon: IconPlug, badge: "MỚI" },
      { to: "/trace", label: "Trace agent", icon: IconCpu },
      // [2026-10-21 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-U1 — cell như một Orchestrator: scoreboard trưởng thành + việc nền hôm nay + chi tiết từng mắt xích
      { to: "/ops", label: "Điều phối", icon: IconCpu, badge: "MỚI" },
      // [2026-10-24 09:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-W6 — panel "Ngữ cảnh & Trí nhớ" has its own entry right after Điều phối
      { to: "/context", label: "Ngữ cảnh & Trí nhớ", icon: IconBrain, badge: "MỚI" },
      { to: "/logs", label: "Logs", icon: IconDatabase },
      // Nhà cung cấp LLM KHÔNG còn là mục riêng: nó là một nhóm trong trang
      // Cấu hình (/tuning/providers). Một trang chỉ chứa 4 ô mà chiếm một
      // dòng sidebar ngang hàng với Accounts, Agents là không cân.
      { to: "/tuning", label: "Cấu hình", icon: IconGear },
    ],
  },
];

export function SidebarNav({
  online,
  onLogout,
  mobileOpen,
  onCloseMobile,
}: {
  /** Có ít nhất 1 account Zalo đang chạy - cho chấm trạng thái ở footer */
  online: boolean;
  onLogout: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}) {
  const navigate = useNavigate();

  /**
   * Chặn điều hướng khi trang đang mở còn thay đổi chưa lưu.
   *
   * `preventDefault()` phải gọi ĐỒNG BỘ, không chờ được promise - nên kiểm bằng
   * `coCanHoiTruocKhiRoi()` (đồng bộ) trước, rồi mới hỏi. Không có gì chưa lưu
   * thì đi thẳng theo hành vi mặc định của link, không đụng gì.
   *
   * Đây là cách thay cho `useBlocker`: hook đó đòi data router, mà app dựng
   * bằng `<BrowserRouter>` - xem `unsaved-changes-guard.ts`.
   */
  function chanNeuChuaLuu(e: MouseEvent<HTMLAnchorElement>, to: string): void {
    if (!coCanHoiTruocKhiRoi()) {
      onCloseMobile();
      return;
    }
    e.preventDefault();
    void xinPhepRoiTrang().then((ok) => {
      if (!ok) return;
      onCloseMobile();
      navigate(to);
    });
  }

  return (
    <>
      {/* Backdrop chỉ tồn tại ở mobile khi drawer mở */}
      {mobileOpen && (
        <button
          aria-label="Đóng menu"
          onClick={onCloseMobile}
          className="fixed inset-0 z-40 bg-ink/30 backdrop-blur-[2px] lg:hidden"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-line bg-surface transition-transform duration-200 lg:static lg:z-auto lg:w-60 lg:translate-x-0 ${
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex items-center gap-2.5 px-5 pb-4 pt-5">
          <NavLink
            to="/"
            onClick={(e) => chanNeuChuaLuu(e, "/")}
            className="flex items-center gap-2.5"
            title="Về trang chính"
          >
            {/* [2026-10-07 04:45 PM Johnny Chu - Chu Hoàng Anh] BIZCITY-BRAND-UI — logo BizCity (đã có chữ), nhãn sản phẩm nhỏ bên dưới */}
            <span className="flex flex-col gap-0.5">
              <img src={BIZCITY_LOGO_URL} alt="BizCity" width={BIZCITY_LOGO_SIZE.width} height={BIZCITY_LOGO_SIZE.height} className="h-8 w-auto" />
              <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-soft">Zalo Hub</span>
            </span>
          </NavLink>
          <button
            onClick={onCloseMobile}
            aria-label="Đóng menu"
            className="ml-auto rounded-lg p-1.5 text-ink-soft hover:bg-tile lg:hidden"
          >
            <IconClose size={17} />
          </button>
        </div>

        <nav className="mt-1 flex-1 overflow-y-auto px-3">
          {SECTIONS.map((section) => (
            <div key={section.title} className="mb-5">
              <div className="px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-soft/60">
                {section.title}
              </div>
              {section.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === "/"}
                  onClick={(e) => chanNeuChuaLuu(e, item.to)}
                  className={({ isActive }) =>
                    `mb-0.5 flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-[14px] transition-colors ${
                      isActive
                        ? "bg-brand-50 font-medium text-brand-700"
                        : "text-ink-soft hover:bg-tile hover:text-ink"
                    }`
                  }
                >
                  <item.icon size={17} />
                  {item.label}
                  {item.badge && (
                    <span className="ml-auto rounded bg-brand-500 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-white" data-client-mcp-nav-badge="1">
                      {item.badge}
                    </span>
                  )}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="flex items-center justify-between border-t border-line px-4 py-3">
          <span className="flex items-center gap-2 text-[12px] text-ink-soft">
            <span className={`h-2 w-2 rounded-full ${online ? "bg-emerald-500" : "bg-neutral-300"}`} />
            {online ? "Connected" : "Offline"} · v{__APP_VERSION__}
          </span>
          <div className="flex items-center gap-0.5">
            <button
              onClick={onLogout}
              title="Đăng xuất"
              className="rounded-lg p-1.5 text-ink-soft hover:bg-tile hover:text-ink"
            >
              <IconLogout size={16} />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
