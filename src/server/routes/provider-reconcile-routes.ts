/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 07:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B33 — `/api/ledger/provider-reconcile*`: độ phủ nhà cung cấp (OpenRouter) so với sổ cái
//
//   GET  /provider-reconcile?days=7      snapshot cuối + cửa sổ đối soát + gộp 24 giờ. LUÔN 200: thiếu key / key hỏng / không phải OpenRouter ⇒
//                                        { available:false, reason } để giao diện nói "chưa so khớp được: <lý do>" thay vì trang lỗi.
//   POST /provider-reconcile/run         chụp mốc ngay + ghi cửa sổ (cùng hàm với worker). Không cần thân.
// Quyền: giống mọi route /api/ledger (middleware /api/* của dashboard đã chặn 401). Không trả key, không trả băm key.
import { Hono } from "hono";
import { providerReconcileView, runProviderReconcile, setSharedKey } from "../../brain-core/ledger/provider-reconcile.js";
// [2026-10-13 09:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B58 — POST /settings { shared_key: boolean } ⇒ `provider_reconcile_shared_key` on|off; trả lại view

export const providerReconcileRoutes = new Hono()
  .get("/", async (c) => c.json(await providerReconcileView(Number(c.req.query("days") ?? 7) || 7)))
  .post("/settings", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { shared_key?: unknown } | null;
    if (typeof body?.shared_key !== "boolean") return c.json({ ok: false, error: "shared_key phải là true/false" }, 400);
    await setSharedKey(body.shared_key);
    return c.json({ ok: true, view: await providerReconcileView(7) });
  })
  .post("/run", async (c) => {
    const out = await runProviderReconcile();
    const view = await providerReconcileView(7);
    return c.json({ run: out, view });
  });
