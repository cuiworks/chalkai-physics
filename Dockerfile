FROM node:24-bookworm-slim AS build
WORKDIR /build
COPY . .
RUN node scripts/start.mjs --build && node scripts/package.mjs --reuse-web --container \
    && mv dist/chalkai-physics-linux-* /local-app

FROM node:24-bookworm-slim
WORKDIR /app
COPY --from=build --chown=node:node /local-app/ ./
RUN mkdir -p /app/data && chown node:node /app/data
ENV PT_CONTAINER=1 PT_WEB_DIR=/app/apps/web/local-web SERVER_PORT=3000 LOG_LEVEL=warn
USER node
EXPOSE 3000
CMD ["node", "apps/server/src/index.mjs"]
