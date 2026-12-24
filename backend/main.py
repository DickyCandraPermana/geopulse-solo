"""FastAPI geospatial telemetry service for GeoPulse Surakarta."""

from __future__ import annotations

import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from backend.db import init_db
from backend.routers import auth as auth_router
from backend.routers import forecast as forecast_router
from backend.routers import monitors as monitors_router
from backend.routers import projects as projects_router
from backend.schemas import (
    BoundaryResponse,
    CategoryMetrics,
    CategoryType,
    CounterfactualRequest,
    CounterfactualResponse,
    HealthResponse,
    HexgridResponse,
    InspectResponse,
    ModelBenchmark,
    RoadsResponse,
    SearchResultItem,
)
from backend.services.spatial import SpatialService

ROOT_DIR = Path(__file__).resolve().parent.parent
DB_PATH = ROOT_DIR / "data" / "processed" / "geopulse_solo.duckdb"
FRONTEND_DIST = (ROOT_DIR / "frontend" / "dist").resolve()

service = SpatialService(DB_PATH)


def _auto_create_tables_enabled() -> bool:
    return os.getenv("AUTO_CREATE_TABLES", "true").strip().lower() in {"1", "true", "yes"}


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if _auto_create_tables_enabled():
        init_db()
    yield
    service.close()


app = FastAPI(
    title="GeoPulse Surakarta API",
    description="Uber H3 Spatial Suitability, True Huff Cannibalization & OOF TreeSHAP Counterfactual API",
    version="0.2.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
        "https://lokapas.thearinazs.my.id",
        "https://geopulse.thearinazs.my.id",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/v1/health", response_model=HealthResponse)
def health() -> HealthResponse:
    if not DB_PATH.exists():
        raise HTTPException(status_code=503, detail="DuckDB store not built. Run pipelines/build_duckdb_store.py.")
    return HealthResponse(
        status="ok",
        db_path=str(DB_PATH.relative_to(ROOT_DIR)),
        categories=service.get_categories_metrics(),
    )


@app.get("/api/v1/categories", response_model=list[CategoryMetrics])
def categories() -> list[CategoryMetrics]:
    return service.get_categories_metrics()


@app.get("/api/v1/benchmarks", response_model=list[ModelBenchmark])
def benchmarks(category: Optional[CategoryType] = Query(default=None)) -> list[ModelBenchmark]:
    return service.get_benchmarks(category=category)


@app.get("/api/v1/boundary", response_model=BoundaryResponse)
def boundary() -> BoundaryResponse:
    res = service.get_boundary()
    if res is None:
        raise HTTPException(status_code=404, detail="Administrative boundary not loaded.")
    return res


@app.get("/api/v1/roads", response_model=RoadsResponse)
def official_roads(
    tier: str = Query(default="major", pattern="^(major|all)$"),
) -> RoadsResponse:
    return service.get_official_roads(tier=tier)


@app.get("/api/v1/search", response_model=list[SearchResultItem])
def search(
    q: str = Query(default="", max_length=100),
    limit: int = Query(default=8, ge=1, le=20),
) -> list[SearchResultItem]:
    return service.search_locations(query=q, limit=limit)


@app.get("/api/v1/hexgrid", response_model=HexgridResponse)
def hexgrid(
    category: CategoryType = Query(default="coffee_shop"),
    risk_filter: str = Query(default="all", pattern="^(all|low|moderate|high)$"),
) -> HexgridResponse:
    cells = service.get_hexgrid(category=category, risk_filter=risk_filter)
    return HexgridResponse(category=category, count=len(cells), cells=cells)


@app.get("/api/v1/inspect/{h3_id}", response_model=InspectResponse)
def inspect(
    h3_id: str,
    category: CategoryType = Query(default="coffee_shop"),
) -> InspectResponse:
    res = service.inspect_cell(h3_id=h3_id, category=category)
    if res is None:
        raise HTTPException(status_code=404, detail=f"H3 cell '{h3_id}' not found for category '{category}'.")
    return res


@app.post("/api/v1/counterfactual", response_model=CounterfactualResponse)
def counterfactual(payload: CounterfactualRequest) -> CounterfactualResponse:
    res = service.find_counterfactual(
        h3_id=payload.h3_id,
        category=payload.category,
        max_shift_meters=payload.max_shift_meters,
    )
    if res is None:
        raise HTTPException(status_code=404, detail="No counterfactual candidate found within shift radius.")
    return res


app.include_router(auth_router.router)
app.include_router(forecast_router.router)
app.include_router(projects_router.router)
app.include_router(monitors_router.router)


if (FRONTEND_DIST / "index.html").is_file():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="frontend-assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API endpoint not found.")
        if full_path:
            candidate = (FRONTEND_DIST / full_path).resolve()
            if candidate.is_relative_to(FRONTEND_DIST) and candidate.is_file():
                return FileResponse(candidate)
        return FileResponse(FRONTEND_DIST / "index.html")
