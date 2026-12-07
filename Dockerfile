# One image: builds the web app, then serves UI + API from FastAPI. Used by Render (see render.yaml).
FROM node:20-slim AS web
WORKDIR /app/apps/web
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci
COPY apps/web/ ./
RUN npm run build

FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 PS03_REPO_ROOT=/app PS03_SCAN_WORKERS=1 PS03_PANELPILOT_MODEL=/app/models/panelpilot-yolo11m.onnx
# libs the OpenCV / ONNX wheels need at runtime
RUN apt-get update && apt-get install -y --no-install-recommends libglib2.0-0 libgl1 libgomp1 && rm -rf /var/lib/apt/lists/*
WORKDIR /app/services/inspection
COPY services/inspection/requirements.txt ./
RUN pip install -r requirements.txt
# Pin and verify the advisory damage detector at build time, outside the ephemeral data store.
COPY infra/download_damage_model.py /tmp/download_damage_model.py
RUN pip install ultralytics && python /tmp/download_damage_model.py --output /app/models/panelpilot-yolo11m.onnx
COPY configs /app/configs
COPY services/inspection/app ./app
COPY --from=web /app/apps/web/dist /app/apps/web/dist
EXPOSE 10000
# Render sets $PORT. Data lives under PS03_DATA_DIR (a persistent disk on Render).
CMD ["sh", "-c", "exec python -m uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-10000} --proxy-headers --forwarded-allow-ips='*'"]
