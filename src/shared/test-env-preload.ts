/**
 * Bizcity Central Brain - nạp ĐẦU TIÊN trong test thuần mà chuỗi import chạm `config/env` (bắt buộc khoá mã hoá). Không dùng ngoài test.
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B3 — new file (test only).
process.env.CREDENTIALS_ENCRYPTION_KEY ??= "0".repeat(64);
export {};
