FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 SIDECAR_TOKEN_DIR=/tmp/alphabot-tokens
WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app
RUN useradd --create-home sidecar && mkdir -p /tmp/alphabot-tokens && chown sidecar /tmp/alphabot-tokens
USER sidecar

EXPOSE 8090
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8090", "--workers", "1"]
