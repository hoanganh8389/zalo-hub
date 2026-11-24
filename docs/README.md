# Tài liệu kỹ thuật của cell (zalo-hub · Biz Central Brain)

<!-- [2026-10-08 11:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95 R-BCB-11 — mục lục hệ tài liệu cell. -->
<!-- [2026-10-09 01:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95 vòng 5 — lộ trình công việc (phase) chuyển về core/channel-gateway/docs/; ở đây chỉ còn tài liệu kỹ thuật của cell. -->

> **Lộ trình công việc** (mọi thư mục phase, kể cả phase của cell) nằm ở `core/channel-gateway/docs/PHASE-x.yy-…/` — sổ: [PHASE-REGISTRY](../../core/channel-gateway/docs/PHASE-REGISTRY.md), chuẩn: [standards/](../../core/channel-gateway/docs/standards/PHASE-FOLDER-STANDARD.md) (R-BCB-11 v1.4.2).
> **Từ 2026-11-12:** phase chỉ đụng mã cell viết ở [phases/](phases/README.md) (bắt đầu từ PHASE-001; chờ chủ chốt D001-7 rồi sửa R-BCB-11 cho khớp). <!-- [2026-11-12 08:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 — trỏ sang docs/phases/ -->
> Thư mục này giữ **tài liệu kỹ thuật** của cell. Docs không nằm trong deploy manifest (`scripts/deploy-sync-manifest.ts` chỉ theo `src`, `web/src`, `contracts`, `scripts`).

## Cây

```
zalo-hub/docs/
├── README.md               bạn đang đọc
├── framework/            KHUNG Central Brain của cell: README · CONTRACTS · SCOREBOARD (+ scoreboard.json) · EVOLUTION (R-BCB-15/16)
├── rules/CELL-RULES.md     bản tóm luật của cell (R-BCB-1…16, trục, quyết định hay bị quên)
├── tools/                  selfcheck dashboard cell dùng chung nhiều phase (client-mcp, dashboard-tree, platform-media)
├── mockups/                mockup dùng chung của cell (self-diagnostics-console)
└── tài liệu kỹ thuật nền   (bảng dưới)
```

## Bắt đầu từ đâu

| Bạn cần | Đọc |
|---|---|
| Não là gì, hứa gì, đo bằng gì, lớn lên thế nào | [framework/README.md](framework/README.md) → CONTRACTS · SCOREBOARD · EVOLUTION |
| Hiểu luật trước khi sửa | [rules/CELL-RULES.md](rules/CELL-RULES.md) → `../CLAUDE.md` |
| Phase đang làm / mở phase mới | [PHASE-REGISTRY](../../core/channel-gateway/docs/PHASE-REGISTRY.md) · [PHASE-0.95](../../core/channel-gateway/docs/PHASE-0.95-AUTOMATION-FRAMEWORK-WOO/README.md) · khuôn [_PHASE-TEMPLATE](../../core/channel-gateway/docs/_PHASE-TEMPLATE/README.md) |
| Kiến trúc cell | [system-architecture.md](system-architecture.md) · [zalo-hub-cell-guide.md](zalo-hub-cell-guide.md) · [ADR-0001-db-port.md](ADR-0001-db-port.md) |
| Deploy / phát hành | [deploy-vps-guide.md](deploy-vps-guide.md) · [harness-deploy-runbook.md](harness-deploy-runbook.md) (PHASE-0.101, OpenClaw) · [release-guide.md](release-guide.md) · runbook riêng `bizcity-twin-ai/.github/instructions/zalo-hub-vps-deployment.local.instructions.md` |
| Vận hành | [account-migration-guide.md](account-migration-guide.md) · [9router-provider-conventions.md](9router-provider-conventions.md) · [self-diagnostics-framework-roadmap.md](self-diagnostics-framework-roadmap.md) |
| Lộ trình gốc của dự án nền | [project-roadmap.md](project-roadmap.md) · `../plans/` (lịch sử, không thêm mới) |
