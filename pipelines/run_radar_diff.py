"""Scheduled radar snapshot diff worker and per-user email digest job."""

from __future__ import annotations

import argparse
from dataclasses import dataclass
from datetime import datetime, timezone
import json
import logging
import os
from pathlib import Path
import re
import sys
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.db import dispose_runtime_engines, init_db
from backend.models import MonitoredLocation, PoiUserOverride, RadarAlert, User
from backend.services.mailer import EmailMailer, Mailer
from backend.services.radar import compute_effective_market_share, diff_pois_between_snapshots
from backend.services.spatial import SpatialService, haversine_m

logger = logging.getLogger(__name__)

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_DUCKDB_PATH = ROOT_DIR / "data" / "processed" / "geopulse_solo.duckdb"

_CATEGORY_LABELS_ID: dict[str, str] = {
    "coffee_shop": "Kedai Kopi",
    "laundry": "Laundry",
    "minimarket": "Minimarket",
}


@dataclass
class RadarRunSummary:
    """Execution summary returned by a single radar diff and email digest run."""

    monitors_checked: int
    alerts_created: int
    emails_sent: int
    email_failures: int
    from_snapshot_id: str | None
    to_snapshot_id: str | None


def _resolve_snapshot_pair(
    snapshots: list[dict[str, str]],
    to_snapshot_id: str | None,
) -> tuple[str | None, str | None]:
    if not snapshots:
        if to_snapshot_id is not None:
            raise ValueError(f"Unknown snapshot_id: {to_snapshot_id}")
        return None, None

    ids = [str(item["snapshot_id"]) for item in snapshots]
    if to_snapshot_id is None:
        target = ids[-1]
        prev = ids[-2] if len(ids) >= 2 else None
        return prev, target

    if to_snapshot_id in ids:
        idx = ids.index(to_snapshot_id)
        prev = ids[idx - 1] if idx > 0 else None
        return prev, to_snapshot_id

    raise ValueError(f"Unknown snapshot_id: {to_snapshot_id}")


_ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}")


def _resolve_snapshot_index(
    snapshot_ref: str | None,
    snapshots: list[dict[str, str]],
) -> int | None:
    if not snapshot_ref:
        return None
    for idx, snap in enumerate(snapshots):
        if str(snap.get("snapshot_id") or "") == snapshot_ref:
            return idx
    if len(snapshot_ref) >= 10:
        date_prefix = snapshot_ref[:10]
        for idx, snap in enumerate(snapshots):
            if (
                str(snap.get("snapshot_id") or "") == date_prefix
                or str(snap.get("snapshot_date") or "") == date_prefix
            ):
                return idx
    return None


def _should_advance_last_checked(
    last_checked_snapshot_id: str | None,
    snapshots: list[dict[str, str]],
    to_idx: int,
) -> bool:
    if not last_checked_snapshot_id:
        return True
    last_idx = _resolve_snapshot_index(last_checked_snapshot_id, snapshots)
    if last_idx is None:
        return True
    return last_idx < to_idx


def _is_baseline_at_or_after_target(
    baseline_snapshot_id: str | None,
    snapshots: list[dict[str, str]],
    to_idx: int,
) -> bool:
    if not baseline_snapshot_id:
        return False
    baseline_idx = _resolve_snapshot_index(baseline_snapshot_id, snapshots)
    if baseline_idx is not None:
        return baseline_idx >= to_idx
    if _ISO_DATE_RE.match(baseline_snapshot_id):
        to_snap = snapshots[to_idx]
        to_date = str(to_snap.get("snapshot_date") or to_snap.get("snapshot_id") or "")
        if _ISO_DATE_RE.match(to_date):
            return baseline_snapshot_id[:10] >= to_date[:10]
    return False


def _serialize_poi_summary(poi: dict[str, Any], center_lat: float, center_lon: float) -> dict[str, Any]:
    dist = poi.get("distance_m")
    if dist is None:
        dist = haversine_m(center_lat, center_lon, float(poi["lat"]), float(poi["lon"]))
    return {
        "poi_id": str(poi.get("poi_id") or ""),
        "name": str(poi.get("name") or ""),
        "sub_category": str(poi.get("sub_category") or ""),
        "distance_m": round(float(dist), 1),
        "source": str(poi.get("source") or ""),
    }


def _parse_payload(raw_json: str) -> dict[str, Any]:
    if not raw_json:
        return {}
    try:
        parsed = json.loads(raw_json)
        return parsed if isinstance(parsed, dict) else {}
    except (ValueError, TypeError):
        return {}


def _format_indonesian_pct(delta: float) -> str:
    sign = "+" if delta > 0 else ""
    return f"{sign}{delta:.2f}%".replace(".", ",")


def _format_digest_email(user_name: str, entries: list[dict[str, Any]]) -> tuple[str, str]:
    greeting = f"Halo {user_name}," if user_name else "Halo,"
    base_url = os.getenv("APP_BASE_URL", "http://localhost:5173").rstrip("/")
    subject = f"Ringkasan Radar LokaPas: {len(entries)} pembaruan lokasi pantauan"

    lines = [
        greeting,
        "",
        "Berikut ringkasan perubahan kompetitor pada lokasi pantauan Anda di LokaPas:",
        "",
    ]
    for idx, entry in enumerate(entries, start=1):
        cat_label = _CATEGORY_LABELS_ID.get(entry["category"], entry["category"])
        delta_text = _format_indonesian_pct(entry["share_delta_pct"])
        lines.append(f"{idx}. {entry['monitor_label']} ({cat_label})")
        lines.append(f"   Periode snapshot: {entry['from_snapshot_id']} ke {entry['to_snapshot_id']}")
        lines.append(
            f"   Ringkasan: {entry['new_competitors_count']} kompetitor baru, "
            f"{entry['lost_competitors_count']} kompetitor tutup, "
            f"perubahan porsi pasar {delta_text}"
        )
        for comp in entry["new_competitors"]:
            name = comp.get("name") or "Kompetitor tanpa nama"
            dist_m = float(comp.get("distance_m") or 0.0)
            lines.append(f"   - Kompetitor baru: {name} ({dist_m:.0f} m)")
        for comp in entry["closed_competitors"]:
            name = comp.get("name") or "Kompetitor tanpa nama"
            dist_m = float(comp.get("distance_m") or 0.0)
            lines.append(f"   - Tidak lagi terdeteksi: {name} ({dist_m:.0f} m)")
        lines.append("")

    lines.extend(
        [
            f"Buka detail radar dan kelola lokasi pantauan di: {base_url}/proyek",
            "Anda dapat menonaktifkan pengingat email kapan saja dari pengaturan lokasi pantauan.",
        ]
    )
    return subject, "\n".join(lines)


def _generate_phase1_alerts(
    db_session: Session,
    spatial_service: SpatialService,
    snapshots: list[dict[str, str]],
    from_snapshot_id: str,
    to_snapshot_id: str,
) -> tuple[int, int]:
    monitors_checked = 0
    alerts_created = 0
    to_idx = next(
        idx for idx, snap in enumerate(snapshots) if str(snap.get("snapshot_id") or "") == to_snapshot_id
    )

    active_monitors = db_session.scalars(
        select(MonitoredLocation)
        .where(MonitoredLocation.is_active.is_(True))
        .order_by(MonitoredLocation.created_at.asc(), MonitoredLocation.id.asc())
    ).all()

    for monitor in active_monitors:
        if _is_baseline_at_or_after_target(monitor.baseline_snapshot_id, snapshots, to_idx):
            continue

        monitors_checked += 1

        existing = db_session.scalar(
            select(RadarAlert).where(
                RadarAlert.monitored_location_id == monitor.id,
                RadarAlert.from_snapshot_id == from_snapshot_id,
                RadarAlert.to_snapshot_id == to_snapshot_id,
            )
        )
        if existing is not None:
            if _should_advance_last_checked(monitor.last_checked_snapshot_id, snapshots, to_idx):
                monitor.last_checked_snapshot_id = to_snapshot_id
                db_session.commit()
            continue

        prev_pois = spatial_service.get_snapshot_pois(
            from_snapshot_id,
            monitor.category,
            monitor.lat,
            monitor.lon,
            monitor.radius_m,
        )
        curr_pois = spatial_service.get_snapshot_pois(
            to_snapshot_id,
            monitor.category,
            monitor.lat,
            monitor.lon,
            monitor.radius_m,
        )

        prev_comp = [p for p in prev_pois if str(p.get("role") or "").strip().upper() == "COMPETITOR"]
        curr_comp = [p for p in curr_pois if str(p.get("role") or "").strip().upper() == "COMPETITOR"]

        diff = diff_pois_between_snapshots(prev_comp, curr_comp)

        override_rows = db_session.scalars(
            select(PoiUserOverride).where(PoiUserOverride.monitored_location_id == monitor.id)
        ).all()
        override_map = {str(row.poi_id): row.override_status for row in override_rows}
        curr_override_map = dict(override_map)
        for prev_poi, curr_poi, _, _ in diff.matched_pairs:
            prev_id = str(prev_poi.get("poi_id") or "")
            curr_id = str(curr_poi.get("poi_id") or "")
            if (
                prev_id in override_map
                and curr_id
                and curr_id != prev_id
                and curr_id not in curr_override_map
            ):
                propagated_status = override_map[prev_id]
                try:
                    with db_session.begin_nested():
                        db_session.add(
                            PoiUserOverride(
                                monitored_location_id=monitor.id,
                                poi_id=curr_id,
                                override_status=propagated_status,
                                note=f"Auto-propagated from {prev_id}",
                            )
                        )
                        db_session.flush()
                    curr_override_map[curr_id] = propagated_status
                except IntegrityError:
                    existing_override = db_session.scalar(
                        select(PoiUserOverride).where(
                            PoiUserOverride.monitored_location_id == monitor.id,
                            PoiUserOverride.poi_id == curr_id,
                        )
                    )
                    if existing_override is not None:
                        curr_override_map[curr_id] = existing_override.override_status

        prev_share = compute_effective_market_share(
            monitor.lat,
            monitor.lon,
            prev_comp,
            overrides=override_map,
            radius_m=monitor.radius_m,
        )
        curr_share = compute_effective_market_share(
            monitor.lat,
            monitor.lon,
            curr_comp,
            overrides=curr_override_map,
            radius_m=monitor.radius_m,
        )
        share_delta_pct = round(curr_share - prev_share, 2)

        drop_threshold = abs(float(monitor.min_share_drop_pct))
        triggered_by_drop = (
            (drop_threshold == 0.0 and share_delta_pct < 0.0)
            or (drop_threshold > 0.0 and share_delta_pct <= -drop_threshold)
        )
        should_alert = len(diff.new_pois) >= 1 or triggered_by_drop

        alert_added = False
        if should_alert:
            payload = {
                "monitor_label": monitor.label,
                "h3_id": monitor.h3_id,
                "category": monitor.category,
                "prev_effective_share": prev_share,
                "curr_effective_share": curr_share,
                "new_competitors": [
                    _serialize_poi_summary(poi, monitor.lat, monitor.lon) for poi in diff.new_pois
                ],
                "closed_competitors": [
                    _serialize_poi_summary(poi, monitor.lat, monitor.lon) for poi in diff.closed_pois
                ],
            }
            alert = RadarAlert(
                monitored_location_id=monitor.id,
                from_snapshot_id=from_snapshot_id,
                to_snapshot_id=to_snapshot_id,
                new_competitors_count=len(diff.new_pois),
                lost_competitors_count=len(diff.closed_pois),
                share_delta_pct=share_delta_pct,
                payload_json=json.dumps(payload, ensure_ascii=False),
            )
            try:
                with db_session.begin_nested():
                    db_session.add(alert)
                    db_session.flush()
                alert_added = True
            except IntegrityError:
                logger.info(
                    "RadarAlert already exists for monitor=%s (%s -> %s); skipped duplicate.",
                    monitor.id,
                    from_snapshot_id,
                    to_snapshot_id,
                )

        if _should_advance_last_checked(monitor.last_checked_snapshot_id, snapshots, to_idx):
            monitor.last_checked_snapshot_id = to_snapshot_id
        db_session.commit()
        if alert_added:
            alerts_created += 1

    return monitors_checked, alerts_created


def _dispatch_phase2_digests(db_session: Session, mailer: Mailer) -> tuple[int, int]:
    rows = db_session.execute(
        select(RadarAlert, MonitoredLocation, User)
        .join(MonitoredLocation, RadarAlert.monitored_location_id == MonitoredLocation.id)
        .join(User, MonitoredLocation.user_id == User.id)
        .where(
            RadarAlert.sent_email_at.is_(None),
            MonitoredLocation.is_active.is_(True),
            MonitoredLocation.alert_enabled.is_(True),
            User.notification_email_enabled.is_(True),
        )
        .order_by(User.id.asc(), RadarAlert.created_at.asc(), MonitoredLocation.label.asc())
    ).all()

    grouped: dict[str, dict[str, Any]] = {}
    for alert, monitor, user in rows:
        bucket = grouped.get(user.id)
        if bucket is None:
            bucket = {
                "email": user.email,
                "full_name": user.full_name.strip(),
                "alerts": [],
                "entries": [],
            }
            grouped[user.id] = bucket

        payload = _parse_payload(alert.payload_json)
        bucket["alerts"].append(alert)
        bucket["entries"].append(
            {
                "monitor_label": monitor.label,
                "category": monitor.category,
                "from_snapshot_id": alert.from_snapshot_id,
                "to_snapshot_id": alert.to_snapshot_id,
                "new_competitors_count": alert.new_competitors_count,
                "lost_competitors_count": alert.lost_competitors_count,
                "share_delta_pct": alert.share_delta_pct,
                "new_competitors": payload.get("new_competitors") or [],
                "closed_competitors": payload.get("closed_competitors") or [],
            }
        )

    emails_sent = 0
    email_failures = 0

    for bucket in grouped.values():
        to_email = bucket["email"]
        subject, body_text = _format_digest_email(bucket["full_name"], bucket["entries"])
        try:
            mailer.send_email(to_email, subject, body_text)
            sent_at = datetime.now(timezone.utc)
            for alert in bucket["alerts"]:
                alert.sent_email_at = sent_at
            db_session.commit()
            emails_sent += 1
        except Exception as exc:
            logger.warning("Failed to send radar digest email to %s: %s", to_email, exc)
            db_session.rollback()
            email_failures += 1

    return emails_sent, email_failures


def run_radar_diff_cycle(
    db_session: Session,
    spatial_service: SpatialService,
    mailer: Mailer,
    to_snapshot_id: str | None = None,
) -> RadarRunSummary:
    """Run Phase 1 (snapshot diff & alert persistence) then Phase 2 (per-user email digest)."""
    snapshots = spatial_service.list_snapshots()
    from_snapshot_id, resolved_to = _resolve_snapshot_pair(snapshots, to_snapshot_id)

    monitors_checked = 0
    alerts_created = 0
    if from_snapshot_id is not None and resolved_to is not None:
        monitors_checked, alerts_created = _generate_phase1_alerts(
            db_session,
            spatial_service,
            snapshots,
            from_snapshot_id,
            resolved_to,
        )

    emails_sent, email_failures = _dispatch_phase2_digests(db_session, mailer)

    return RadarRunSummary(
        monitors_checked=monitors_checked,
        alerts_created=alerts_created,
        emails_sent=emails_sent,
        email_failures=email_failures,
        from_snapshot_id=from_snapshot_id,
        to_snapshot_id=resolved_to,
    )


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Run scheduled LokaPas radar snapshot diff and email digest worker."
    )
    parser.add_argument(
        "--to-snapshot-id",
        type=str,
        default=None,
        help="Target snapshot ID to diff against its immediately preceding snapshot (defaults to latest).",
    )
    parser.add_argument(
        "--duckdb-path",
        type=Path,
        default=None,
        help="Path to the GeoPulse DuckDB store (defaults to DUCKDB_PATH or data/processed/geopulse_solo.duckdb).",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> RadarRunSummary:
    if not logging.getLogger().handlers:
        logging.basicConfig(
            level=logging.INFO,
            format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        )

    args = _parse_args(argv)
    duckdb_path = args.duckdb_path or Path(os.getenv("DUCKDB_PATH", str(DEFAULT_DUCKDB_PATH)))
    if not duckdb_path.exists():
        raise FileNotFoundError(f"DuckDB store not found: {duckdb_path}")

    resolved_engine = init_db()
    spatial_service = SpatialService(duckdb_path)
    mailer = EmailMailer()
    try:
        with Session(resolved_engine, expire_on_commit=False) as db_session:
            summary = run_radar_diff_cycle(
                db_session=db_session,
                spatial_service=spatial_service,
                mailer=mailer,
                to_snapshot_id=args.to_snapshot_id,
            )
    except ValueError as exc:
        logger.error("%s", exc)
        print(f"[RADAR] Error: {exc}", file=sys.stderr)
        raise SystemExit(1) from exc
    finally:
        spatial_service.close()
        if db_url := os.getenv("DATABASE_URL"):
            dispose_runtime_engines(db_url)

    print(
        f"[RADAR] from={summary.from_snapshot_id} to={summary.to_snapshot_id} "
        f"| checked={summary.monitors_checked} alerts={summary.alerts_created} "
        f"| emails_sent={summary.emails_sent} email_failures={summary.email_failures}"
    )
    return summary


if __name__ == "__main__":
    main()
