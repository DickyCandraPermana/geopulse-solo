FROM node:22-alpine AS frontend-builder
WORKDIR /app/frontend
RUN npm install -g pnpm@10.33.0
COPY frontend/package.json frontend/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY frontend/ ./
ARG VITE_GOOGLE_CLIENT_ID=""
ENV VITE_GOOGLE_CLIENT_ID=${VITE_GOOGLE_CLIENT_ID}
ARG VITE_ENABLED_CATEGORIES="coffee_shop"
ENV VITE_ENABLED_CATEGORIES=${VITE_ENABLED_CATEGORIES}
ENV NODE_OPTIONS="--max-old-space-size=1024"
RUN pnpm run build

FROM python:3.12-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

COPY requirements-prod.txt ./
RUN pip install --no-cache-dir -r requirements-prod.txt

COPY alembic.ini ./
COPY alembic/ ./alembic/
COPY backend/ ./backend/
COPY pipelines/ ./pipelines/
COPY data/processed/geopulse_solo.duckdb ./data/processed/geopulse_solo.duckdb
COPY --from=frontend-builder /app/frontend/dist ./frontend/dist

EXPOSE 8000
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn backend.main:app --host 0.0.0.0 --port 8000 --workers 1"]
