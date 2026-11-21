#!/bin/sh
set -e
cd /app
echo "[entrypoint-worker] Starting BullMQ workers..."
exec node apps/worker/dist/index.js
