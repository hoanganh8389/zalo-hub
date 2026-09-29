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
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/web/dist ./web/dist
# Persistent data (SQLite, encrypted Zalo cookies, media, logs). A named volume mounted here inherits this ownership.
RUN mkdir -p /data && chown node:node /data
ENV DATA_DIR=/data
USER node
# The dashboard listens on 127.0.0.1 only (hard-coded), so the compose file uses host networking.
EXPOSE 3900
CMD ["node", "dist/src/index.js"]
