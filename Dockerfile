# Image for the AI service (ai-service/). Deploy from the repo root: see docs/SETUP.md.
FROM node:24-slim
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/package.json
COPY ai-service/package.json ai-service/package.json
RUN npm ci --omit=dev --workspace ai-service --include-workspace-root=false --no-audit --no-fund
COPY shared/src shared/src
COPY ai-service/src ai-service/src
ENV NODE_ENV=production NODE_NO_WARNINGS=1
USER node
CMD ["node", "ai-service/src/server.ts"]
