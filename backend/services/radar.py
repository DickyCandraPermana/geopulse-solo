"""Fuzzy POI snapshot diff matcher and override-aware Huff market-share engine."""

from __future__ import annotations

from dataclasses import dataclass
import re

from backend.services.spatial import haversine_m

HUFF_RADIUS_KM = 1.0
HUFF_SELF_DIST_KM = 0.10
HUFF_BETA = 2.5

_UNNAMED_MATCH_RADIUS_M = 15.0
_SUPPRESSED_OVERRIDE_STATUSES = frozenset({"closed", "misclassified"})
_NON_ALNUM_RE = re.compile(r"[^\w]|_")


@dataclass
class PoiDiffResult:
    """Result of 1-to-1 fuzzy spatial-name matching between two POI snapshots."""

    new_pois: list[dict]
    closed_pois: list[dict]
    matched_pairs: list[tuple[dict, dict, float, float]]


def normalize_poi_name(name: str) -> str:
    """Lowercase a POI name, replace punctuation with spaces, and collapse whitespace."""
    cleaned = _NON_ALNUM_RE.sub(" ", str(name or "").lower())
    return " ".join(cleaned.split())


def jaro_winkler_similarity(a: str, b: str) -> float:
    """Compute pure-Python Jaro-Winkler similarity in [0.0, 1.0]."""
    if a == b:
        return 1.0
    len_a, len_b = len(a), len(b)
    if len_a == 0 or len_b == 0:
        return 0.0

    match_dist = max(0, max(len_a, len_b) // 2 - 1)
    a_matched = [False] * len_a
    b_matched = [False] * len_b
    matches = 0

    for i, ch_a in enumerate(a):
        start = max(0, i - match_dist)
        end = min(len_b, i + match_dist + 1)
        for j in range(start, end):
            if not b_matched[j] and ch_a == b[j]:
                a_matched[i] = True
                b_matched[j] = True
                matches += 1
                break

    if matches == 0:
        return 0.0

    transpositions = 0
    b_idx = 0
    for i in range(len_a):
        if not a_matched[i]:
            continue
        while not b_matched[b_idx]:
            b_idx += 1
        if a[i] != b[b_idx]:
            transpositions += 1
        b_idx += 1

    jaro = (
        (matches / len_a)
        + (matches / len_b)
        + ((matches - transpositions / 2.0) / matches)
    ) / 3.0

    if jaro < 0.7:
        return min(1.0, max(0.0, jaro))

    prefix = 0
    max_prefix = min(4, len_a, len_b)
    while prefix < max_prefix and a[prefix] == b[prefix]:
        prefix += 1

    winkler = jaro + prefix * 0.1 * (1.0 - jaro)
    return min(1.0, max(0.0, winkler))


def _prep_poi(poi: dict) -> tuple[str, str, str, float, float]:
    norm_name = normalize_poi_name(str(poi.get("name") or ""))
    role = str(poi.get("role") or "").strip().upper()
    sub_category = str(poi.get("sub_category") or "").strip().lower()
    return norm_name, role, sub_category, float(poi["lat"]), float(poi["lon"])


def diff_pois_between_snapshots(
    baseline_pois: list[dict],
    current_pois: list[dict],
    match_radius_m: float = 50.0,
    min_name_sim: float = 0.85,
) -> PoiDiffResult:
    """Pair baseline and current POIs via spatial proximity and fuzzy name similarity."""
    prepped_base = [_prep_poi(p) for p in baseline_pois]
    prepped_curr = [_prep_poi(p) for p in current_pois]

    candidates: list[tuple[float, float, int, int, float]] = []
    for b_idx, (b_name, b_role, b_sub, b_lat, b_lon) in enumerate(prepped_base):
        for c_idx, (c_name, c_role, c_sub, c_lat, c_lon) in enumerate(prepped_curr):
            if b_role and c_role and b_role != c_role:
                continue
            if b_sub and c_sub and b_sub != c_sub:
                continue

            dist_m = haversine_m(b_lat, b_lon, c_lat, c_lon)
            if dist_m > match_radius_m:
                continue

            if b_name and c_name:
                sim = jaro_winkler_similarity(b_name, c_name)
                if sim < min_name_sim:
                    continue
            elif not b_name and not c_name:
                if not (b_sub and c_sub) or dist_m > min(_UNNAMED_MATCH_RADIUS_M, match_radius_m):
                    continue
                sim = 1.0
            else:
                continue

            candidates.append((-sim, dist_m, b_idx, c_idx, sim))

    candidates.sort(key=lambda item: (item[0], item[1], item[2], item[3]))

    matched_b: set[int] = set()
    matched_c: set[int] = set()
    matched_pairs: list[tuple[dict, dict, float, float]] = []

    for _, dist_m, b_idx, c_idx, sim in candidates:
        if b_idx in matched_b or c_idx in matched_c:
            continue
        matched_b.add(b_idx)
        matched_c.add(c_idx)
        matched_pairs.append(
            (baseline_pois[b_idx], current_pois[c_idx], round(sim, 6), round(dist_m, 2))
        )

    closed_pois = [p for idx, p in enumerate(baseline_pois) if idx not in matched_b]
    new_pois = [p for idx, p in enumerate(current_pois) if idx not in matched_c]
    return PoiDiffResult(new_pois=new_pois, closed_pois=closed_pois, matched_pairs=matched_pairs)


def compute_effective_market_share(
    center_lat: float,
    center_lon: float,
    target_pois: list[dict],
    demand_pull_2km: float = 0.0,
    overrides: dict[str, str] | None = None,
    radius_m: float = HUFF_RADIUS_KM * 1000.0,
) -> float:
    """Recompute post-entry True Huff market share (%) excluding suppressed or out-of-radius POIs."""
    del demand_pull_2km  # Accepted for caller signature parity; share ratio is purely supply-relative.
    active_overrides = overrides or {}

    u_self = HUFF_SELF_DIST_KM ** (-HUFF_BETA)
    u_comp = 0.0

    for poi in target_pois:
        raw_id = poi.get("poi_id")
        poi_id = str(raw_id) if raw_id is not None else ""
        override_status = str(active_overrides.get(poi_id) or "").strip().lower()
        if override_status in _SUPPRESSED_OVERRIDE_STATUSES:
            continue
        if str(poi.get("role") or "").strip().upper() == "DEMAND":
            continue

        dist_m = haversine_m(center_lat, center_lon, float(poi["lat"]), float(poi["lon"]))
        if dist_m > radius_m:
            continue

        u_comp += ((dist_m / 1000.0) + HUFF_SELF_DIST_KM) ** (-HUFF_BETA)

    share_pct = 100.0 * u_self / (u_self + u_comp)
    return round(max(0.0, min(100.0, share_pct)), 2)
