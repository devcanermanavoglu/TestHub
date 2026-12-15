FROM node:22-alpine AS build
WORKDIR /app
COPY infrastructure/runners/controller/package.json infrastructure/runners/controller/tsconfig.json ./
COPY tsconfig.base.json /tsconfig.base.json
RUN sed -i 's#../../../tsconfig.base.json#/tsconfig.base.json#' tsconfig.json && npm install --no-audit --no-fund typescript@5.9.3 @types/node@22.19.1
COPY infrastructure/runners/controller/src ./src
RUN npx tsc -p tsconfig.json

FROM node:22-alpine
RUN apk add --no-cache docker-cli
WORKDIR /app
COPY --from=build /app/dist ./dist
ENV NODE_ENV=production
# Needs the Docker socket (root) to start sandboxes. The egress proxy uses the same image with: node dist/egress-proxy.js (as USER node).
CMD ["node", "dist/main.js"]
