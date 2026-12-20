# Wayfinder for Cloud Run: the built front end served by the FastAPI backend.
FROM node:22-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
# The user guide is built into the front end (Help).
COPY docs/user-guide /docs/user-guide
COPY docs/images /docs/images
RUN npm run build

FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PORT=8080 \
    WAYFINDER_STATIC_DIR=/app/static
WORKDIR /app
COPY backend/pyproject.toml backend/pyproject.toml
COPY backend/wayfinder backend/wayfinder
RUN pip install "./backend[postgres,llm]"
COPY --from=web /web/dist /app/static
RUN useradd --uid 10001 --no-create-home wayfinder
USER wayfinder
CMD exec uvicorn wayfinder.api:app --host 0.0.0.0 --port "$PORT" \
    --proxy-headers --forwarded-allow-ips="*"
