/**
 * Bizcity Central Brain - logo/favicon BizCity đi theo bundle (Vite băm tên, phát ra /assets/), không phụ thuộc web/public.
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-10 12:14 AM Johnny Chu - Chu Hoàng Anh] BIZCITY-BRAND-UI — sửa logo vỡ trên dashboard cell: ảnh để ở web/public là file mới
// chưa vào git ⇒ gói deploy thiếu ⇒ Docker build không có file ⇒ server trả index.html cho /logo… ⇒ <img> vỡ, chỉ hiện chữ "BizCity".
// Import qua Vite thì ảnh nằm cùng mã nguồn và luôn vào web/dist/assets/.
import logoUrl from "./assets/logo-bizcity.png";

export const BIZCITY_LOGO_URL: string = logoUrl;
/** Kích thước gốc của ảnh (giữ tỉ lệ khi chỉ đặt chiều cao bằng class) */
export const BIZCITY_LOGO_SIZE = { width: 438, height: 105 } as const;
