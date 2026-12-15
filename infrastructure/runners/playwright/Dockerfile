# Sandbox image for uploaded Playwright projects. Contains browsers + the dependency allowlist only.
FROM mcr.microsoft.com/playwright:v1.66.0-noble
ENV NODE_ENV=production PLAYWRIGHT_BROWSERS_PATH=/ms-playwright CI=1 FORCE_COLOR=0 NPM_CONFIG_UPDATE_NOTIFIER=false
WORKDIR /opt/runner
COPY package.json ./
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY testhub-reporter.cjs with-xvfb.sh ./
# Uploaded code runs as the unprivileged image user; the root filesystem is mounted read-only at runtime.
USER pwuser
WORKDIR /work
