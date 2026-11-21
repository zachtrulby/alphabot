#!/bin/sh
set -e
cd /app
echo "[entrypoint-web] Applying Prisma schema to Postgres..."
npx prisma db push --schema=packages/db/prisma/schema.prisma
echo "[entrypoint-web] Starting Next.js..."
exec npm run start -w web
