"""User-scoped survey project CRUD endpoints."""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from backend.auth import get_current_user
from backend.db import get_db
from backend.models import ProjectLocation, SurveyProject, User
from backend.schemas import (
    ProjectCreate,
    ProjectLocationResponse,
    ProjectResponse,
    ProjectUpdate,
)

router = APIRouter(prefix="/api/v1/projects", tags=["projects"])


def _serialize_location(location: ProjectLocation) -> ProjectLocationResponse:
    monitored = location.monitored_location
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
        field_notes=location.field_notes,
        baseline_snapshot_id=location.baseline_snapshot_id,
        opened_at=location.opened_at,
        is_monitored=monitored is not None,
        monitored_location_id=monitored.id if monitored is not None else None,
        created_at=location.created_at,
        updated_at=location.updated_at,
    )


def _serialize_project(project: SurveyProject, *, include_locations: bool = True) -> ProjectResponse:
    if include_locations:
        ordered_locations = sorted(project.locations, key=lambda loc: loc.created_at)
        serialized_locations = [_serialize_location(loc) for loc in ordered_locations]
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


@router.get("", response_model=list[ProjectResponse])
def list_projects(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[ProjectResponse]:
    """List all survey projects owned by the authenticated user."""
    projects = db.scalars(
        select(SurveyProject)
        .options(selectinload(SurveyProject.locations).selectinload(ProjectLocation.monitored_location))
        .where(SurveyProject.user_id == current_user.id)
        .order_by(SurveyProject.updated_at.desc(), SurveyProject.created_at.desc())
    ).all()
    return [_serialize_project(project) for project in projects]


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


@router.get("/{project_id}", response_model=ProjectResponse)
def get_project(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProjectResponse:
    """Return a single survey project owned by the authenticated user."""
    project = _get_user_project_or_404(db, project_id, current_user.id)
    return _serialize_project(project)


@router.patch("/{project_id}", response_model=ProjectResponse)
def update_project(
    project_id: str,
    payload: ProjectUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProjectResponse:
    """Update fields on a survey project owned by the authenticated user."""
    project = _get_user_project_or_404(db, project_id, current_user.id)
    updates = payload.model_dump(exclude_unset=True)
    if updates:
        for field, value in updates.items():
            setattr(project, field, value)
        project.updated_at = datetime.now(timezone.utc)
        db.commit()
        project = _get_user_project_or_404(db, project_id, current_user.id)
    return _serialize_project(project)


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
