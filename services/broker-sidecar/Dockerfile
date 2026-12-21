FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    SIDECAR_TOKEN_DIR=/tmp/alphabot-tokens \
    SIDECAR_LOG_DIR=/tmp/alphabot-logs
WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app
# Pin uid 1000 to match compose tmpfs mounts. Keep /app root-owned (least privilege);
# tokens and Webull SDK logs go under /tmp paths owned by sidecar.
RUN useradd --uid 1000 --user-group --create-home sidecar \
    && mkdir -p /tmp/alphabot-tokens /tmp/alphabot-logs \
    && chown sidecar:sidecar /tmp/alphabot-tokens /tmp/alphabot-logs
USER sidecar

EXPOSE 8090
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8090", "--workers", "1"]
