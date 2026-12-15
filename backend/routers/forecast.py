"""Public read-only cell historical trajectory & validated forecast endpoint."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query

from backend.schemas import CategoryType, ForecastResponse
from backend.services.spatial import SpatialService

router = APIRouter(prefix="/api/v1", tags=["forecast"])


def _get_spatial_service() -> SpatialService:
    """Return the shared SpatialService singleton without circular top-level imports."""
    import backend.main as main_module

    return main_module.service


@router.get("/forecast/{h3_id}", response_model=ForecastResponse)
def get_cell_forecast(
    h3_id: str,
    category: CategoryType = Query(default="coffee_shop"),
    spatial_service: SpatialService = Depends(_get_spatial_service),
) -> ForecastResponse:
    """Return historical snapshot series and validated multi-horizon forecasts for a cell."""
    res = spatial_service.get_cell_forecast(h3_id=h3_id, category=category)
    if res is None:
        raise HTTPException(
            status_code=404,
            detail=f"H3 cell '{h3_id}' not found for category '{category}'.",
        )
    return res
