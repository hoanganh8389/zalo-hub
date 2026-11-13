# harness/ — OpenClaw làm công cụ "nghiên cứu sâu" của cell (PHASE-0.101)

<!-- [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-W1 — khuôn triển khai; CHƯA chạy ở đâu (W5 cần Docker, máy dev không có). -->

Thư mục này là **khuôn** (compose + template cấu hình), không vào image cell (`.dockerignore`), không ship trong plugin WordPress (zalo-hub là dev-only). Đường dẫn và bí mật thật nằm trong runbook `.local` của VPS.

**Lệnh triển khai đầy đủ (từng bước, có kiểm):** [../docs/harness-deploy-runbook.md](../docs/harness-deploy-runbook.md). File này chỉ còn phần khuôn bậc 0 cho máy dev.

## Vai trò (doc 60 §4–§6)

| Thành phần | Việc | Không làm |
|---|---|---|
| cell (`zalo-hub`) | tạo việc, quyết thang bậc, trần, cầu dao, sổ `harness_jobs`/`harness_events`, proxy MCP `/harness/mcp`, gọi harness qua `POST /v1/chat/completions` (`src/harness/harness-client.ts`) | không chạy model cho việc harness |
| harness (OpenClaw, container này) | một agent `twin-worker`, **chỉ nhận lệnh từ cell** và xử lý MCP tool ĐỌC phía client (`read`, `web_search`, `web_fetch`, MCP `twin`), trả JSON `harness-job@1` | **harness-scope@1 (R-BCB-12 g):** không cài/tắt/khởi động máy·container·dịch vụ, không viết·chạy shell·script·mã (kể cả mã độc), không chạm cấu hình·khoá·bảo mật, không kênh/hook/plugin/exec/sandbox/spawn/cron/hub skill, không tự gọi lại. Ba lớp chặn ở `src/harness/harness-policy.ts` |
| 9Router | giữ khoá nhà cung cấp LLM, định tuyến model | — |

Bí mật: `OPENCLAW_GATEWAY_TOKEN` (cell → harness), `HARNESS_MCP_TOKEN` (harness → cell), `NINEROUTER_KEY` (harness → 9Router). **Không bao giờ** `CELL_SECRET` hay khoá OpenRouter trong `config/env`.

## Biến env của cell (đã có, `src/config/env.ts`)

`HARNESS_ENABLED` · `HARNESS_BASE_URL` (vd `http://localhost:18789`) · `HARNESS_GATEWAY_TOKEN` · `HARNESS_MODEL` (`openclaw/twin-worker`) · `HARNESS_MCP_TOKEN` · `HARNESS_JOBS_PER_DAY` · `HARNESS_JOB_TIMEOUT_S` · `HARNESS_CONCURRENCY` · `HARNESS_QUEUE_MAX` · `HARNESS_KEEP_DAYS`. Trạng thái `ready` cần **cả** `HARNESS_ENABLED=true` và `HARNESS_BASE_URL` có (runner đăng ký lúc boot).

## Bậc 0 trên máy dev có Docker (S101-W5 — chưa chạy)

```bash
cd zalo-hub/harness
mkdir -p config state skills && chmod 700 config
# 1) env của container (600, uid 1000): sinh hai token, KHÔNG chép khoá nào của cell
printf 'OPENCLAW_GATEWAY_TOKEN=%s\nHARNESS_MCP_TOKEN=%s\nNINEROUTER_KEY=<khoá 9Router riêng cho harness>\nHARNESS_PORT=18789\n' "$(openssl rand -hex 24)" "$(openssl rand -hex 24)" > config/env
# 2) cấu hình: tới khi S101-W2 (cell sinh), điền tay từ openclaw.template.json5 → config/openclaw.json
# 3) kiểm khoá cấu hình trên bản ghim — bước BẮT BUỘC trước khi tin khuôn
docker compose run --rm harness openclaw config validate
docker compose run --rm harness openclaw doctor
docker compose run --rm harness openclaw security audit
# 4) lên, kiểm loopback, kiểm không có kênh/plugin
docker compose up -d && sleep 20 && docker compose ps
ss -ltnp | grep 18789            # phải nghe trên loopback, KHÔNG phải mọi giao diện
curl -s -H "Authorization: Bearer $(grep GATEWAY config/env | cut -d= -f2)" http://localhost:18789/v1/models
# 5) grep không có khoá nhà cung cấp trong volume/env (T101-1)
grep -rE 'sk-or-|OPENROUTER|CELL_SECRET' config state 2>/dev/null && echo LEAK || echo clean
```

Mở khoá ở cell: `HARNESS_BASE_URL=http://localhost:18789`, `HARNESS_GATEWAY_TOKEN` = token trên, `HARNESS_MCP_TOKEN` = cùng giá trị với container, `HARNESS_ENABLED=true`, rồi `docker compose restart zalo-hub`. Kiểm: `GET /wp/harness/tools` trả `harness.status = ready`; chạy thử khô HT-A1 từ tab Automation (hoặc `POST /wp/harness/test`) ⇒ `runs/<job_id>` ra `done` với JSON đúng `analysis@1`.

## Bảng "đã kiểm trên bản ghim" (điền khi W5 chạy)

| Khoá trong template | Bản OpenClaw | Kết quả | Ghi chú |
|---|---|---|---|
| (chưa có dòng nào — khuôn chưa được kiểm) | | | |

## Những gì cố ý chưa làm (giai đoạn 1)

- Container tạm mỗi việc (D101-4 giai đoạn 4): VPS có tiền sử `overlay2 busy` khi tạo/xoá container; giai đoạn 1 dùng **một container thường trực**, cách ly bằng phiên `harness:<job_id>` + proxy MCP theo việc.
- Trích `tool_use` từ phiên jsonl của OpenClaw (W2): sự kiện tool đã có từ proxy MCP; phần web_search/web_fetch nội bộ của OpenClaw chưa vào `harness_events`.
- Tenant trả tiền: LLM của harness đi 9Router (tenant 0); route `/v1` của cell cho tenant > 0 là giai đoạn 4.
