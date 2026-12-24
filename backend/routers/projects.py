"""User-scoped survey project and candidate location CRUD endpoints."""

from __future__ import annotations

from datetime import datetime, timezone
import logging
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from backend.auth import get_current_user
from backend.db import get_db
from backend.models import MonitoredLocation, ProjectLocation, SurveyProject, User
from backend.schemas import (
    CategoryType,
    ImportLocalRequest,
    InspectResponse,
    ProjectCreate,
    ProjectLocationCreate,
    ProjectLocationResponse,
    ProjectLocationUpdate,
    ProjectResponse,
    ProjectUpdate,
)
from backend.services.spatial import SpatialService
from backend.services.unit_economics import compute_unit_economics

MAX_PROJECT_LOCATIONS = 20

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1/projects", tags=["projects"])


def _get_spatial_service() -> SpatialService:
    """Return the shared SpatialService singleton without circular top-level imports."""
    import backend.main as main_module

    return main_module.service


def compute_rent_benchmark(
    asking_rent_idr_year: Optional[int],
    area_sqm: Optional[float],
    perwali_nsr_jt: Optional[float],
) -> dict[str, Optional[int | float]]:
    """Compute monthly rent, annual rent per m2, and ratio against Perwali NSR."""
    monthly_rent_idr: Optional[int] = (
        round(asking_rent_idr_year / 12) if asking_rent_idr_year is not None else None
    )
    rent_per_sqm_year: Optional[float] = (
        round(asking_rent_idr_year / area_sqm, 2)
        if asking_rent_idr_year is not None
        and area_sqm is not None
        and asking_rent_idr_year > 0
        and area_sqm > 0
        else None
    )
    rent_vs_nsr_ratio: Optional[float] = (
        round(rent_per_sqm_year / (perwali_nsr_jt * 1_000_000), 2)
        if rent_per_sqm_year is not None and perwali_nsr_jt is not None and perwali_nsr_jt > 0
        else None
    )
    return {
        "monthly_rent_idr": monthly_rent_idr,
        "rent_per_sqm_year": rent_per_sqm_year,
        "perwali_nsr_jt": perwali_nsr_jt,
        "rent_vs_nsr_ratio": rent_vs_nsr_ratio,
    }


def _serialize_location(
    location: ProjectLocation,
    *,
    category: Optional[CategoryType] = None,
    spatial_service: Optional[SpatialService] = None,
    inspected_cell: Optional[InspectResponse] = None,
    cell_cache: Optional[dict[tuple[str, str], Optional[InspectResponse]]] = None,
) -> ProjectLocationResponse:
    monitored = location.monitored_location
    resolved_category = category or (
        location.project.category if location.project is not None else None
    )

    cell = inspected_cell
    if cell is None and resolved_category is not None:
        cache_key = (location.h3_id, resolved_category)
        if cell_cache is not None and cache_key in cell_cache:
            cell = cell_cache[cache_key]
        else:
            svc = spatial_service or _get_spatial_service()
            cell = svc.inspect_cell(location.h3_id, resolved_category)
            if cell_cache is not None:
                cell_cache[cache_key] = cell

    perwali_nsr_jt = cell.perwali_nsr_jt if cell is not None else None
    demographic_profile = cell.demographic_profile if cell is not None else None
    unit_economics = (
        compute_unit_economics(
            category=resolved_category,
            demographic_profile=demographic_profile,
            suitability_score=cell.suitability_score,
            asking_rent_idr_year=location.asking_rent_idr_year,
            area_sqm=location.area_sqm,
            initial_capex_idr=location.initial_capex_idr,
            monthly_opex_idr=location.monthly_opex_idr,
            avg_ticket_idr=location.avg_ticket_idr,
            cogs_pct=location.cogs_pct,
        )
        if (cell is not None and demographic_profile is not None and resolved_category is not None)
        else None
    )

    benchmark = compute_rent_benchmark(
        location.asking_rent_idr_year,
        location.area_sqm,
        perwali_nsr_jt,
    )
    return ProjectLocationResponse(
        id=location.id,
        project_id=location.project_id,
        h3_id=location.h3_id,
        label=location.label,
        lat=location.lat,
        lon=location.lon,
        status=location.status,
        asking_rent_idr_year=location.asking_rent_idr_year,
        area_sqm=location.area_sqm,
        initial_capex_idr=location.initial_capex_idr,
        monthly_opex_idr=location.monthly_opex_idr,
        avg_ticket_idr=location.avg_ticket_idr,
        cogs_pct=location.cogs_pct,
        field_notes=location.field_notes,
        baseline_snapshot_id=location.baseline_snapshot_id,
        opened_at=location.opened_at,
        is_monitored=bool(monitored and monitored.is_active),
        monitored_location_id=monitored.id if (monitored and monitored.is_active) else None,
        perwali_nsr_jt=benchmark["perwali_nsr_jt"],
        monthly_rent_idr=benchmark["monthly_rent_idr"],
        rent_per_sqm_year=benchmark["rent_per_sqm_year"],
        rent_vs_nsr_ratio=benchmark["rent_vs_nsr_ratio"],
        unit_economics=unit_economics,
        demographic_profile=demographic_profile,
        created_at=location.created_at,
        updated_at=location.updated_at,
    )


def _serialize_project(
    project: SurveyProject,
    *,
    include_locations: bool = True,
    spatial_service: Optional[SpatialService] = None,
) -> ProjectResponse:
    if include_locations:
        ordered_locations = sorted(project.locations, key=lambda loc: loc.created_at)
        cell_cache: dict[tuple[str, str], Optional[InspectResponse]] = {}
        svc = spatial_service or _get_spatial_service()
        serialized_locations = [
            _serialize_location(
                loc,
                category=project.category,
                spatial_service=svc,
                cell_cache=cell_cache,
            )
            for loc in ordered_locations
        ]
    else:
        serialized_locations = []
    return ProjectResponse(
        id=project.id,
        user_id=project.user_id,
        name=project.name,
        category=project.category,
        notes=project.notes,
        location_count=len(serialized_locations),
        locations=serialized_locations,
        created_at=project.created_at,
        updated_at=project.updated_at,
    )


def _resolve_baseline_snapshot_id(spatial_service: SpatialService, category: str) -> str:
    """Resolve active DuckDB snapshot ID for category, falling back to updated_at or UTC date."""
    try:
        if hasattr(spatial_service, "get_latest_snapshot_id"):
            snapshot_id = str(spatial_service.get_latest_snapshot_id() or "").strip()
            if snapshot_id:
                return snapshot_id
        for metric in spatial_service.get_categories_metrics():
            if metric.category == category and metric.updated_at:
                cleaned = str(metric.updated_at).strip()
                if cleaned:
                    return cleaned
    except Exception as exc:
        logger.warning(
            "Failed to resolve baseline snapshot timestamp for category '%s': %s",
            category,
            exc,
        )
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def _sync_monitored_location(
    db: Session,
    project: SurveyProject,
    location: ProjectLocation,
    user_id: str,
    *,
    spatial_service: Optional[SpatialService] = None,
) -> None:
    """Keep the linked MonitoredLocation synchronized with ProjectLocation status."""
    existing = db.scalar(
        select(MonitoredLocation).where(MonitoredLocation.project_location_id == location.id)
    )
    if location.status == "sudah_buka":
        now = datetime.now(timezone.utc)
        if location.opened_at is None:
            location.opened_at = now
        if location.baseline_snapshot_id is None:
            svc = spatial_service or _get_spatial_service()
            location.baseline_snapshot_id = _resolve_baseline_snapshot_id(svc, project.category)

        if existing is not None:
            was_inactive = not existing.is_active
            existing.category = project.category
            existing.label = location.label
            existing.lat = location.lat
            existing.lon = location.lon
            existing.is_active = True
            if was_inactive:
                existing.alert_enabled = True
            if existing.baseline_snapshot_id is None:
                existing.baseline_snapshot_id = location.baseline_snapshot_id
        else:
            db.add(
                MonitoredLocation(
                    user_id=user_id,
                    project_location_id=location.id,
                    h3_id=location.h3_id,
                    category=project.category,
                    label=location.label,
                    lat=location.lat,
                    lon=location.lon,
                    baseline_snapshot_id=location.baseline_snapshot_id,
                    alert_enabled=True,
                    is_active=True,
                )
            )
    elif existing is not None:
        existing.is_active = False


def _get_user_project_or_404(db: Session, project_id: str, user_id: str) -> SurveyProject:
    project = db.scalar(
        select(SurveyProject)
        .options(selectinload(SurveyProject.locations).selectinload(ProjectLocation.monitored_location))
        .where(SurveyProject.id == project_id, SurveyProject.user_id == user_id)
    )
    if project is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Proyek survei tidak ditemukan.",
        )
    return project


def _get_project_location_or_404(db: Session, project_id: str, loc_id: str) -> ProjectLocation:
    location = db.scalar(
        select(ProjectLocation)
        .options(selectinload(ProjectLocation.monitored_location))
        .where(ProjectLocation.id == loc_id, ProjectLocation.project_id == project_id)
    )
    if location is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Lokasi kandidat tidak ditemukan.",
        )
    return location


@router.get("", response_model=list[ProjectResponse])
def list_projects(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    spatial_service: SpatialService = Depends(_get_spatial_service),
) -> list[ProjectResponse]:
    """List all survey projects owned by the authenticated user."""
    projects = db.scalars(
        select(SurveyProject)
        .options(selectinload(SurveyProject.locations).selectinload(ProjectLocation.monitored_location))
        .where(SurveyProject.user_id == current_user.id)
        .order_by(SurveyProject.updated_at.desc(), SurveyProject.created_at.desc())
    ).all()
    return [_serialize_project(project, spatial_service=spatial_service) for project in projects]


@router.post("", response_model=ProjectResponse, status_code=status.HTTP_201_CREATED)
def create_project(
    payload: ProjectCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProjectResponse:
    """Create a new survey project owned by the authenticated user."""
    project = SurveyProject(
        user_id=current_user.id,
        name=payload.name,
        category=payload.category,
        notes=payload.notes,
    )
    db.add(project)
    db.commit()
    db.refresh(project)
    return _serialize_project(project, include_locations=False)


@router.post("/import-local", response_model=ProjectResponse, status_code=status.HTTP_200_OK)
def import_local_candidates(
    payload: ImportLocalRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    spatial_service: SpatialService = Depends(_get_spatial_service),
) -> ProjectResponse:
    """Idempotently import saved localStorage comparison cells into a user survey project."""
    created_new = False
    if payload.project_id:
        project = _get_user_project_or_404(db, payload.project_id, current_user.id)
        if project.category != payload.category:
            raise HTTPException(
                status_code=422,
                detail="Kategori proyek tujuan tidak sesuai dengan kategori impor.",
            )
    else:
        project = db.scalar(
            select(SurveyProject)
            .options(selectinload(SurveyProject.locations).selectinload(ProjectLocation.monitored_location))
            .where(
                SurveyProject.user_id == current_user.id,
                SurveyProject.category == payload.category,
            )
            .order_by(SurveyProject.created_at.asc())
        )
        if project is None:
            project = SurveyProject(
                user_id=current_user.id,
                name="Survei Awal (Impor)",
                category=payload.category,
                notes="",
            )
            db.add(project)
            db.flush()
            created_new = True

    existing_h3_ids = set() if created_new else {loc.h3_id for loc in project.locations}
    current_count = 0 if created_new else len(project.locations)
    changed = False

    for item in payload.items:
        h3_id = item.h3_id
        if h3_id in existing_h3_ids:
            continue
        if current_count >= MAX_PROJECT_LOCATIONS:
            break
        cell = spatial_service.inspect_cell(h3_id, project.category)
        if cell is None:
            continue
        label = (item.label or "").strip() or cell.zone_name or h3_id
        db.add(
            ProjectLocation(
                project_id=project.id,
                h3_id=h3_id,
                label=label[:255],
                lat=cell.lat,
                lon=cell.lon,
                status="incaran",
            )
        )
        existing_h3_ids.add(h3_id)
        current_count += 1
        changed = True

    if changed or created_new:
        if changed and not created_new:
            project.updated_at = datetime.now(timezone.utc)
        db.commit()
        project = _get_user_project_or_404(db, project.id, current_user.id)

    return _serialize_project(project, spatial_service=spatial_service)


@router.get("/{project_id}", response_model=ProjectResponse)
def get_project(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    spatial_service: SpatialService = Depends(_get_spatial_service),
) -> ProjectResponse:
    """Return a single survey project owned by the authenticated user."""
    project = _get_user_project_or_404(db, project_id, current_user.id)
    return _serialize_project(project, spatial_service=spatial_service)


@router.patch("/{project_id}", response_model=ProjectResponse)
def update_project(
    project_id: str,
    payload: ProjectUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    spatial_service: SpatialService = Depends(_get_spatial_service),
) -> ProjectResponse:
    """Update fields on a survey project owned by the authenticated user."""
    project = _get_user_project_or_404(db, project_id, current_user.id)
    updates = payload.model_dump(exclude_unset=True)
    if "category" in updates and updates["category"] != project.category and project.locations:
        raise HTTPException(
            status_code=422,
            detail="Kategori proyek tidak dapat diubah setelah lokasi ditambahkan.",
        )
    if updates:
        for field, value in updates.items():
            setattr(project, field, value)
        project.updated_at = datetime.now(timezone.utc)
        db.commit()
        project = _get_user_project_or_404(db, project_id, current_user.id)
    return _serialize_project(project, spatial_service=spatial_service)


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    """Delete a survey project owned by the authenticated user."""
    project = _get_user_project_or_404(db, project_id, current_user.id)
    db.delete(project)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{project_id}/locations", response_model=ProjectLocationResponse, status_code=status.HTTP_201_CREATED)
def add_project_location(
    project_id: str,
    payload: ProjectLocationCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    spatial_service: SpatialService = Depends(_get_spatial_service),
) -> ProjectLocationResponse:
    """Add a spatially validated candidate location to a user-owned survey project."""
    project = _get_user_project_or_404(db, project_id, current_user.id)
    if len(project.locations) >= MAX_PROJECT_LOCATIONS:
        raise HTTPException(
            status_code=422,
            detail="Maksimal 20 lokasi kandidat per proyek.",
        )

    cell = spatial_service.inspect_cell(payload.h3_id, project.category)
    if cell is None:
        raise HTTPException(
            status_code=422,
            detail="Kode sel H3 tidak valid atau berada di luar cakupan Surakarta.",
        )

    location = ProjectLocation(
        project_id=project.id,
        h3_id=payload.h3_id,
        label=payload.label,
        lat=payload.lat if payload.lat is not None else cell.lat,
        lon=payload.lon if payload.lon is not None else cell.lon,
        status=payload.status,
        asking_rent_idr_year=payload.asking_rent_idr_year,
        area_sqm=payload.area_sqm,
        initial_capex_idr=payload.initial_capex_idr,
        monthly_opex_idr=payload.monthly_opex_idr,
        avg_ticket_idr=payload.avg_ticket_idr,
        cogs_pct=payload.cogs_pct,
        field_notes=payload.field_notes,
    )
    db.add(location)
    db.flush()
    if location.status == "sudah_buka":
        _sync_monitored_location(
            db,
            project,
            location,
            current_user.id,
            spatial_service=spatial_service,
        )
    project.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.expire_all()
    location = _get_project_location_or_404(db, project.id, location.id)
    return _serialize_location(
        location,
        category=project.category,
        spatial_service=spatial_service,
        inspected_cell=cell,
    )


@router.patch("/{project_id}/locations/{loc_id}", response_model=ProjectLocationResponse)
def update_project_location(
    project_id: str,
    loc_id: str,
    payload: ProjectLocationUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    spatial_service: SpatialService = Depends(_get_spatial_service),
) -> ProjectLocationResponse:
    """Update fields on a candidate location inside a user-owned survey project."""
    project = _get_user_project_or_404(db, project_id, current_user.id)
    location = _get_project_location_or_404(db, project.id, loc_id)
    updates = payload.model_dump(exclude_unset=True)
    if updates:
        now = datetime.now(timezone.utc)
        for field, value in updates.items():
            setattr(location, field, value)
        _sync_monitored_location(
            db,
            project,
            location,
            current_user.id,
            spatial_service=spatial_service,
        )
        location.updated_at = now
        project.updated_at = now
        db.commit()
        db.expire_all()
        location = _get_project_location_or_404(db, project.id, loc_id)
    return _serialize_location(
        location,
        category=project.category,
        spatial_service=spatial_service,
    )


@router.delete("/{project_id}/locations/{loc_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project_location(
    project_id: str,
    loc_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    """Delete a candidate location from a user-owned survey project."""
    project = _get_user_project_or_404(db, project_id, current_user.id)
    location = _get_project_location_or_404(db, project.id, loc_id)
    db.delete(location)
    project.updated_at = datetime.now(timezone.utc)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
