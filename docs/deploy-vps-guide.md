# Triển khai Zalo Agent lên VPS (kèm 9Router) - quy trình chuyển giao khách hàng

Hướng dẫn đưa bot từ máy tính (đang chạy `pnpm dev` để phát triển/thử) lên VPS
chạy 24/7, có bộ định tuyến LLM riêng (9Router) đứng giữa, và cách điều khiển
VPS đó an toàn từ máy tính hằng ngày. Viết lại từ đúng quy trình đã làm việc
thật, không phải lý thuyết - mọi lệnh trong đây đều đã chạy qua trên một VPS
thật đang phục vụ người dùng thật.

Đối tượng đọc: người chưa từng vận hành VPS, nhưng biết mở terminal và gõ lệnh
theo hướng dẫn. Mỗi bước đều có mục **Vì sao** để hiểu chứ không chỉ chép lệnh.

## Tổng quan kiến trúc (đọc trước khi bắt tay vào làm)

```
┌─────────────────┐        Tailscale (mạng riêng ảo)        ┌──────────────────────────────┐
│   Máy tính của   │ ───────────────────────────────────────▶│              VPS              │
│   bạn/khách hàng │   SSH + xem Dashboard qua trình duyệt    │                                │
└─────────────────┘                                           │  ┌──────────────────────────┐  │
                                                                │  │   zalo-agent (systemd)   │  │
                                                                │  │  - Dashboard :3900        │  │
                                                                │  │  - Đăng nhập QR Zalo      │  │
                                                                │  └────────────┬─────────────┘  │
                                                                │               │ gọi LLM qua     │
                                                                │               ▼ localhost        │
                                                                │  ┌──────────────────────────┐  │
                                                                │  │  9Router (Docker) :20128  │  │
                                                                │  │  - Dashboard riêng        │  │
                                                                │  │  - Giữ API key nhà cung   │  │
                                                                │  │    cấp LLM thật            │  │
                                                                │  └────────────┬─────────────┘  │
                                                                └───────────────┼────────────────┘
                                                                                 ▼
                                                                   OpenAI / Anthropic / Google...
```

3 thành phần, 3 vai trò tách bạch:

- **Tailscale**: mạng riêng ảo nối máy tính và VPS. KHÔNG mở port ra internet,
  KHÔNG cần IP tĩnh public, không ai ngoài mạng riêng này gõ được vào VPS.
- **9Router**: đứng giữa zalo-agent và các hãng LLM thật (OpenAI/Anthropic/
  Google...). Giữ API key nhà cung cấp, đổi model/nhà cung cấp chỉ bằng cấu
  hình trên dashboard của chính nó, không phải sửa code zalo-agent.
- **zalo-agent**: đọc tin Zalo, gọi LLM qua 9Router (không gọi thẳng hãng), trả
  lời. Có dashboard riêng để quản lý account/agent/tool.

## Chuẩn bị trước khi bắt đầu

- [ ] 1 VPS Linux (khuyến nghị Ubuntu 22.04+), quyền `root` hoặc `sudo`. Cấu
      hình tối thiểu **chưa đo chính xác trong quá trình làm việc**, nhưng bot
      + 9Router + Docker chạy êm trên VPS phổ thông cỡ 2 vCPU/2-4GB RAM cho vài
      account - nếu khách hàng định chạy nhiều account/nhiều agent cùng lúc,
      nên đo tải thật thay vì tin theo số này.
- [ ] 1 tài khoản Tailscale (gói miễn phí đủ dùng cho việc này).
- [ ] **1 tài khoản Zalo PHỤ** (không dùng tài khoản Zalo chính của khách
      hàng) - xem mục "Lưu ý an toàn" bên dưới, đây không phải khuyến nghị suông.
- [ ] Repo code zalo-agent trên GitHub, để **PRIVATE**.
- [ ] Ít nhất 1 API key nhà cung cấp LLM thật (OpenAI, Anthropic, Google AI
      Studio, OpenRouter...) để nhập vào 9Router ở Bước 3.

---

## Bước 1 - Nối máy tính với VPS qua Tailscale

**Vì sao**: cách cũ (SSH qua IP public + mật khẩu, hoặc quản lý file SSH key
tay) vừa lộ mặt VPS ra cả internet (bot rà quét cổng 22 suốt ngày) vừa phải tự
lo xoay vòng key. Tailscale dựng một mạng riêng ảo giữa đúng các thiết bị đã
đăng nhập cùng tài khoản - VPS coi như "trong mạng LAN" với máy tính của bạn dù
đang ở đâu, cổng SSH không hề mở ra internet công cộng.

1. **Cài Tailscale trên VPS** (SSH vào VPS bằng cách nhà cung cấp VPS cho sẵn
   lúc khởi tạo - mật khẩu root hoặc SSH key ban đầu):
   ```bash
   curl -fsSL https://tailscale.com/install.sh | sh
   tailscale up
   ```
   Lệnh `tailscale up` in ra 1 đường link `https://login.tailscale.com/a/...`
   - mở link đó bằng trình duyệt bất kỳ, đăng nhập/tạo tài khoản Tailscale, xác
   nhận thêm thiết bị. Quay lại terminal, VPS đã vào mạng.

2. **Cài Tailscale trên máy tính** của bạn/khách hàng - tải app tại
   [tailscale.com/download](https://tailscale.com/download), đăng nhập **CÙNG
   tài khoản Tailscale** với VPS ở bước 1.

3. **Xác nhận thấy nhau**: trên VPS chạy `tailscale status` - phải thấy dòng
   ứng với máy tính vừa cài. Bật MagicDNS ở
   [admin console Tailscale](https://login.tailscale.com/admin/dns) (nếu chưa
   bật sẵn) để dùng được tên miền dạng `<tên-máy>.<tailnet>.ts.net` thay vì
   phải nhớ địa chỉ IP nội bộ.

4. **SSH vào VPS qua Tailscale** - không cần tự quản lý SSH key, Tailscale SSH
   lo phần xác thực:
   ```bash
   ssh root@<tên-máy-vps>.<tailnet>.ts.net
   ```
   Lần đầu (hoặc sau một thời gian không dùng) SSH có thể in ra:
   ```
   # Tailscale SSH requires an additional check.
   # To authenticate, visit: https://login.tailscale.com/a/xxxxxxxxxxxx
   ```
   Mở link đó, xác nhận, phiên SSH tự thông ngay sau đó - không cần chạy lại
   lệnh.

> **Từ đây trở đi, MỌI lệnh trong bước 2-6 chạy TRÊN VPS (đã SSH vào), trừ khi
> ghi rõ là chạy trên máy tính.**

---

## Bước 2 - Cài môi trường chạy trên VPS

```bash
apt update && apt upgrade -y
apt install -y git curl ca-certificates

# Node.js 22+ (bản LTS, dùng NodeSource - zalo-agent yêu cầu >=22.13)
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt install -y nodejs

# corepack đi kèm sẵn Node - bật để dùng đúng phiên bản pnpm ghim trong repo
corepack enable
corepack pnpm -v      # in ra số phiên bản là đã xong

# Docker - dùng để chạy 9Router ở Bước 3
curl -fsSL https://get.docker.com | sh
systemctl enable --now docker
```

**Vì sao dùng `corepack pnpm` chứ không phải `pnpm` trần**: repo ghim đúng
phiên bản pnpm trong `package.json` (`packageManager`), corepack tự tải đúng
bản đó khi cần - tránh lệch phiên bản giữa máy dev và VPS gây lockfile xung
đột.

---

## Bước 3 - Cài 9Router (bộ định tuyến LLM tự lưu trữ)

**Vì sao cần 9Router thay vì gọi thẳng OpenAI/Anthropic từ zalo-agent**: đổi
nhà cung cấp hay model chỉ cần vào dashboard của 9Router, không đụng tới code
hay cấu hình zalo-agent; 9Router tự xoay nhiều tài khoản/key khi 1 cái hết hạn
mức; dùng một dạng giao thức chung (OpenAI-compatible) cho mọi hãng, zalo-agent
chỉ cần biết nói đúng MỘT ngôn ngữ.

9Router là dự án mã nguồn mở (MIT) của `decolua`, repo tại
[github.com/tungbach12/9router](https://github.com/tungbach12/9router). Cách
đã dùng thật là bản Docker chính thức:

```bash
mkdir -p ~/.9router
docker run -d --name 9router --restart always \
  -p 20128:20128 \
  -v "$HOME/.9router:/app/data" \
  -e DATA_DIR=/app/data \
  decolua/9router:latest
```

Giải thích từng phần:
- `--restart always`: VPS reboot hay Docker daemon tự khởi động lại đều tự bật
  lại container, không phải SSH vào bật tay.
- `-v "$HOME/.9router:/app/data"`: dữ liệu (API key nhà cung cấp, cấu hình) nằm
  NGOÀI container, ở `~/.9router` trên VPS - xoá/tạo lại container không mất
  dữ liệu, và đây cũng là thư mục cần backup.
- `-p 20128:20128`: cổng 9Router - vẫn còn phơi ra máy chủ (không chỉ trong
  Docker network nội bộ) vì zalo-agent gọi vào qua `127.0.0.1:20128`, không
  qua Docker network riêng trong hướng dẫn này.

Kiểm tra container đã chạy: `docker ps` phải thấy dòng `9router`, cổng
`20128->20128`.

### Mở dashboard 9Router lần đầu, đổi mật khẩu, thêm nhà cung cấp LLM thật

Dashboard 9Router chạy ở `http://127.0.0.1:20128/dashboard` - CHỈ nghe ở VPS,
chưa mở ra Tailscale (việc đó làm ở Bước 5 cùng lúc với dashboard zalo-agent).
Muốn mở ngay bây giờ để cấu hình, port-forward tạm qua SSH (chạy lệnh này **ở
máy tính**, không phải trên VPS):

```bash
ssh -L 20128:127.0.0.1:20128 root@<tên-máy-vps>.<tailnet>.ts.net
```

Giữ cửa sổ terminal đó mở, mở trình duyệt vào `http://localhost:20128/dashboard`.

1. Đăng nhập bằng mật khẩu mặc định **`123456`** - **đổi ngay** trong phần cài
   đặt tài khoản, đừng để nguyên.
2. Vào mục Provider, thêm nhà cung cấp LLM thật (OpenAI/Anthropic/Google AI
   Studio/OpenRouter...), dán API key thật của nhà cung cấp đó vào.
3. Tạo 1 API key **của chính 9Router** (khác hẳn key nhà cung cấp vừa nhập) -
   đây là key zalo-agent sẽ dùng để gọi vào 9Router ở Bước 6. Copy lại, dán
   tạm vào đâu đó an toàn.
4. Ghi nhớ tên model muốn dùng (9Router liệt kê sẵn theo nhà cung cấp đã thêm).

Xong việc cấu hình thì đóng cửa sổ SSH port-forward đó lại, không cần giữ mở
liên tục - 9Router vẫn chạy nền bình thường trong Docker.

---

## Bước 4 - Lấy code zalo-agent về VPS

### Cách clone repo PRIVATE mà không phải đổi public/private mỗi lần

Trong lúc trực tiếp làm việc, một cách nhanh là tạm chuyển repo sang public,
`git pull`, rồi chuyển lại private ngay sau đó. Cách đó **tiện cho một người
thao tác trực tiếp nhưng KHÔNG nên dùng khi bàn giao cho khách hàng tự vận
hành** - mỗi lần cập nhật code phải nhớ đổi quyền riêng tư đúng 2 lần, quên
một lần là code lộ công khai. Với khách hàng, dùng **Deploy Key** (SSH key
riêng, chỉ đọc, chỉ dùng cho đúng 1 repo) một lần duy nhất:

1. Trên VPS, tạo cặp key riêng cho việc này (không dùng chung key cá nhân):
   ```bash
   ssh-keygen -t ed25519 -f ~/.ssh/zalo_agent_deploy_key -N ""
   cat ~/.ssh/zalo_agent_deploy_key.pub
   ```
2. Copy nội dung public key in ra, vào GitHub: repo → **Settings → Deploy
   keys → Add deploy key**, dán vào, **không tick "Allow write access"** (chỉ
   cần đọc để `git pull`).
3. Trên VPS, khai cho SSH biết dùng đúng key này khi nói chuyện với GitHub:
   ```bash
   cat >> ~/.ssh/config <<'EOF'
   Host github.com
     IdentityFile ~/.ssh/zalo_agent_deploy_key
     IdentitiesOnly yes
   EOF
   chmod 600 ~/.ssh/config
   ```
4. Clone bằng SSH URL (không phải HTTPS):
   ```bash
   git clone git@github.com:<tên-khách-hàng>/<tên-repo>.git /root/zalo-agent
   cd /root/zalo-agent
   ```

Từ giờ `git pull` trên VPS luôn chạy được, repo giữ nguyên private suốt, không
còn thao tác đổi quyền riêng tư nào nữa ở các lần cập nhật sau (xem Bước 8).

### Cài dependency và cấu hình

```bash
cd /root/zalo-agent
corepack pnpm install
```

Tạo file `.env` từ mẫu production:

```bash
cp .env.production.example .env
```

Mở `.env` bằng `nano .env` (hoặc editor bất kỳ), chỉ **2 dòng bắt buộc phải
điền**, còn lại để nguyên mặc định là chạy được:

```bash
# Sinh khoá mã hoá - BẮT BUỘC, thiếu là bot không khởi động được
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Dán kết quả lệnh trên vào `CREDENTIALS_ENCRYPTION_KEY=` trong `.env`. Đặt luôn
`DASHBOARD_PASSWORD=` (tối thiểu 8 ký tự - đây chỉ là mật khẩu **lần đầu**, đổi
lại trên web ngay sau khi đăng nhập lần đầu ở Bước 7).

> **Backup `CREDENTIALS_ENCRYPTION_KEY` cùng chỗ với backup dữ liệu (Bước 9).
> Mất khoá này = mất khả năng đọc lại mọi cookie Zalo và API key đã lưu, kể cả
> khi còn nguyên file backup database.**

Build giao diện dashboard (bắt buộc, không build thì dashboard hiện bản cũ
hoặc trắng trang):

```bash
corepack pnpm run build:web
```

---

## Bước 5 - Chạy nền bằng systemd (tự khởi động lại khi crash/reboot)

Tạo file service:

```bash
cat > /etc/systemd/system/zalo-agent.service <<'EOF'
[Unit]
Description=Zalo Agent Bot
After=network.target docker.service

[Service]
Type=simple
User=root
WorkingDirectory=/root/zalo-agent
ExecStart=/usr/bin/corepack pnpm start
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now zalo-agent
```

**Vì sao `After=docker.service`**: zalo-agent gọi 9Router lúc chạy, không phải
lúc khởi động, nên về lý thuyết không bắt buộc - nhưng đặt vậy để nếu VPS
reboot, Docker (chứa 9Router) có cơ hội lên trước, tránh vài giây đầu bot gọi
LLM bị từ chối kết nối.

Kiểm tra khởi động sạch:

```bash
systemctl status zalo-agent
journalctl -u zalo-agent -n 30 --no-pager
```

Log sạch không có dòng lỗi màu đỏ là được - lúc này CHƯA có account Zalo nào
đăng nhập nên sẽ không thấy dòng "Listener đã kết nối", việc đó tới Bước 7.

---

## Bước 6 - Mở Dashboard qua Tailscale (không mở port ra internet)

```bash
tailscale serve --bg --https=443 / http://127.0.0.1:3900
```

Xác nhận: `tailscale serve status` phải liệt kê đường dẫn `/` trỏ vào cổng
3900. Từ máy tính (đã cài Tailscale ở Bước 1), mở trình duyệt vào:

```
https://<tên-máy-vps>.<tailnet>.ts.net
```

Đây chính là Dashboard zalo-agent - đăng nhập bằng `DASHBOARD_PASSWORD` vừa đặt
ở Bước 4, **đổi mật khẩu ngay trong trang Cấu hình** sau khi vào được lần đầu.

Muốn mở luôn dashboard 9Router thường trực qua Tailscale (thay vì phải
port-forward tạm mỗi lần như Bước 3) thì thêm:

```bash
tailscale serve --bg --https=20128 / http://127.0.0.1:20128
```

rồi truy cập `https://<tên-máy-vps>.<tailnet>.ts.net:20128/dashboard`.

> **Vì sao không cần Nginx/Caddy/mở port UFW**: Tailscale Serve tự lo phần
> HTTPS + định tuyến trong phạm vi mạng riêng ảo, không có gói tin nào đi ra
> internet công cộng. Đơn giản hơn hẳn cho một khách hàng tự vận hành, đổi lại
> chỉ những ai ở trong cùng tailnet mới mở được - đúng ý muốn ở đây (không
> phải dịch vụ công khai).

---

## Bước 7 - Trỏ zalo-agent vào 9Router + đăng nhập Zalo

### Cấu hình LLM Provider

Trên Dashboard zalo-agent, vào **Cấu hình → Nhà cung cấp LLM**:

| Trường | Giá trị |
|---|---|
| Provider | `openai-compatible` |
| Base URL | `http://127.0.0.1:20128/v1` |
| API Key | key **của 9Router** đã tạo ở Bước 3 (không phải key hãng LLM gốc) |
| Model | tên model đã thấy trong dashboard 9Router (vd `cc/claude-opus-4-7`) |

Bấm nút "Test" ngay trên trang - trả lời được nghĩa là đường nối
zalo-agent → 9Router → hãng LLM thật đã thông suốt.

**Vì sao Base URL là `127.0.0.1` chứ không phải domain Tailscale**: zalo-agent
và 9Router chạy CÙNG một VPS, gọi qua localhost nhanh hơn và không cần đi vòng
qua mạng Tailscale cho một cuộc gọi nội bộ.

### Đăng nhập tài khoản Zalo (bắt buộc làm trên Dashboard, không dùng lệnh CLI)

Repo có sẵn lệnh `pnpm zalo-login <account-id>` để đăng nhập QR, nhưng lệnh đó
**tự mở ảnh QR bằng trình xem ảnh của hệ điều hành** - VPS không có màn hình
nên lệnh này vô dụng ở đây (ảnh QR ghi ra file nhưng không ai xem được). Dùng
đúng đường Dashboard đã có sẵn cho ca này:

1. Vào mục **Accounts** → **Thêm account**.
2. Bấm nút đăng nhập QR - mã QR hiện thẳng trên trình duyệt (đang mở qua
   Tailscale từ máy tính).
3. Mở app Zalo trên điện thoại (dùng đúng **tài khoản Zalo PHỤ** đã chuẩn bị,
   xem mục an toàn bên dưới) → quét mã.
4. Đăng nhập xong, gán **Agent** (persona/model/tool) cho account vừa tạo ở
   mục Accounts.

---

## Bước 8 - Kiểm tra hoạt động

- Nhắn thử 1 tin từ điện thoại khác tới đúng tài khoản Zalo bot vừa đăng nhập.
- Theo dõi log thời gian thực: `journalctl -u zalo-agent -f`
- Các dòng CẦN thấy khi khởi động sạch (khớp với `account_manager`/
  `zalo-client`/`listener` trong log):
  - `"Đăng nhập bằng cookie đã lưu thành công"`
  - `"Account sẵn sàng"`
  - `"Listener đã kết nối"`

---

## Cập nhật code (quy trình lặp lại mỗi lần có bản mới)

Đúng thứ tự đã dùng để không có lần nào làm gián đoạn người dùng đang chat:

**Trên máy phát triển** (không phải VPS):
```bash
pnpm test && pnpm typecheck     # xanh hết mới đi tiếp
git add -A && git commit -m "..."
git push origin main
```

**Trên VPS** (SSH vào, đúng thứ tự, đừng bỏ bước kiểm tra phụ thuộc):
```bash
cd /root/zalo-agent

# 1. Kiểm có đổi dependency không TRƯỚC khi pull - biết trước để chạy install nếu cần
git fetch origin
git diff --stat HEAD origin/main -- package.json pnpm-lock.yaml

# 2. Kéo code mới (--ff-only: có xung đột thì DỪNG lại báo lỗi, không tự merge bừa)
git pull --ff-only origin main

# 3. CHỈ chạy nếu bước 1 báo có đổi package.json/pnpm-lock.yaml
corepack pnpm install

# 4. CHỈ chạy nếu bản cập nhật có đổi code trong thư mục web/ (dashboard)
corepack pnpm run build:web

# 5. Khởi động lại, đợi rồi xác nhận khởi động sạch
systemctl restart zalo-agent
sleep 8
systemctl is-active zalo-agent
journalctl -u zalo-agent -n 20 --no-pager
```

**Vì sao kiểm `package.json`/`pnpm-lock.yaml` riêng trước khi quyết định có
`pnpm install` hay không**: `pnpm install` không cần thiết mỗi lần (chạy thừa
vẫn an toàn nhưng tốn thời gian) - chỉ thật sự bắt buộc khi bản cập nhật có
thêm/bớt dependency. Bỏ qua bước kiểm tra và luôn chạy install mỗi lần cũng
không sai, chỉ là chậm hơn không cần thiết trên VPS yếu.

---

## Vận hành hằng ngày

| Việc | Lệnh |
|---|---|
| Xem log gần nhất | `journalctl -u zalo-agent -n 100 --no-pager` |
| Theo dõi log trực tiếp | `journalctl -u zalo-agent -f` |
| Khởi động lại | `systemctl restart zalo-agent` |
| Dừng hẳn | `systemctl stop zalo-agent` |
| Xem trạng thái | `systemctl status zalo-agent` |
| Log của 9Router | `docker logs -f 9router` |
| Khởi động lại 9Router | `docker restart 9router` |

### Backup

Sao lưu định kỳ 2 thứ, **cùng lúc, cùng nơi lưu** (thiếu 1 trong 2 là bản
backup còn lại vô dụng):

1. Thư mục dữ liệu zalo-agent: mặc định `DATA_DIR=./data` (tức
   `/root/zalo-agent/data`) - chứa toàn bộ lịch sử chat, cookie Zalo đã mã
   hoá, cấu hình agent. Khuyến nghị đổi `DATA_DIR` trong `.env` ra một thư mục
   NGOÀI mã nguồn (vd `/var/lib/zalo-agent`) để lần sau `git pull`/xoá thư mục
   code không đụng vào dữ liệu.
2. Giá trị `CREDENTIALS_ENCRYPTION_KEY` trong `.env` - không có nó, dữ liệu
   backup ở mục 1 không giải mã lại được.

3. Dữ liệu 9Router: thư mục `~/.9router` trên VPS (chứa API key nhà cung cấp
   đã nhập, cấu hình routing).

### Quên mật khẩu Dashboard

Mật khẩu đặt trên web (sau khi đổi ở Bước 6) được lưu trong database, GHI ĐÈ
lên giá trị `DASHBOARD_PASSWORD` trong `.env`. Quên mật khẩu thì xoá đúng 1
dòng trong DB để quay về giá trị trong `.env` (đổi lại giá trị trong `.env`
trước nếu cần), rồi khởi động lại:

```bash
systemctl stop zalo-agent
cd /root/zalo-agent
node -e "
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('./data/zalo-agent.db');
db.prepare(\"DELETE FROM runtime_settings WHERE key='dashboard_password'\").run();
console.log('Đã xoá - mật khẩu quay về giá trị trong .env');
"
systemctl start zalo-agent
```

Đây là đường khôi phục có chủ đích (comment ngay trong code xác nhận điều
này), không phải lỗ hổng - ai đã sửa được file database trên đĩa thì đã đọc
được toàn bộ lịch sử chat nằm ngay trong đó rồi, không còn gì để giấu thêm ở
mỗi mật khẩu dashboard.

---

## Lưu ý an toàn - đọc kỹ trước khi bàn giao cho khách hàng

- **Chỉ dùng tài khoản Zalo PHỤ, không bao giờ dùng tài khoản chính.** Thư
  viện kết nối Zalo dùng ở đây (`zca-js`) là API không chính thức - Zalo có
  thể khoá tài khoản bất cứ lúc nào vì lý do này. Dặn khách hàng chuẩn bị SIM
  phụ trước khi bắt đầu.
- **Không bao giờ chạy `pnpm dev`/`pnpm start` trên máy tính cá nhân trong
  lúc VPS đang phục vụ người dùng thật**, kể cả để "xem thử giao diện" -
  nếu thư mục `data/` trên máy tính từng đăng nhập CÙNG tài khoản Zalo với
  VPS, cả hai bên sẽ tự đá kết nối (listener) của nhau liên tục. Muốn xem
  giao diện dashboard trên máy tính thì chỉ chạy `pnpm dev:web` (chỉ chạy
  phần giao diện, không đụng gì tới Zalo).
- **1 tài khoản Zalo chỉ đăng nhập được 1 nơi tại 1 thời điểm** - mở Zalo Web
  trên trình duyệt trong lúc bot đang chạy cũng gây hiện tượng đá qua đá lại y
  hệt trên.
- Deploy Key ở Bước 4 chỉ cấp quyền ĐỌC (không tick "Allow write access") -
  VPS bị xâm nhập cũng không dùng key đó đẩy code lạ ngược lên GitHub được.
- Đổi mật khẩu mặc định `123456` của 9Router VÀ mật khẩu dashboard zalo-agent
  ngay trong lần đầu, đừng để nguyên giá trị khởi tạo.

---

## Phụ lục - Bảng biến môi trường bắt buộc/quan trọng (`.env`)

| Biến | Bắt buộc? | Ghi chú |
|---|---|---|
| `CREDENTIALS_ENCRYPTION_KEY` | **Bắt buộc** | 64 ký tự hex, sinh bằng lệnh ở Bước 4. Đổi khoá này = mất toàn bộ session Zalo + API key đã lưu. |
| `DASHBOARD_PASSWORD` | Bắt buộc lần đầu | Tối thiểu 8 ký tự. Không đặt = dashboard tắt hẳn, không còn đường nhập cấu hình. Đổi lại trên web sau khi vào lần đầu. |
| `DATA_DIR` | Không (có mặc định) | Mặc định `./data`. Nên đổi ra ngoài thư mục code trên production, xem mục Backup. |
| `DASHBOARD_PORT` | Không (mặc định `3900`) | Chỉ nghe ở `127.0.0.1`, không tự phơi ra internet. |
| `DASHBOARD_BEHIND_PROXY` | Không (mặc định `false`) | Đặt `true` nếu đứng sau Nginx/Caddy có HTTPS thật; qua Tailscale Serve như hướng dẫn này để `false` vẫn hoạt động bình thường. |
| `LOG_LEVEL` / `LOG_FILE_ENABLED` / `LOG_FILE_KEEP_DAYS` | Không | Mặc định `info` / `true` / `14` ngày là hợp lý cho hầu hết trường hợp. |

**Mọi cấu hình LLM (provider, model, API key) KHÔNG nằm trong `.env`** - nhập
hết trên Dashboard (mục Cấu hình) sau khi bot đã chạy, xem Bước 7. Giá trị
trên dashboard luôn thắng giá trị trong `.env`.

## Phụ lục - Lệnh tham khảo nhanh

```bash
# Trạng thái & log
systemctl status zalo-agent
journalctl -u zalo-agent -f
docker logs -f 9router

# Khởi động lại
systemctl restart zalo-agent
docker restart 9router

# Cập nhật code (xem quy trình đầy đủ ở mục "Cập nhật code" phía trên)
cd /root/zalo-agent && git pull --ff-only origin main && systemctl restart zalo-agent
```
