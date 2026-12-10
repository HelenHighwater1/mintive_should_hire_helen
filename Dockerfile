# Production image for Fly.io. Secrets come from Fly secrets at runtime, never from the build.
FROM node:26-slim AS build
WORKDIR /app
RUN npm install -g pnpm@12.0.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY tsconfig.json vite.config.ts ./
COPY src ./src
RUN pnpm typecheck && pnpm build

FROM node:26-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY src ./src
COPY data/jira ./data/jira
COPY data/github ./data/github
COPY data/replays ./data/replays
COPY policy ./policy
EXPOSE 8080
# Fly mounts the volume at /data owned by root. Hand it to the unprivileged node user, then drop
# root before starting the server.
CMD ["sh", "-c", "mkdir -p /data && chown node:node /data && exec setpriv --reuid=node --regid=node --init-groups node_modules/.bin/tsx src/server/index.ts"]
