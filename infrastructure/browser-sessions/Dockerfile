FROM mcr.microsoft.com/playwright:v1.66.0-noble
WORKDIR /opt/recorder
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund playwright@1.66.0
COPY server.cjs capture.js ./
USER pwuser
CMD ["node", "server.cjs"]
