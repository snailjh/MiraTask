# The page is the same for every platform: build it once, natively.
FROM --platform=$BUILDPLATFORM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:26-alpine
LABEL org.opencontainers.image.title="Mira Task" \
      org.opencontainers.image.description="A self-hosted task board for small teams, with a local AI" \
      org.opencontainers.image.licenses="AGPL-3.0-only" \
      org.opencontainers.image.source="https://github.com/snailjh/MiraTask"
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data HOST=0.0.0.0 MIRA_INSTALL=docker
COPY package.json package-lock.json LICENSE ./
RUN npm ci --omit=dev && mkdir /data && chown node:node /data
COPY server ./server
COPY shared ./shared
COPY --from=build /app/dist ./dist
# What each version brings, which goes up as a notice once it runs, where the 슈퍼관리자 wants that.
COPY CHANGELOG.md ./
COPY docs/changelog ./docs/changelog
# The manual, which the server writes to a board of its own (server/manual.ts).
COPY docs/manual ./docs/manual
USER node
VOLUME /data
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-4000}/api/health" > /dev/null || exit 1
CMD ["node", "server/index.ts"]
