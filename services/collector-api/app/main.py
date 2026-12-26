import argparse
import socket
import sys
from pathlib import Path

import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api.routes import router
from app.model.topology import ErrorCode, ErrorResponse
from app.snapshots.store import SnapshotStore

app = FastAPI(
    title="SysMap Collector API",
    description="Read-only local Linux process and network topology discovery.",
    version="0.1.0",
    docs_url=None,
    redoc_url=None,
    openapi_url="/api/openapi.json",
)
app.state.snapshot_store = SnapshotStore()
app.include_router(router)


def mount_web_ui(application: FastAPI, web_root: Path) -> None:
    root = web_root.resolve()
    index_file = root / "index.html"
    assets_dir = root / "assets"
    if not index_file.is_file() or not assets_dir.is_dir():
        return

    application.mount("/assets", StaticFiles(directory=assets_dir), name="web-assets")

    @application.get("/", include_in_schema=False)
    def serve_index() -> FileResponse:
        return FileResponse(index_file)

    @application.get("/{path:path}", include_in_schema=False)
    def serve_web_route(path: str) -> FileResponse:
        if path == "api" or path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API route not found")
        requested_file = (root / path).resolve()
        if root not in requested_file.parents:
            raise HTTPException(status_code=404, detail="File not found")
        if requested_file.is_file():
            return FileResponse(requested_file)
        return FileResponse(index_file)


_bundle_root = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parents[1]))
mount_web_ui(
    app,
    _bundle_root / "web" if getattr(sys, "frozen", False)
    else Path(__file__).resolve().parent / "web",
)


def _error(code: ErrorCode, message: str, details: object | None = None) -> dict:
    return ErrorResponse(
        error={"code": code, "message": message, "details": details}
    ).model_dump()


@app.exception_handler(RequestValidationError)
async def validation_error_handler(
    request: Request, exc: RequestValidationError
) -> JSONResponse:
    details = [
        {"field": ".".join(str(part) for part in error["loc"]), "message": error["msg"]}
        for error in exc.errors()
    ]
    return JSONResponse(
        status_code=422,
        content=_error(ErrorCode.VALIDATION_ERROR, "Request validation failed", details),
    )


@app.exception_handler(StarletteHTTPException)
async def http_error_handler(
    request: Request, exc: StarletteHTTPException
) -> JSONResponse:
    if exc.status_code == 404:
        code = ErrorCode.NOT_FOUND
    elif exc.status_code == 400:
        code = ErrorCode.BAD_REQUEST
    elif exc.status_code == 422:
        code = ErrorCode.VALIDATION_ERROR
    elif exc.status_code == 401:
        code = ErrorCode.UNAUTHORIZED
    elif exc.status_code == 403:
        code = ErrorCode.FORBIDDEN
    elif exc.status_code == 409:
        code = ErrorCode.CONFLICT
    else:
        code = ErrorCode.INTERNAL_ERROR
    message = exc.detail if isinstance(exc.detail, str) else "Request failed"
    return JSONResponse(
        status_code=exc.status_code,
        content=_error(code, message),
        headers=exc.headers,
    )


@app.exception_handler(Exception)
async def unexpected_error_handler(request: Request, exc: Exception) -> JSONResponse:
    return JSONResponse(
        status_code=500,
        content=_error(ErrorCode.INTERNAL_ERROR, "An internal error occurred"),
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the local SysMap process explorer.")
    parser.add_argument("--port", type=int, default=8000, help="Loopback port (default: 8000)")
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error("--port must be between 0 and 65535")

    listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            listener.bind(("127.0.0.1", args.port))
        except OSError:
            if args.port != 8000:
                raise
            listener.bind(("127.0.0.1", 0))
        listener.listen(128)
        listener.setblocking(False)
        port = listener.getsockname()[1]
        print(f"SysMap is available at http://127.0.0.1:{port}", flush=True)
        uvicorn.Server(
            uvicorn.Config(app, host="127.0.0.1", port=port),
        ).run(sockets=[listener])
    finally:
        listener.close()


if __name__ == "__main__":
    main()
