# zalo-hub (Libe-Zalo fork) — production image. Build context = this directory.
# Compiles TypeScript (tsconfig.build.json) and the dashboard UI (web/dist), then runs plain `node`.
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

FROM node:22-bookworm-slim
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
# R-BIZ-CENTRAL-BRAIN R-BCB-6/7: authorship notice + upstream MIT notices ship with every image
COPY LICENSE NOTICE.md ./
# Persistent data (SQLite, encrypted Zalo cookies, media, logs). A named volume mounted here inherits this ownership.
RUN mkdir -p /data && chown node:node /data
ENV DATA_DIR=/data
USER node
# The dashboard listens on 127.0.0.1 only (hard-coded), so the compose file uses host networking.
EXPOSE 3900
CMD ["node", "dist/src/index.js"]
