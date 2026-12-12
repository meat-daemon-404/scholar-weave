# Reproducible local Pages runtime with the same Functions and assets.
FROM node:24-bookworm-slim
RUN npm install -g pnpm@11.7.0
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
COPY scripts ./scripts
RUN pnpm install --frozen-lockfile && pnpm build && chown -R node:node /app
ENV WRANGLER_SEND_METRICS=false
USER node
WORKDIR /app/apps/web
EXPOSE 8080
CMD ["../../node_modules/.bin/wrangler","pages","dev","dist","--ip","0.0.0.0","--port","8080"]
