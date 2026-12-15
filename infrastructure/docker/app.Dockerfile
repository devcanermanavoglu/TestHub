# Multi-target image for the TestHub Node services (api, worker, demo) and the web bundle.
FROM node:22-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/* \
 && npm install -g pnpm@10.34.10
WORKDIR /app

FROM base AS build
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY apps/demo/package.json apps/demo/
COPY packages/database/package.json packages/database/
COPY packages/shared-types/package.json packages/shared-types/
COPY packages/shared-config/package.json packages/shared-config/
COPY packages/ui/package.json packages/ui/
COPY infrastructure/runners/controller/package.json infrastructure/runners/controller/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @testhub/shared-types build && pnpm --filter @testhub/shared-config build \
 && pnpm --filter @testhub/database build && pnpm --filter @testhub/api build && pnpm --filter @testhub/worker build \
 && pnpm --filter @testhub/web build

FROM base AS node-runtime
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app /app
RUN mkdir -p /data/storage /workspaces && chown -R node:node /data /workspaces
USER node

FROM node-runtime AS api
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --retries=10 CMD node -e "fetch('http://127.0.0.1:3000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["sh", "-c", "pnpm --filter @testhub/database run migrate:deploy && if [ \"$SEED_ON_START\" = \"true\" ]; then pnpm --filter @testhub/database run seed; fi && node apps/api/dist/main.js"]

FROM node-runtime AS worker
CMD ["/usr/local/bin/node", "apps/worker/dist/main.js"]

FROM node:22-alpine AS demo
WORKDIR /app
COPY apps/demo/server.js apps/demo/openapi.js ./
USER node
EXPOSE 4000
CMD ["node", "server.js"]

FROM nginx:1.27-alpine AS web
COPY infrastructure/docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 80
