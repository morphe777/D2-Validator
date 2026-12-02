# syntax=docker/dockerfile:1
#
# d2-validator-mcp — multi-stage, multi-arch (linux/amd64, linux/arm64).
# The app is pure JS + WASM (no native modules): the same Dockerfile builds on
# both architectures. (No $BUILDPLATFORM trick, so it also works with the legacy
# builder used when buildx is absent, e.g. Portainer on a plain Docker host.)
#
#   docker build -t d2-validator-mcp:local .
#   docker buildx build --platform linux/amd64,linux/arm64 -t <registry>/d2-validator-mcp:<tag> --push .

ARG NODE_VERSION=24

# --- build: compile TypeScript ---
FROM node:${NODE_VERSION}-alpine AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc tsconfig.json ./
RUN npm ci --ignore-scripts
COPY src ./src
RUN npm run build

# --- deps: production dependencies only ---
FROM node:${NODE_VERSION}-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

# --- runtime ---
FROM node:${NODE_VERSION}-alpine
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0
WORKDIR /app
COPY --from=deps --chown=root:root /app/node_modules ./node_modules
COPY --from=build --chown=root:root /app/dist ./dist
COPY --chown=root:root package.json ./
# Files stay owned by root and read-only for the runtime user.
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/health" || exit 1
# Node permission model: read-only access to /app, no fs writes, no child processes.
# --allow-worker is required: the D2 WASM engine runs in a worker thread.
CMD ["node", "--permission", "--allow-fs-read=/app", "--allow-worker", "dist/index.js"]
