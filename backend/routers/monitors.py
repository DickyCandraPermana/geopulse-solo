"""User-scoped post-opening monitor, radar diff, private POI override, and alert endpoints."""

from __future__ import annotations

from datetime import datetime, timezone
import json
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.auth import get_current_user
from backend.db import get_db
from backend.models import MonitoredLocation, PoiUserOverride, RadarAlert, User
from backend.schemas import (
    MonitorCreate,
    MonitorRadarResponse,
    MonitorResponse,
    MonitorUpdate,
    PoiOverrideRequest,
    PoiOverrideResponse,
    RadarAlertResponse,
    RadarPoiItem,
    SnapshotCellMetricItem,
)
from backend.services.radar import (
    compute_effective_market_share,
    diff_pois_between_snapshots,
)
from backend.services.spatial import SpatialService

router = APIRouter(prefix="/api/v1", tags=["monitors"])


def _get_spatial_service() -> SpatialService:
    """Return the shared SpatialService singleton without circular top-level imports."""
    import backend.main as main_module

    return main_module.service


def _get_user_monitor_or_404(
    db: Session,
    monitor_id: str,
    user_id: str,
) -> MonitoredLocation:
    monitor = db.scalar(
        select(MonitoredLocation).where(
            MonitoredLocation.id == monitor_id,
            MonitoredLocation.user_id == user_id,
        )
    )
    if monitor is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Lokasi pantauan tidak ditemukan.",
        )
    return monitor


def _resolve_comparison_snapshot_id(
    baseline_snapshot_id: Optional[str],
    snapshots: list[dict[str, str]],
    latest_id: str,
) -> Optional[str]:
    """Return an earlier snapshot_id matching the monitor baseline, or None if waiting."""
    if len(snapshots) <= 1 or not baseline_snapshot_id:
        return None

    earlier = [s for s in snapshots if s["snapshot_id"] != latest_id]
    earlier_ids = {s["snapshot_id"] for s in earlier}
    if baseline_snapshot_id in earlier_ids:
        return baseline_snapshot_id

    # Gracefully handle ISO timestamps (e.g., from legacy project updated_at values)
    if baseline_snapshot_id == latest_id or baseline_snapshot_id[:10] == latest_id:
        return None
    if len(baseline_snapshot_id) > 10:
        date_prefix = baseline_snapshot_id[:10]
        for snap in earlier:
            if snap["snapshot_id"] == date_prefix or snap.get("snapshot_date") == date_prefix:
                return snap["snapshot_id"]
    return None


def _serialize_radar_pois(
    pois: list[dict[str, Any]],
    override_map: dict[str, str],
) -> list[RadarPoiItem]:
    items: list[RadarPoiItem] = []
    for poi in pois:
        poi_id = str(poi["poi_id"])
        items.append(
            RadarPoiItem(
                poi_id=poi_id,
                name=str(poi.get("name") or ""),
                role=str(poi.get("role") or "DEMAND"),
                sub_category=str(poi.get("sub_category") or ""),
                lat=float(poi["lat"]),
                lon=float(poi["lon"]),
                distance_m=float(poi.get("distance_m") or 0.0),
                source=str(poi.get("source") or ""),
                confidence=float(poi.get("confidence") or 0.0),
                override_status=override_map.get(poi_id),
            )
        )
    return items


def _parse_alert_payload(raw_json: str) -> dict[str, Any]:
    if not raw_json:
        return {}
    try:
        parsed = json.loads(raw_json)
        return parsed if isinstance(parsed, dict) else {}
    except (ValueError, TypeError):
        return {}


def _serialize_alert(alert: RadarAlert, monitor_label: str) -> RadarAlertResponse:
    return RadarAlertResponse(
        id=alert.id,
        monitored_location_id=alert.monitored_location_id,
        monitor_label=monitor_label,
        from_snapshot_id=alert.from_snapshot_id,
        to_snapshot_id=alert.to_snapshot_id,
        new_competitors_count=alert.new_competitors_count,
        lost_competitors_count=alert.lost_competitors_count,
        share_delta_pct=alert.share_delta_pct,
        payload=_parse_alert_payload(alert.payload_json),
        read_at=alert.read_at,
        sent_email_at=alert.sent_email_at,
        created_at=alert.created_at,
    )


@router.get("/monitors", response_model=list[MonitorResponse])
def list_monitors(
    include_inactive: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[MonitorResponse]:
    """List monitored locations owned by the authenticated user."""
    stmt = select(MonitoredLocation).where(MonitoredLocation.user_id == current_user.id)
    if not include_inactive:
        stmt = stmt.where(MonitoredLocation.is_active.is_(True))
    stmt = stmt.order_by(MonitoredLocation.created_at.desc())
    rows = db.scalars(stmt).all()
    return [MonitorResponse.model_validate(row) for row in rows]


@router.post("/monitors", response_model=MonitorResponse, status_code=status.HTTP_201_CREATED)
def create_monitor(
    payload: MonitorCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    spatial_service: SpatialService = Depends(_get_spatial_service),
) -> MonitorResponse:
    """Create a standalone monitored location validated against the Surakarta H3 grid."""
    cell = spatial_service.inspect_cell(payload.h3_id, payload.category)
    if cell is None:
        raise HTTPException(
            status_code=422,
            detail="Kode sel H3 tidak valid atau berada di luar cakupan Surakarta.",
        )

    monitor = MonitoredLocation(
        user_id=current_user.id,
        project_location_id=None,
        h3_id=payload.h3_id,
        category=payload.category,
        label=payload.label,
        lat=payload.lat if payload.lat is not None else cell.lat,
        lon=payload.lon if payload.lon is not None else cell.lon,
        radius_m=payload.radius_m,
        baseline_snapshot_id=spatial_service.get_latest_snapshot_id(),
        alert_enabled=payload.alert_enabled,
        is_active=True,
        min_share_drop_pct=payload.min_share_drop_pct,
    )
    db.add(monitor)
    db.commit()
    db.refresh(monitor)
    return MonitorResponse.model_validate(monitor)


@router.patch("/monitors/{monitor_id}", response_model=MonitorResponse)
def update_monitor(
    monitor_id: str,
    payload: MonitorUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MonitorResponse:
    """Update monitoring settings on a user-owned monitored location."""
    monitor = _get_user_monitor_or_404(db, monitor_id, current_user.id)
    updates = payload.model_dump(exclude_unset=True)
    if updates:
        for field, value in updates.items():
            setattr(monitor, field, value)
        db.commit()
        db.refresh(monitor)
    return MonitorResponse.model_validate(monitor)


@router.get("/monitors/{monitor_id}/radar", response_model=MonitorRadarResponse)
def get_monitor_radar(
    monitor_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    spatial_service: SpatialService = Depends(_get_spatial_service),
) -> MonitorRadarResponse:
    """Compute live radar diff, private override-adjusted Huff share, and snapshot history."""
    monitor = _get_user_monitor_or_404(db, monitor_id, current_user.id)

    snapshots = spatial_service.list_snapshots()
    latest_id = snapshots[-1]["snapshot_id"] if snapshots else spatial_service.get_latest_snapshot_id()

    current_pois = spatial_service.get_snapshot_pois(
        latest_id,
        monitor.category,
        monitor.lat,
        monitor.lon,
        monitor.radius_m,
    )

    override_rows = db.scalars(
        select(PoiUserOverride)
        .where(PoiUserOverride.monitored_location_id == monitor.id)
        .order_by(PoiUserOverride.created_at.desc())
    ).all()
    override_map = {str(row.poi_id): row.override_status for row in override_rows}

    comparison_snapshot_id = _resolve_comparison_snapshot_id(
        monitor.baseline_snapshot_id,
        snapshots,
        latest_id,
    )
    baseline_pois: list[dict[str, Any]] = []
    diff = None
    if comparison_snapshot_id is not None:
        baseline_pois = spatial_service.get_snapshot_pois(
            comparison_snapshot_id,
            monitor.category,
            monitor.lat,
            monitor.lon,
            monitor.radius_m,
        )
        diff = diff_pois_between_snapshots(baseline_pois, current_pois)

    effective_curr_overrides = dict(override_map)
    effective_base_overrides = dict(override_map)
    if diff is not None:
        for prev_poi, curr_poi, _, _ in diff.matched_pairs:
            prev_id = str(prev_poi.get("poi_id") or "")
            curr_id = str(curr_poi.get("poi_id") or "")
            if not prev_id or not curr_id or prev_id == curr_id:
                continue
            if prev_id in override_map and curr_id not in effective_curr_overrides:
                effective_curr_overrides[curr_id] = override_map[prev_id]
            if (
                curr_id in override_map
                and str(override_map[curr_id]).strip().lower() == "misclassified"
                and prev_id not in effective_base_overrides
            ):
                effective_base_overrides[prev_id] = override_map[curr_id]

    effective_share = compute_effective_market_share(
        monitor.lat,
        monitor.lon,
        current_pois,
        overrides=effective_curr_overrides,
        radius_m=monitor.radius_m,
    )
    raw_current_share = compute_effective_market_share(
        monitor.lat,
        monitor.lon,
        current_pois,
        overrides={},
        radius_m=monitor.radius_m,
    )

    history: list[SnapshotCellMetricItem] = []
    for snap in snapshots:
        metric = spatial_service.get_snapshot_cell_metrics(
            snap["snapshot_id"],
            monitor.h3_id,
            monitor.category,
        )
        if metric is not None:
            history.append(SnapshotCellMetricItem(**metric))

    serialized_current = _serialize_radar_pois(current_pois, effective_curr_overrides)
    serialized_overrides = [PoiOverrideResponse.model_validate(row) for row in override_rows]
    serialized_monitor = MonitorResponse.model_validate(monitor)

    if comparison_snapshot_id is None or diff is None:
        return MonitorRadarResponse(
            monitor=serialized_monitor,
            status="waiting_next_snapshot",
            status_message="Menunggu pembaruan data berikutnya.",
            latest_snapshot_id=latest_id,
            baseline_snapshot_id=monitor.baseline_snapshot_id,
            comparison_snapshot_id=None,
            effective_market_share=effective_share,
            baseline_market_share_current_raw=raw_current_share,
            baseline_market_share=None,
            share_delta_pct=None,
            new_competitors_count=0,
            lost_competitors_count=0,
            new_pois=[],
            closed_pois=[],
            current_pois=serialized_current,
            overrides=serialized_overrides,
            history=history,
        )

    baseline_comp = [
        p for p in baseline_pois if str(p.get("role") or "").strip().upper() == "COMPETITOR"
    ]
    baseline_share = compute_effective_market_share(
        monitor.lat,
        monitor.lon,
        baseline_comp,
        overrides=effective_base_overrides,
        radius_m=monitor.radius_m,
    )
    share_delta_pct = round(effective_share - baseline_share, 2)
    new_competitors_count = sum(
        1 for p in diff.new_pois if str(p.get("role") or "").upper() == "COMPETITOR"
    )
    lost_competitors_count = sum(
        1 for p in diff.closed_pois if str(p.get("role") or "").upper() == "COMPETITOR"
    )

    return MonitorRadarResponse(
        monitor=serialized_monitor,
        status="active",
        status_message="Pemantauan aktif terhadap pembaruan data terbaru.",
        latest_snapshot_id=latest_id,
        baseline_snapshot_id=monitor.baseline_snapshot_id,
        comparison_snapshot_id=comparison_snapshot_id,
        effective_market_share=effective_share,
        baseline_market_share_current_raw=raw_current_share,
        baseline_market_share=baseline_share,
        share_delta_pct=share_delta_pct,
        new_competitors_count=new_competitors_count,
        lost_competitors_count=lost_competitors_count,
        new_pois=_serialize_radar_pois(diff.new_pois, effective_curr_overrides),
        closed_pois=_serialize_radar_pois(diff.closed_pois, effective_curr_overrides),
        current_pois=serialized_current,
        overrides=serialized_overrides,
        history=history,
    )


@router.post("/monitors/{monitor_id}/overrides", response_model=PoiOverrideResponse)
def upsert_monitor_poi_override(
    monitor_id: str,
    payload: PoiOverrideRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> PoiOverrideResponse:
    """Upsert a private per-monitor POI override in the App DB without mutating DuckDB."""
    monitor = _get_user_monitor_or_404(db, monitor_id, current_user.id)

    existing = db.scalar(
        select(PoiUserOverride).where(
            PoiUserOverride.monitored_location_id == monitor.id,
            PoiUserOverride.poi_id == payload.poi_id,
        )
    )
    if existing is not None:
        existing.override_status = payload.override_status
        existing.note = payload.note
        override_row = existing
    else:
        override_row = PoiUserOverride(
            monitored_location_id=monitor.id,
            poi_id=payload.poi_id,
            override_status=payload.override_status,
            note=payload.note,
        )
        db.add(override_row)

    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        override_row = db.scalar(
            select(PoiUserOverride).where(
                PoiUserOverride.monitored_location_id == monitor.id,
                PoiUserOverride.poi_id == payload.poi_id,
            )
        )
        if override_row is None:
            raise
        override_row.override_status = payload.override_status
        override_row.note = payload.note
        db.commit()

    db.refresh(override_row)
    return PoiOverrideResponse.model_validate(override_row)


@router.get("/alerts", response_model=list[RadarAlertResponse])
def list_alerts(
    unread_only: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[RadarAlertResponse]:
    """List radar alerts belonging to monitored locations owned by the authenticated user."""
    stmt = (
        select(RadarAlert, MonitoredLocation.label)
        .join(MonitoredLocation, RadarAlert.monitored_location_id == MonitoredLocation.id)
        .where(MonitoredLocation.user_id == current_user.id)
    )
    if unread_only:
        stmt = stmt.where(RadarAlert.read_at.is_(None))
    stmt = stmt.order_by(RadarAlert.created_at.desc())
    rows = db.execute(stmt).all()
    return [_serialize_alert(alert, label) for alert, label in rows]


@router.patch("/alerts/{alert_id}/read", response_model=RadarAlertResponse)
def mark_alert_read(
    alert_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RadarAlertResponse:
    """Mark a user-owned radar alert as read."""
    row = db.execute(
        select(RadarAlert, MonitoredLocation.label)
        .join(MonitoredLocation, RadarAlert.monitored_location_id == MonitoredLocation.id)
        .where(
            RadarAlert.id == alert_id,
            MonitoredLocation.user_id == current_user.id,
        )
    ).first()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Notifikasi radar tidak ditemukan.",
        )

    alert, monitor_label = row
    if alert.read_at is None:
        alert.read_at = datetime.now(timezone.utc)
        db.commit()
        db.refresh(alert)
    return _serialize_alert(alert, monitor_label)
