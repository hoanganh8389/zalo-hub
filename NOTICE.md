# NOTICE — Bizcity Central Brain

**Bizcity Central Brain — Hệ thống Não Chúa Đa-site Phân tán & Cổng LLM Trung tâm** (não chúa của BizCity).
Copyright (c) 2026 **Chu Hoàng Anh (Johnny Chu)** — tác giả đồng thời là chủ sở hữu.

## Đăng ký quyền tác giả

| Mục | Thông tin |
|---|---|
| Tác phẩm | Bizcity Central Brain — Hệ thống Não Chúa Đa-site Phân tán & Cổng LLM Trung tâm |
| Loại hình | Chương trình máy tính |
| Tác giả, chủ sở hữu | Chu Hoàng Anh (Johnny Chu) · Quốc tịch Việt Nam |
| Cơ quan chứng nhận | Cục Bản quyền tác giả — Bộ Văn hóa, Thể thao và Du lịch |
| Giấy chứng nhận số | **8877/2026/QTG** · cấp ngày 14/09/2026 tại Hà Nội |
| Mã hồ sơ | G16.15-260702-G160041 |

## Phạm vi tác giả trong cell này

- Lõi tư duy agent cho mọi kênh: một `runAgentTurn` cho Zalo, web nội bộ (Ask Brain, `/gpt/`) và kênh đối ngoại (R-TWIN-AGENT-AXIS).
- `src/brain-core/` — data plane của cell: quyền thương mại theo gói, cấu hình nền tảng, usage có chi phí, notebook tại cell, persona mặc định, trace lượt, MCP client, gói chiếu (projection packs).
- Khối Owner Agent, vai chủ/nhân sự/khách, chế độ vertical brain, registry tool 3 cấp (cell · site MCP · kênh) và Turn Router.
- Chuẩn định danh đa kênh dựa trên `contacts` (R-CONTACT-ID) và hợp đồng `wp-surface` / `contracts/` của BizCity.

## Mã nguồn gốc

Cell được phát triển trên một dự án mã nguồn mở theo giấy phép MIT. Các dòng bản quyền gốc trong [LICENSE](LICENSE) (Vu Van Hai; Minh Do — modifications and additions) **được giữ nguyên** theo điều kiện của giấy phép MIT. Thông báo này không thay đổi điều khoản giấy phép của phần mã gốc.

## Quy tắc

- Không xoá hay sửa thông báo này, dòng bản quyền trong `LICENSE`, hay `src/brain-core/authorship.ts` khi phân phối lại.
- Tài liệu kiến trúc: `bizcity-twin-ai/docs/rules/PHASE-0-RULE-BIZ-CENTRAL-BRAIN.md`.
