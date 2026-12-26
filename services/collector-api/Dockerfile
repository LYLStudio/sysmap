FROM ghcr.io/astral-sh/uv:python3.14-trixie-slim

WORKDIR /app
COPY pyproject.toml uv.lock ./
COPY app ./app
RUN uv sync --locked --no-dev

EXPOSE 8000
CMD ["uv", "run", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000"]
