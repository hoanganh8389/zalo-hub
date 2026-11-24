import { useCallback, useEffect, useState } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import type { AccountInfo } from "./dashboard-api-client";
import { api } from "./dashboard-api-client";
import { coCanHoiTruocKhiRoi, xinPhepRoiTrang } from "./shared/unsaved-changes-guard";
import { SidebarNav } from "./layout/sidebar-nav";
import { AccountsPage } from "./pages/accounts-page";
import { AgentCreatePage } from "./pages/agent-create-page";
import { AgentDetailPage } from "./pages/agent-detail-page";
import { DUONG_DAN_TAO } from "./pages/agent-draft";
import { AgentsPage } from "./pages/agents-page";
import { ContactsPage } from "./pages/contacts-page";
import { OutreachPage } from "./pages/outreach-page"; // [2026-10-17 01:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-C1
import { LoginPage } from "./pages/login-page";
import { MemoryPage } from "./pages/memory-page";
import { OverviewPage } from "./pages/overview-page";
import { SchedulePage } from "./pages/schedule-page";
import { SessionsPage } from "./pages/sessions-page";
import { LogsPage } from "./pages/logs-page";
import { TracePage } from "./pages/trace-page";
import { TuningPage } from "./pages/tuning-page";
import { ToolsPage } from "./pages/tools-page";
// [2026-10-08 11:44 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C9 — trang Client & MCP (danh sách + chi tiết)
import { ClientMcpDetailPage } from "./pages/client-mcp-detail-page";
import { ClientMcpListPage } from "./pages/client-mcp-list-page";
// [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G7 — trang Tư vấn
import { ConsultPage } from "./pages/consult-page";
// [2026-10-13 03:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C4 — trang Sổ cái token (Toàn cảnh · Sổ cái · Chính sách · Toàn vẹn)
import { LedgerPage } from "./pages/ledger-page";
import { DocReadsPage } from "./pages/doc-reads-page"; // [2026-10-25 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-C2 — "📄 Đọc tài liệu"
import { OpsPage } from "./pages/ops-page"; // [2026-10-21 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-U1
import { ContextPage } from "./pages/context-page"; // [2026-10-24 09:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-W6 — 
import { OpsJobPage } from "./pages/ops-job-page";
import { IconMenu } from "./shared/dashboard-icons";
import { BIZCITY_LOGO_SIZE, BIZCITY_LOGO_URL } from "./brand";

/**
 * Khung chính sau đăng nhập. Không có "account đang chọn" toàn cục - các trang
 * dữ liệu mặc định xem trộn mọi account, lọc bằng dropdown ngay trong trang
 * (theo pattern GoClaw); sidebar chỉ còn điều hướng.
 */
function DashboardShell() {
  const navigate = useNavigate();
  const [accounts, setAccounts] = useState<AccountInfo[]>([]);
  const [checked, setChecked] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    api
      .overview()
      .then((data) => {
        setAccounts(data.accounts);
        setChecked(true);
      })
      .catch(() => navigate("/login"));
  }, [navigate]);

  const logout = useCallback(async () => {
    // Đăng xuất cũng là RỜI TRANG - trước đó nó lách qua chốt "chưa lưu", nên
    // bấm nhầm giữa lúc đang soạn persona là mất trắng, không hỏi câu nào
    if (!(await xinPhepRoiTrangNeuCan())) return;
    await api.logout().catch(() => undefined);
    navigate("/login");
  }, [navigate]);

  if (!checked) return null;

  return (
    <div className="flex min-h-[100dvh] bg-canvas">
      <SidebarNav
        online={accounts.some((a) => a.online)}
        onLogout={logout}
        mobileOpen={menuOpen}
        onCloseMobile={() => setMenuOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col lg:h-screen lg:overflow-hidden">
        {/* Topbar chỉ ở mobile - desktop đã có sidebar cố định */}
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-line bg-surface/90 px-4 py-3 backdrop-blur lg:hidden">
          <button
            onClick={() => setMenuOpen(true)}
            aria-label="Mở menu"
            className="rounded-lg p-1.5 text-ink-soft hover:bg-tile hover:text-ink"
          >
            <IconMenu size={20} />
          </button>
          {/* Logo topbar MOBILE - phải qua chốt "chưa lưu" y như logo trong
              sidebar. Trên điện thoại đây là đường rời trang dễ chạm nhất, mà
              trước đó nó là `Link` trần: chạm một cái là mất ô persona đang gõ. */}
          <Link
            to="/"
            onClick={(e) => {
              if (!coCanHoiTruocKhiRoi()) return;
              e.preventDefault();
              void xinPhepRoiTrang().then((ok) => ok && navigate("/"));
            }}
            className="flex items-center gap-2"
            title="Về trang chính"
          >
            {/* [2026-10-07 04:50 PM Johnny Chu - Chu Hoàng Anh] BIZCITY-BRAND-UI — logo BizCity */}
            <img src={BIZCITY_LOGO_URL} alt="BizCity" width={BIZCITY_LOGO_SIZE.width} height={BIZCITY_LOGO_SIZE.height} className="h-6 w-auto" />
            <span className="truncate text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-soft">Zalo Hub</span>
          </Link>
        </header>

        {/* [2026-10-07 04:50 PM Johnny Chu - Chu Hoàng Anh] BIZCITY-BRAND-UI — nền trắng ngà trơn (bỏ ảnh nền xanh), card trắng nổi bằng viền */}
        <main className="min-w-0 flex-1 bg-canvas px-4 py-5 sm:px-6 lg:overflow-y-auto lg:px-8 lg:py-7">
          <Routes>
            <Route path="/" element={<OverviewPage />} />
            <Route path="/sessions" element={<SessionsPage accounts={accounts} />} />
            <Route path="/schedule" element={<SchedulePage accounts={accounts} />} />
            <Route path="/contacts" element={<ContactsPage accounts={accounts} />} />
            <Route path="/outreach" element={<OutreachPage accounts={accounts} />} />
            <Route path="/memory" element={<MemoryPage accounts={accounts} />} />
            <Route path="/consult" element={<ConsultPage />} />
            <Route path="/ledger" element={<LedgerPage />} />
            <Route path="/doc-reads" element={<DocReadsPage />} />
            <Route path="/accounts" element={<AccountsPage />} />
            <Route path="/agents" element={<AgentsPage />} />
            {/* Phải đứng TRƯỚC "/agents/:id" - và đường dẫn mở đầu bằng gạch
                dưới nên không id agent hợp lệ nào che được nó, xem `agent-draft.ts` */}
            <Route path={DUONG_DAN_TAO} element={<AgentCreatePage />} />
            <Route path="/agents/:id" element={<AgentDetailPage />} />
            <Route path="/tools" element={<ToolsPage />} />
            {/* [2026-10-08 11:44 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C9 — client đã đưa gì cho cell; số + tab nằm trên URL */}
            <Route path="/client-mcp" element={<ClientMcpListPage />} />
            <Route path="/client-mcp/:tenantId" element={<ClientMcpDetailPage />} />
            <Route path="/trace" element={<TracePage />} />
            <Route path="/ops" element={<OpsPage />} />
            <Route path="/ops/job/:id" element={<OpsJobPage />} />
            {/* Nhóm nằm trên URL để link thẳng vào được (banner "Chưa cấu hình
                LLM" ở Overview trỏ tới /tuning/providers). Không có :nhom thì
                TuningPage tự đưa về nhóm đầu tiên. */}
            {/* [2026-10-24 09:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-W6 — /context is the page; the old /tuning/context keeps working (whole query string kept) */}
            <Route path="/context" element={<ContextPage />} />
            <Route path="/tuning/context" element={<ContextRedirect />} />
            <Route path="/tuning" element={<TuningPage />} />
            <Route path="/tuning/:nhom" element={<TuningPage />} />
            <Route path="/logs" element={<LogsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}


/**
 * Hỏi trước khi rời trang cho các đường KHÔNG phải `<Link>` (đăng xuất).
 * `sidebar-nav.tsx` có bản riêng vì nó phải `preventDefault` trên sự kiện click.
 */
async function xinPhepRoiTrangNeuCan(): Promise<boolean> {
  if (!coCanHoiTruocKhiRoi()) return true;
  return xinPhepRoiTrang();
}

// [2026-10-24 09:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-W6 — old /tuning/context links keep working
function ContextRedirect() {
  const loc = useLocation();
  return <Navigate to={`/context${loc.search}${loc.hash}`} replace />;
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/*" element={<DashboardShell />} />
      </Routes>
    </BrowserRouter>
  );
}
