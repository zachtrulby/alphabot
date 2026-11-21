# syntax=docker/dockerfile:1
# Full monorepo image: Next.js web + BullMQ worker (override CMD in compose).
ARG NODE_VERSION=22

FROM node:${NODE_VERSION}-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS builder
# Prisma generate does not need a live database
ENV DATABASE_URL="postgresql://alphabot:alphabot@127.0.0.1:5432/alphabot"
ENV NEXT_TELEMETRY_DISABLED=1
COPY . .
RUN npm install \
  && npm run db:generate \
  && npm run build

FROM base AS runner
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=builder /app /app
RUN chmod +x /app/docker/entrypoint-web.sh /app/docker/entrypoint-worker.sh \
  && chown -R node:node /app
USER node
EXPOSE 3000
CMD ["/app/docker/entrypoint-web.sh"]
