import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from . import migrate, models  # noqa: F401  (registers tables)
from .config import get_settings
from .db import Base, engine
from . import realtime
from .routers import assistant, auth_routes, chats, classroom, github_routes, notifications, photos, projects, study, team, mcp
from .scheduler import loop
from .services import ServiceError

logging.basicConfig(level=logging.INFO)


@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(engine)
    migrate.run(engine)
    task = asyncio.create_task(loop()) if get_settings().run_scheduler else None
    yield
    if task:
        task.cancel()


app = FastAPI(title="Khotta API", lifespan=lifespan)


@app.exception_handler(ServiceError)
async def service_error(_: Request, exc: ServiceError):
    return JSONResponse({"detail": exc.message}, status_code=exc.status)


for r in (auth_routes, team, projects, photos, chats, study, classroom, github_routes, notifications, assistant, mcp, realtime):
    app.include_router(r.router)


@app.get("/api/health")
def health():
    return {"ok": True}


# ---------- serve the built PWA ----------
_dist = (Path(__file__).resolve().parent.parent / get_settings().frontend_dist).resolve()

if _dist.exists():
    if (_dist / "assets").exists():
        app.mount("/assets", StaticFiles(directory=_dist / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        # API, connector and discovery paths never fall back to the app page. Claude's connector
        # setup checks /.well-known/ for OAuth; a clean 404 tells it the link itself is the key.
        if path.startswith(("api/", "mcp", ".well-known/")):
            return JSONResponse({"detail": "Not found"}, status_code=404)
        f = (_dist / path).resolve()
        if path and f.is_file() and _dist in f.parents:
            headers = {"Cache-Control": "no-cache"} if f.name in ("sw.js", "manifest.webmanifest") else None
            return FileResponse(f, headers=headers)
        return FileResponse(_dist / "index.html", headers={"Cache-Control": "no-cache"})
