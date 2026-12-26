FROM ghcr.io/astral-sh/uv:python3.14-trixie-slim

WORKDIR /app
COPY pyproject.toml uv.lock ./
COPY app ./app
RUN uv sync --locked --no-dev \
    && mkdir -p /tmp/uv-cache \
    && chmod 1777 /tmp/uv-cache

ENV UV_CACHE_DIR=/tmp/uv-cache
EXPOSE 8000
USER 10001:10001
CMD ["uv", "run", "--no-sync", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
