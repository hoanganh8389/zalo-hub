# Runbook triển khai Harness (OpenClaw) cạnh cell trên VPS

<!-- [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101 — runbook harness. Tài liệu KỸ THUẬT của cell (R-BCB-11 ⇒ ở zalo-hub/docs/).
     Bí mật và đường dẫn thật KHÔNG để ở đây: chúng nằm trong runbook .local của VPS. File này chỉ có khuôn + lệnh mẫu. -->

> **VPS production hiện là aaPanel** (từ 2026-12-04): đường dẫn `/www/wwwroot/…`, không còn `/home/vibeyeuc/…` / cPanel. Bảng đường dẫn: `CLAUDE.md` › "VPS production". <!-- [2026-12-08 12:40 AM Johnny Chu - Chu Hoàng Anh] OPS-VPS-AAPANEL -->
>
> **Có bản cụ thể (đường dẫn/user/IP thật của VPS, cấm commit):** `bizcity-twin-ai/.github/instructions/openclaw-harness-vps-deployment.local.instructions.md`. File đó theo đúng khuôn đã chứng minh với `9router-vps-deployment.local.instructions.md` + `docker-services-vps-runbook.local.instructions.md` (pull-image cho harness, build-từ-source cho phần cell, `umount` virtfs khi `overlay2 busy` — **không reboot trước**). File này (public) chỉ giữ lệnh mẫu với placeholder.
>
> **Viết cho:** người vận hành (ops) đã quen deploy zalo-agent + 9Router, nay thêm harness.
> **Một câu:** harness **không build**, chỉ **pull image chính thức ghim tag** rồi `docker compose up`, giống hệt 9Router; cell là nơi bật/tắt và cấu hình, harness chỉ tiêu thụ.
> **Trước khi đọc:** [deploy-vps-guide.md](deploy-vps-guide.md) (base zalo-agent + 9Router + Tailscale + systemd). Runbook này chỉ nói phần **thêm harness** và **bật phía cell**.
> **Luật:** R-BCB-12 (harness là công cụ có trần của não, điều kiện (g) `harness-scope@1`). Thiết kế: [PHASE-0.101 doc 60](../../core/channel-gateway/docs/PHASE-0.101-CELL-HARNESS-RIGHT-BRAIN/60-HARNESS-DEPLOYMENT.md), doc 20 §4–§5, doc 70.

---

## 0. Harness là gì, đứng ở đâu

```
VPS (tất cả CHỈ loopback, không mở cổng ra ngoài — như 9Router)
  zalo-agent (systemd, /root/zalo-agent)        :3900 dashboard · :3901 /wp + /harness/mcp
      │  khi bật: POST http://127.0.0.1:18789/v1/chat/completions  (giao việc)
      ▼
  harness (Docker, OpenClaw)                     :18789 gateway loopback
      ├─ LLM  → 9Router http://127.0.0.1:20128   (khoá nhà cung cấp ở 9Router)
      └─ MCP  → cell   http://127.0.0.1:3901/harness/mcp  (proxy một cửa, token riêng)
```

- Harness **không nhận tin của ai**: không kênh, không hook, không plugin. Nó chỉ nhận **việc** từ cell qua HTTP và đọc dữ liệu qua proxy MCP của cell + web.
- Harness **không giữ khoá nhà cung cấp** và **không giữ dữ liệu tenant** sau việc.
- Phạm vi bị khoá cứng bằng `harness-scope@1` (xem §9): chỉ nhận lệnh + đọc MCP phía client; không cài/tắt/khởi động máy, không shell/mã, không chạm bảo mật, không đệ quy.

---

## 1. Điều kiện bật — không đủ thì DỪNG

- [ ] **RAM trống ≥ 2 GB** sau khi đã chạy zca-bridge + zalo-hub + 9Router. Kiểm: `free -h` (xem cột `available`). Dưới 2 GB ⇒ **chưa bật** (image OpenClaw có Chromium, nặng ~1 GB, cần ~2 GB RAM). Tách sang máy riêng nếu cần.
- [ ] **Đã chạy bậc 0 trên máy có Docker** (xem [harness/README.md](../harness/README.md)): `openclaw config validate` / `doctor` / `security audit` sạch, và bảng "đã kiểm trên bản ghim" trong README có dòng cho từng khoá cấu hình. Chưa kiểm ⇒ khuôn `openclaw.template.json5` **chưa đáng tin**, đừng lên thẳng VPS thật.
- [ ] Docker đã có trên VPS (Bước 2 của deploy-vps-guide). `docker --version` chạy được.
- [ ] Đã quyết **model** cho harness ở 9Router (tool-calling tốt, rẻ) và có **khoá 9Router riêng cho harness** (không phải khoá nhà cung cấp).

> Ba thông tin bí mật của phần này — **ghi vào runbook `.local` của VPS, KHÔNG commit:** `OPENCLAW_GATEWAY_TOKEN`, `HARNESS_MCP_TOKEN`, `NINEROUTER_KEY` (khoá 9Router cho harness).

---

## 2. Dựng thư mục harness trên VPS (≈ 4 bước, không build)

Đường dẫn thật ghi trong `.local`; ví dụ dùng `/root/harness`.

```bash
# 1) Lấy khuôn từ repo cell (thư mục zalo-hub/harness/) sang VPS, hoặc tạo tay theo nó
mkdir -p /root/harness/{config,config/env,state,skills}
cd /root/harness
# copy docker-compose.yml + openclaw.template.json5 + README.md từ zalo-hub/harness/ vào đây

# 2) Sinh HAI token (dán vào .local), KHÔNG chép khoá nào của cell vào đây
#    - OPENCLAW_GATEWAY_TOKEN: cell → harness (gateway loopback)
#    - HARNESS_MCP_TOKEN:      harness → cell (proxy MCP) — PHẢI trùng giá trị đặt ở cell (§4)
cat > config/env <<EOF
OPENCLAW_GATEWAY_TOKEN=$(openssl rand -hex 24)
HARNESS_MCP_TOKEN=$(openssl rand -hex 24)
NINEROUTER_KEY=<dán khoá 9Router riêng cho harness>
HARNESS_PORT=18789
EOF
chmod 700 config && chmod 600 config/env

# 3) Tạo config/openclaw.json từ openclaw.template.json5 (tới khi S101-W2 `config-render.ts` sinh tự động):
#    - thay {{HARNESS_PORT}}=18789, {{HARNESS_MODEL_ID}}=<model 9Router đã chọn>,
#      {{CELL_WP_PORT}}=3901, {{HARNESS_JOB_TIMEOUT_S}}=600, {{WEB_SEARCH_PROVIDER}}=<nhà cung cấp web search>
#    - GIỮ NGUYÊN allow/deny trong template (đã đồng bộ harness-scope@1 — KHÔNG tự thêm tool)
#    - ${OPENCLAW_GATEWAY_TOKEN} / ${NINEROUTER_KEY} / ${HARNESS_MCP_TOKEN} để OpenClaw tự đọc từ config/env

# 4) Kiểm cấu hình TRƯỚC khi bật (một lần nữa, trên chính VPS):
docker compose run --rm harness openclaw config validate
docker compose run --rm harness openclaw doctor
docker compose run --rm harness openclaw security audit
```

**Quyền thư mục (bài học `env/` của zalo-hub):** `config/env` phải đọc được bởi **user bên trong container OpenClaw** (thường uid 1000), chế độ 600. **KHÔNG** `chown -R` cả cây sau khi giải nén bằng root — nó từng làm hỏng quyền và crash-loop. Chỉ chỉnh đúng file cần.

---

## 3. Bật container harness

```bash
cd /root/harness
docker compose up -d
sleep 20                      # chờ 15–20s rồi mới phán trạng thái (bài học deploy cell)
docker compose ps             # phải thấy harness "running (healthy)"
```

Kiểm **ba điều bắt buộc** (= T101-1):

```bash
# a) Gateway nghe LOOPBACK, không phải mọi giao diện
ss -ltnp | grep 18789                      # phải là 127.0.0.1:18789, KHÔNG 0.0.0.0

# b) Từ ngoài VPS gõ vào cổng harness ⇒ bị từ chối (chạy từ máy khác, hoặc kiểm bằng IP public của VPS)
#    curl http://<IP-public-VPS>:18789/v1/models   ⇒  Connection refused

# c) Trong volume/env KHÔNG có khoá nhà cung cấp hay bí mật của cell
grep -rE 'sk-or-|OPENROUTER|CELL_SECRET|sk-ant|sk-proj' config state 2>/dev/null && echo "LEAK!" || echo clean

# d) Gateway trả model qua token (từ chính VPS)
curl -s -H "Authorization: Bearer $(grep GATEWAY config/env | cut -d= -f2)" http://127.0.0.1:18789/v1/models | head
```

Chỉ sang bước cell khi: healthy · loopback · refused từ ngoài · `clean` · `/v1/models` trả danh sách.

---

## 4. Phía cell — bật và trỏ sang harness (≈ 4 bước)

### 4.1 Deploy mã mới của cell trước (phần code PHASE-0.101 S101-B4/B12 chưa có trên VPS)

Theo quy trình thường của [deploy-vps-guide.md](deploy-vps-guide.md) §4–§5:

```bash
cd /root/zalo-agent
git pull                                   # lấy mã mới (harness-policy.ts, request-harness-tool.ts, harness-deliver.ts, …)
corepack pnpm install --frozen-lockfile    # nếu lockfile đổi
# migration DB (bảng harness_jobs/harness_events — 027) tự chạy lúc boot; không cần lệnh riêng
```

### 4.2 Khai biến môi trường harness vào `.env` của cell

Mở `/root/zalo-agent/.env`, thêm (giá trị token lấy từ `.local`):

```bash
HARNESS_ENABLED=true
HARNESS_BASE_URL=http://127.0.0.1:18789
HARNESS_GATEWAY_TOKEN=<= OPENCLAW_GATEWAY_TOKEN ở config/env của harness>
HARNESS_MCP_TOKEN=<= HARNESS_MCP_TOKEN ở config/env của harness — PHẢI TRÙNG>
HARNESS_MODEL=openclaw/twin-worker
# trần (chủ chỉnh trong khung; mặc định đủ cho giai đoạn 1):
HARNESS_JOBS_PER_DAY=3
HARNESS_JOB_TIMEOUT_S=600
HARNESS_CONCURRENCY=1
HARNESS_QUEUE_MAX=3
HARNESS_KEEP_DAYS=30
```

> `HARNESS_GATEWAY_TOKEN` (cell→harness) và `HARNESS_MCP_TOKEN` (harness→cell) là **hai bí mật khác nhau**. `HARNESS_MCP_TOKEN` ở hai nơi (cell `.env` và harness `config/env`) phải **bằng nhau**. Harness **không bao giờ** cầm `CELL_SECRET`.

### 4.3 Khởi động lại cell

```bash
systemctl restart zalo-agent
sleep 10
journalctl -u zalo-agent -n 30 --no-pager   # tìm dòng: "harness runner đã đăng ký"
```

### 4.4 Kiểm cell thấy harness "ready"

```bash
# <keyId> = key_id của tenant; <account_id> = số đang dùng; <CELL_SECRET> lấy từ .local
curl -s http://127.0.0.1:3901/wp/harness/tools?account_id=<account_id> \
  -H "Authorization: Bearer <CELL_SECRET>" -H "X-BizCity-Key-Id: <keyId>" | python3 -m json.tool | head -20
# mong: "harness": { "status": "ready", "runner": true, "enabled": true, ... }
```

`status: off` nghĩa là runner chưa đăng ký (sai `HARNESS_BASE_URL`) hoặc `HARNESS_ENABLED` chưa `true` ⇒ xem lại §4.2 và log.

---

## 5. Chạy thử một việc (khô → thật)

```bash
# Thử KHÔ: không chạm site, không tốn lượt ngày — xác nhận đường cell→harness→proxy chạy
curl -s -X POST http://127.0.0.1:3901/wp/harness/test \
  -H "Authorization: Bearer <CELL_SECRET>" -H "X-BizCity-Key-Id: <keyId>" -H "content-type: application/json" \
  -d '{"account_id":"<account_id>","mode":"dry","case":{"id":"HT-A1","prompt":"Vì sao doanh số tuần này giảm?","role":"owner","kind":"analysis@1","fixtures":{"sales.summary":{"total":1}}}}'
# mong: {"ok":true,"job_id":"hj_...","ladder_step":3,"status":"queued",...}

# Xem kết quả việc đó
curl -s "http://127.0.0.1:3901/wp/harness/runs/<job_id>?account_id=<account_id>" \
  -H "Authorization: Bearer <CELL_SECRET>" -H "X-BizCity-Key-Id: <keyId>" | python3 -m json.tool
# mong status "done" với result đúng schema analysis@1
```

Thử **thật** (tốn 1 lượt, chỉ đọc): đổi `"mode":"live"`, bỏ `fixtures`. Hoặc để chủ số nhắn một câu "phân tích sâu…" trong Zalo 1-1 — model gọi `request_harness`, kết quả gửi về đúng chat chủ.

---

## 6. Lộ trình bật có giới hạn (mỗi bậc kiểm xong mới sang)

| Bậc | Phạm vi | Trần | Cổng sang bậc sau |
|---|---|---|---|
| 0 | Máy dev có Docker | — | `security audit` sạch, bảng khoá cấu hình đã kiểm |
| 1 | VPS, **một** số của chủ | `HARNESS_JOBS_PER_DAY=3` | 7 ngày: không việc vượt trần, không khoá rò trong container, cầu dao không nổ oan |
| 2 | mọi số của chủ | nâng lên `10` | 2 tuần sạch |
| 3 | nhân sự có mode `deep_analysis` | như bậc 2 | — |

---

## 7. Tắt / rollback / cầu dao

- **Tắt mềm (phía cell):** đặt `HARNESS_ENABLED=false` trong `.env` cell rồi `systemctl restart zalo-agent`. Tool `request_harness` **biến khỏi schema ngay lượt sau**; việc bậc 3 ghi `skipped/harness_off`. Không mất dữ liệu (harness không giữ gì).
- **Dừng container:** `cd /root/harness && docker compose stop harness`. Dùng `stop` rồi `up`, **không** `--force-recreate` (chống `overlay2 busy`).
- **Rollback image:** đổi tag trong `docker-compose.yml` về tag cũ, `docker compose up -d`.
- **Cầu dao tự động (cell lo):** 3 việc `failed/capped` liên tiếp của một số ⇒ cell tạm dừng harness cho số đó 24 h + báo chủ; 5 lỗi/giờ toàn VPS ⇒ cell tắt tới khi ops bật lại. Không cần thao tác tay.

---

## 8. Phần CHƯA tự động (điền tay cho tới khi có mã)

- **`config/openclaw.json` do cell sinh** (S101-W2 `config-render.ts`): **chưa có**. Hiện điền tay từ template (§2 bước 3). Khi có, đổi model/trần ở **dashboard cell → Providers / Tools → Harness**, cell ghi lại file, ops chỉ `docker compose restart harness`.
- **Trích `tool_use` từ phiên jsonl + xoá sau 24 h** (S101-W2 `session-prune.ts`): chưa có. Sự kiện tool đã ghi qua proxy MCP; phần web_search/web_fetch nội bộ của OpenClaw chưa vào `harness_events`.
- **Thẻ cấu hình trên dashboard cell** (S101-B7): chưa có ⇒ tạm chỉnh bằng `.env` + restart.
- **Nút "Khởi động lại" trong dashboard**: giai đoạn 1 **không** cấp Docker socket cho cell ⇒ ops chạy `docker compose restart harness` tay.

---

## 9. Phạm vi bị khoá cứng (`harness-scope@1`, R-BCB-12 g) — để yên tâm

Harness **chỉ** nhận lệnh từ cell và xử lý MCP tool **đọc** phía client. Ba lớp chặn (mã: `src/harness/harness-policy.ts`):

1. **Policy OpenClaw** trong `openclaw.json`: `deny` liệt kê exec/process/shell/docker/write/edit/browser/sessions_*/cron/gateway/message/memory_*/skill-hub… — GIỮ NGUYÊN theo template, đừng tự thêm vào `allow`.
2. **Cửa vào** ở cell: yêu cầu cài/tắt/khởi động máy, viết·chạy shell·mã, chạm khoá·bảo mật, hay tự gọi lại ⇒ cell **từ chối trước khi tạo việc**, không tốn lượt. Tool MCP tên nhóm hệ thống bị loại khỏi lát cắt dù site lỡ đánh `read_only`.
3. **Cửa ra** ở cell: kết quả chứa lệnh hệ thống / khối mã / đề xuất gọi tool cấm ⇒ việc `refused/scope_violation`, **không bàn giao**.

Nếu một việc bị `refused` với mã `scope_violation`, đó là **đúng thiết kế** — không phải lỗi hạ tầng; đọc `error_code` trong `harness_jobs`.

---

## 10. Sự cố hay gặp

| Triệu chứng | Nguyên nhân thường gặp | Xử lý |
|---|---|---|
| cell `harness.status = off` | `HARNESS_ENABLED≠true` hoặc `HARNESS_BASE_URL` rỗng/sai | sửa `.env`, restart; xem log "harness runner đã đăng ký" |
| 401 ở proxy MCP | `HARNESS_MCP_TOKEN` cell ≠ harness | đặt bằng nhau ở cả hai nơi, restart cả hai |
| harness gọi `/v1/models` lỗi | `NINEROUTER_KEY` sai, hoặc 9Router chưa có model đã chọn | kiểm 9Router dashboard; đổi model đúng tên |
| việc luôn `capped/timeout` | model chậm / `HARNESS_JOB_TIMEOUT_S` thấp | tăng trần trong khung (≤ 900), hoặc đổi model nhẹ hơn |
| `curl <IP-public>:18789` KHÔNG refused | gateway bind sai, hoặc compose mở `-p` ra ngoài | `bind: loopback` trong openclaw.json; compose dùng `network_mode: host`, KHÔNG `ports:` |
| `overlay2 busy` khi stop/up | tạo lại container liên tục | dùng `stop` rồi `up`, chờ, không `--force-recreate`; diagnose trước khi reboot |
