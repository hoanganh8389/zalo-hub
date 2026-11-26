# zalo-hub (Libe-Zalo fork) — production image. Build context = this directory.
# Compiles TypeScript (tsconfig.build.json) and the dashboard UI (web/dist), then runs plain `node`.

# [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z11 — binary Facebook cá nhân (tiến trình con, JSON-RPC stdio), dựng từ repo công khai
# bizcity-fb-bridge (AGPL-3.0, Q017-3) ghim đúng commit; repo đó ghim tiếp fbchat-v2 + mautrix-meta. Mã Cell không liên kết mã AGPL.
# Chỉ chạy khi FB_PERSONAL_ENABLED=true (mặc định tắt). Đổi FB_BRIDGE_SHA chỉ sau khi spike S1–S7 PASS với bản mới.
FROM golang:1.26-bookworm AS fbbridge
ARG FB_BRIDGE_REPO=https://github.com/hoanganh8389/bizcity-fb-bridge.git
ARG FB_BRIDGE_SHA=31753589bc0cc8c4acf7773c8fd8ef66854efe3f
ARG FBCHAT_REPO=https://github.com/m008v/fbchat-v2.git
ARG FBCHAT_SHA=ec26e54c550d99aab31c666e5e2865794527bdf2
ARG META_SHA=cea2e38c9107be591bcd1b7a6562ccc72400ce23
# fbchat-login dựng trên mautrix-meta MỚI HƠN (bản cea2e38 vỡ ở bước điền mã email khi chạy thật 2026-11-24; sửa ở upstream 2d88a3bcd).
# Bridge nhận / gửi tin giữ bản fbchat-v2 đã thử; hai binary chỉ trao nhau cookie. Xem Dockerfile của bizcity-fb-bridge.
ARG META_REPO=https://github.com/mautrix/meta.git
ARG META_LOGIN_SHA=6dbec4640d7e5a5c802ad1ea71410d4c0e4e586f
ENV GOTOOLCHAIN=auto CGO_ENABLED=0
RUN git clone --quiet "$FB_BRIDGE_REPO" /fbb && git -C /fbb checkout --quiet "$FB_BRIDGE_SHA" \
 && git clone --quiet "$FBCHAT_REPO" /src && git -C /src checkout --quiet "$FBCHAT_SHA" \
 && git -C /src submodule update --init --quiet bridge-e2ee/meta \
 && test "$(git -C /src/bridge-e2ee/meta rev-parse HEAD)" = "$META_SHA" \
 && git clone --quiet "$META_REPO" /meta-login && git -C /meta-login checkout --quiet "$META_LOGIN_SHA" \
 && mkdir -p /meta-login/cmd && cp -r /fbb/login /meta-login/cmd/fbchat-login \
 && cd /src && for p in /fbb/patches/*.patch; do git apply --verbose "$p"; done
# ↑ bản vá của bizcity-fb-bridge lên bridge fbchat-v2 (0001: deviceData "new" — nick mới tạo thiết bị E2EE trong bộ nhớ, không ghi file trần)
WORKDIR /src/bridge-e2ee
RUN go build -mod=mod -trimpath -ldflags "-s -w" -o /out/fbchat-bridge-e2ee .
WORKDIR /meta-login
RUN go build -mod=mod -trimpath -ldflags "-s -w" -o /out/fbchat-login ./cmd/fbchat-login \
 && printf 'bizcity-fb-bridge %s\nfbchat-v2 %s\nmautrix-meta (bridge) %s\nmautrix-meta (login) %s\n' "$FB_BRIDGE_SHA" "$FBCHAT_SHA" "$META_SHA" "$META_LOGIN_SHA" > /out/VERSIONS.txt

FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN corepack enable
# Lockfile + pnpm settings first so the dependency layer is cached across source edits.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY scripts ./scripts
# scripts/*.ts import ../contracts/* (checksum, mock-hub/cell/wp) - tsc build đọc cả thư mục này
COPY contracts ./contracts
COPY web ./web
# tsc emits dist/src/index.js (rootDir "."); the UI goes to web/dist, which the dashboard finds by itself.
RUN pnpm run build && pnpm run build:web
# Keep only production dependencies for the runtime layer.
RUN pnpm prune --prod

# [2026-11-26 10:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 W4b — target `connector`: máy kết nối gọn cho Open CRM Tự cài (docker build --target connector). CHỈ mã kênh (src/connector/*, chứng minh bằng
# connector-graph.test.ts): không ffmpeg / LibreOffice / giao diện quản trị / trợ lý. Đặt TRƯỚC giai đoạn cuối (cell) để `docker build` mặc định vẫn ra ảnh Cell như cũ.
FROM node:22-bookworm-slim AS connector
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data
# ca-certificates: binary Go của Facebook gọi HTTPS trực tiếp (xem giai đoạn cell)
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=fbbridge /out/ /app/bin/
COPY LICENSE NOTICE.md ./
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3901
CMD ["node", "dist/src/connector/main.js"]

FROM node:22-bookworm-slim AS cell
WORKDIR /app
ENV NODE_ENV=production
# ffmpeg: voice Zalo là AAC thô (ADTS) mà Whisper/OpenAI từ chối theo nội dung - src/voice/convert-audio-for-stt.ts bọc/chuyển sang m4a/wav.
# Đặt TRƯỚC các COPY mã nguồn để layer này được cache qua các lần sửa code.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
# [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B20 / S140-O3 (D140-19) — LibreOffice headless để đổi .doc/.xls/.ppt/.rtf cũ sang docx/xlsx/pptx
# (src/documents/legacy-office.ts gọi `soffice --headless --convert-to`). Bản *-nogui là nhỏ nhất (không X11/GTK, không Java, không gói gợi ý);
# chỉ đổi định dạng, không dựng trang ⇒ fonts-dejavu-core (có đủ dấu tiếng Việt) là đủ. Ước tính ảnh nặng thêm ~350–450 MB (giải nén),
# ~120–160 MB khi kéo về. Layer riêng sau ffmpeg ⇒ layer ffmpeg vẫn được cache. Kiểm đĩa VPS trước khi build (S140-O3).
RUN apt-get update && apt-get install -y --no-install-recommends libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui fonts-dejavu-core \
  && rm -rf /var/lib/apt/lists/* /usr/share/doc/* /usr/share/man/*
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/web/dist ./web/dist
# Contract self-check (src/contracts/catalog-selfcheck.ts) reads this fixture at runtime: tsc emits no JSON, and checksum.ts
# resolves it next to itself (dist/contracts/fixtures/catalog)
COPY --from=build /app/contracts/fixtures/catalog ./dist/contracts/fixtures/catalog
# [2026-10-17 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2 — found live: src/executors/executor-registry.ts reads the executor registry from dist/contracts/executors at run time;
# without this line the image loads 0 executors (readiness, per-person executor list, skill checker all see an empty registry)
COPY --from=build /app/contracts/executors ./dist/contracts/executors
# PHASE-017 Z11 — binary Go gọi thẳng HTTPS của Facebook: cần kho chứng chỉ gốc của hệ thống (node:*-slim không có ⇒ x509 "unknown authority",
# bắt được khi chạy thử bước đăng nhập trong image 2026-11-24). Node không cần (mang sẵn kho riêng) nên trước đây Zalo không gặp.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
# PHASE-017 Z11 — FB_BRIDGE_BIN / FB_LOGIN_BIN mặc định trỏ vào đây (src/config/env.ts); VERSIONS.txt ghi SHA đã ghim
COPY --from=fbbridge /out/ /app/bin/
# R-BIZ-CENTRAL-BRAIN R-BCB-6/7: authorship notice + upstream MIT notices ship with every image
COPY LICENSE NOTICE.md ./
# Persistent data (SQLite, encrypted Zalo cookies, media, logs). A named volume mounted here inherits this ownership.
RUN mkdir -p /data && chown node:node /data
ENV DATA_DIR=/data
USER node
# The dashboard listens on 127.0.0.1 only (hard-coded), so the compose file uses host networking.
EXPOSE 3900
CMD ["node", "dist/src/index.js"]
