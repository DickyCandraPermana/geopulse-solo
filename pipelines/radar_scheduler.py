"""Production radar scheduler with lock-safe atomic DuckDB swap."""

from __future__ import annotations

import argparse
import logging
import os
from pathlib import Path
import shutil
import signal
import sys
import threading

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from sqlalchemy.orm import Session  # noqa: E402

from backend.db import (  # noqa: E402
    create_engine_for_url,
    dispose_runtime_engines,
    init_db,
    resolve_engine,
)
from backend.services.mailer import EmailMailer, Mailer  # noqa: E402
from backend.services.spatial import SpatialService  # noqa: E402
from pipelines import run_radar_diff  # noqa: E402
from pipelines.run_radar_diff import DEFAULT_DUCKDB_PATH, RadarRunSummary  # noqa: E402

logger = logging.getLogger(__name__)


def atomic_swap_duckdb(src_built_path: Path, target_path: Path) -> None:
    """Atomically replace ``target_path`` with ``src_built_path`` via same-dir temp file."""
    src = Path(src_built_path)
    target = Path(target_path)
    if not src.exists():
        raise FileNotFoundError(f"Source DuckDB file not found: {src}")

    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target.with_suffix(".duckdb.tmp")
    try:
        shutil.copy2(src, tmp_path)
        with tmp_path.open("r+b") as fh:
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_path, target)
    except Exception:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        raise


def run_worker_cycle(
    duckdb_path: Path,
    database_url: str | None = None,
    *,
    to_snapshot_id: str | None = None,
    mailer: Mailer | None = None,
) -> RadarRunSummary:
    """Run one radar diff and email digest cycle using a read-only SpatialService."""
    resolved_duckdb = Path(duckdb_path)
    if not resolved_duckdb.exists():
        raise FileNotFoundError(f"DuckDB store not found: {resolved_duckdb}")

    prev_db_url = os.environ.get("DATABASE_URL")
    created_engine = None
    try:
        if database_url is not None:
            os.environ["DATABASE_URL"] = database_url
            created_engine = create_engine_for_url(database_url)
            resolved_engine = created_engine
        else:
            resolved_engine = resolve_engine()

        auto_create = os.getenv("AUTO_CREATE_TABLES", "true").strip().lower() in {
            "1",
            "true",
            "yes",
        }
        if auto_create:
            init_db(engine=resolved_engine)

        spatial_service = SpatialService(resolved_duckdb)
        resolved_mailer = mailer or EmailMailer()
        try:
            with Session(resolved_engine, expire_on_commit=False) as db_session:
                return run_radar_diff.run_radar_diff_cycle(
                    db_session=db_session,
                    spatial_service=spatial_service,
                    mailer=resolved_mailer,
                    to_snapshot_id=to_snapshot_id,
                )
        finally:
            spatial_service.close()
    finally:
        if created_engine is not None:
            created_engine.dispose()
            if prev_db_url is None:
                os.environ.pop("DATABASE_URL", None)
            else:
                os.environ["DATABASE_URL"] = prev_db_url
        elif database_url is None and (db_url := os.getenv("DATABASE_URL")):
            dispose_runtime_engines(db_url)


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Scheduled LokaPas radar worker with graceful SIGTERM/SIGINT shutdown."
    )
    parser.add_argument(
        "--once",
        action="store_true",
        help="Execute a single radar worker cycle and exit.",
    )
    parser.add_argument(
        "--interval-hours",
        type=float,
        default=24.0,
        help="Hours between scheduled radar cycles (default: 24).",
    )
    parser.add_argument(
        "--duckdb-path",
        type=Path,
        default=None,
        help="Path to the DuckDB store (defaults to DUCKDB_PATH or data/processed/geopulse_solo.duckdb).",
    )
    parser.add_argument(
        "--to-snapshot-id",
        type=str,
        default=None,
        help="Optional explicit target snapshot ID.",
    )
    return parser.parse_args(argv)


def main(
    argv: list[str] | None = None,
    *,
    stop_event: threading.Event | None = None,
) -> int:
    if not logging.getLogger().handlers:
        logging.basicConfig(
            level=logging.INFO,
            format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        )

    args = _parse_args(argv)
    if args.interval_hours <= 0:
        logger.error("--interval-hours must be > 0, got %s", args.interval_hours)
        return 2

    duckdb_path = args.duckdb_path or Path(os.getenv("DUCKDB_PATH", str(DEFAULT_DUCKDB_PATH)))
    shutdown = stop_event or threading.Event()

    prev_handlers: dict[int, object] = {}

    def _handle_signal(signum: int, _frame: object) -> None:
        logger.info("Received signal %s; stopping radar scheduler cleanly.", signum)
        shutdown.set()

    if threading.current_thread() is threading.main_thread():
        for sig in (signal.SIGTERM, signal.SIGINT):
            prev_handlers[sig] = signal.getsignal(sig)
            signal.signal(sig, _handle_signal)

    interval_seconds = args.interval_hours * 3600.0
    try:
        while not shutdown.is_set():
            try:
                summary = run_worker_cycle(
                    duckdb_path,
                    to_snapshot_id=args.to_snapshot_id,
                )
                logger.info(
                    "[RADAR] from=%s to=%s | checked=%d alerts=%d | emails_sent=%d email_failures=%d",
                    summary.from_snapshot_id,
                    summary.to_snapshot_id,
                    summary.monitors_checked,
                    summary.alerts_created,
                    summary.emails_sent,
                    summary.email_failures,
                )
            except Exception:
                logger.exception("Radar worker cycle failed.")
                if args.once:
                    return 1

            if args.once or shutdown.is_set():
                break

            shutdown.wait(timeout=interval_seconds)
    finally:
        for sig, handler in prev_handlers.items():
            signal.signal(sig, handler)  # type: ignore[arg-type]

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
