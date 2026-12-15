# Sandbox image for Postman collections (Newman). Postman scripts run inside newman's own sandbox, inside this container.
FROM node:22-alpine
ENV NODE_ENV=production NO_COLOR=1 NPM_CONFIG_UPDATE_NOTIFIER=false
WORKDIR /opt/runner
COPY package.json ./
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY run-newman.cjs ./
USER node
WORKDIR /work
