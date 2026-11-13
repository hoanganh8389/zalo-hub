# PHASE-001 · 70 — Kế hoạch kiểm
<!-- [2026-11-12 08:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 — ca kiểm T001-1..6, đo trước–sau -->

> Mọi ca ghi kết quả `PASS` / `FAIL` / `SKIP` kèm ngày và đường dẫn bằng chứng trong `evidence/`. `SKIP` không bao giờ thành `PASS`. Log đưa vào `evidence/` phải che uid, số điện thoại, tên khách.

| Ca | Việc | Cách kiểm | Đạt khi | Kết quả |
|---|---|---|---|---|
| T001-1 | Tag theo tên trong nhóm (W1) | nhóm thử: "tag @<tên thành viên> nhắc họp 3h"; thêm ca tên có hậu tố " - …", ca hai người trùng tên, ca tên không có trong nhóm | không câu nào chứa "userId" / "UID"; ca 1 tag thật (người được tag nhận thông báo); ca trùng tên hỏi **tên**; ca không có gửi `@Tên` chữ thường và nói rõ | ☐ |
| T001-2 | Unit test phân giải tên → uid | `corepack pnpm test` cho parser + `tag_member` + `send-reply-in-parts` | xanh; có ca "@Tên" lặp không nhân đôi mention | **PASS** 2026-11-12 — `npx tsx --test src/zalo/group-member-directory.test.ts src/agent/tools/tag-member-tool.test.ts` 16/16; 13 bộ test liên quan (router, parser, send-reply, auto-tag-back, persona, schema tool) 253/253 <!-- [2026-11-12 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 W1 --> |
| T001-3 | Số tool trong schema (W2) | đếm khoá tool đưa vào `streamText` cho lượt chủ 1-1, khách 1-1, nhóm; log một dòng cố định `toolset.size` | trước: ghi số đo; sau: ≤ 30 ở lượt chủ, ≤ 20 ở lượt khách | 🟡 mã đo xong 2026-11-12 (unit 4/4); đọc sau deploy: `docker logs --since 24h zalo-hub 2>&1 \| grep '"event":"toolset.size"' \| cut -c1-400` <!-- [2026-11-12 11:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 T001-3 --> |
| T001-4 | Model tự gọi tool | 20 câu mẫu cần tool (tra web, tạo Word, nhắc lịch, tra sổ, gửi thay) với `CORE_TOOLSET=on`, `TOOL_ROUTER=off` | ≥ 18/20 lượt model tự gọi đúng tool (không cần `forcedFirstTool` / mã gọi thay) | ☐ |
| T001-5 | Mượt trước–sau (W3) | 7 ngày, một số thử, lần lượt tắt `QUEST`, `TOOL_ROUTER`, `CLARIFY`; so với 7 ngày trước | trễ p95 giảm; câu hỏi lại / 100 lượt giảm; không tăng lượt "đã làm" mà không có tool chạy | ☐ |
| T001-6 | Handoff MCP | ~~`delegate_task`~~ ⇒ `request_harness` (AF-12 v1.4) <!-- [2026-11-13 09:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 — chủ chốt bỏ delegate_task (AF-12 v1.4) --> với một MCP agent thử: việc 3 bước ra tệp Word | lượt chat trả lời ngay có mã JB-; tệp về đúng chat qua `job_result`; một hàng sổ cái; tool vắng khỏi schema khi chưa cấu hình đích | ☐ |

Kiểm tĩnh mỗi lần sửa mã: `corepack pnpm typecheck`, `corepack pnpm test`, `corepack pnpm brain:scoreboard --check` (R-BCB-16).
