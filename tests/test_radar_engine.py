"""Unit tests for fuzzy POI diff matching and override-aware Huff recalculation."""

from __future__ import annotations

from backend.services.radar import (
    HUFF_BETA,
    HUFF_RADIUS_KM,
    HUFF_SELF_DIST_KM,
    compute_effective_market_share,
    diff_pois_between_snapshots,
    jaro_winkler_similarity,
    normalize_poi_name,
)


def test_fuzzy_matcher_absorbs_25m_shift_and_punctuation_drift():
    prev = [
        {
            "poi_id": "p1",
            "name": "Kopi Tuku Solo",
            "sub_category": "coffee_shop",
            "lat": -7.56750,
            "lon": 110.81800,
        }
    ]
    curr = [
        {
            "poi_id": "p1_new",
            "name": "Kopi Tuku - Solo",
            "sub_category": "coffee_shop",
            "lat": -7.56770,
            "lon": 110.81810,
        },
        {
            "poi_id": "p2",
            "name": "Kedai Senja",
            "sub_category": "coffee_shop",
            "lat": -7.56800,
            "lon": 110.81850,
        },
    ]
    diff = diff_pois_between_snapshots(prev, curr)
    assert [p["poi_id"] for p in diff.new_pois] == ["p2"]
    assert diff.closed_pois == []
    assert len(diff.matched_pairs) == 1
    b_poi, c_poi, sim, dist_m = diff.matched_pairs[0]
    assert b_poi["poi_id"] == "p1"
    assert c_poi["poi_id"] == "p1_new"
    assert sim == 1.0
    assert dist_m <= 50.0


def test_user_override_closed_increases_effective_market_share():
    pois = [
        {"poi_id": "c1", "lat": -7.5676, "lon": 110.8181, "role": "COMPETITOR"},
        {"poi_id": "c2", "lat": -7.5682, "lon": 110.8185, "role": "COMPETITOR"},
    ]
    base_share = compute_effective_market_share(-7.5675, 110.8180, pois, overrides={})
    overridden_share = compute_effective_market_share(
        -7.5675, 110.8180, pois, overrides={"c1": "closed"}
    )
    assert overridden_share > base_share


def test_fuzzy_matcher_rejects_pair_beyond_50m_radius():
    # ~78m north shift with identical name should not match under 50m radius
    prev = [
        {
            "poi_id": "p1",
            "name": "Kopi Nalar Solo",
            "sub_category": "coffee_shop",
            "lat": -7.56750,
            "lon": 110.81800,
        }
    ]
    curr = [
        {
            "poi_id": "p1_far",
            "name": "Kopi Nalar Solo",
            "sub_category": "coffee_shop",
            "lat": -7.56820,
            "lon": 110.81800,
        }
    ]
    diff = diff_pois_between_snapshots(prev, curr)
    assert diff.matched_pairs == []
    assert [p["poi_id"] for p in diff.closed_pois] == ["p1"]
    assert [p["poi_id"] for p in diff.new_pois] == ["p1_far"]


def test_fuzzy_matcher_rejects_different_sub_category():
    prev = [
        {
            "poi_id": "p1",
            "name": "Berkah Jaya",
            "sub_category": "coffee_shop",
            "lat": -7.56750,
            "lon": 110.81800,
        }
    ]
    curr = [
        {
            "poi_id": "p2",
            "name": "Berkah Jaya",
            "sub_category": "laundry",
            "lat": -7.56755,
            "lon": 110.81805,
        }
    ]
    diff = diff_pois_between_snapshots(prev, curr)
    assert diff.matched_pairs == []
    assert len(diff.closed_pois) == 1
    assert len(diff.new_pois) == 1


def test_fuzzy_matcher_handles_unnamed_pois_safely():
    prev = [
        {
            "poi_id": "u1",
            "name": "  ---  ",
            "sub_category": "coffee_shop",
            "lat": -7.56750,
            "lon": 110.81800,
        },
        {
            "poi_id": "u2",
            "name": "",
            "sub_category": "coffee_shop",
            "lat": -7.56750,
            "lon": 110.81800,
        },
    ]
    curr = [
        {
            "poi_id": "u1_curr",
            "name": "",
            "sub_category": "coffee_shop",
            "lat": -7.56755,
            "lon": 110.81800,
        },
        {
            "poi_id": "u2_far",
            "name": "",
            "sub_category": "coffee_shop",
            "lat": -7.56785,
            "lon": 110.81800,
        },
    ]
    diff = diff_pois_between_snapshots(prev, curr)
    assert len(diff.matched_pairs) == 1
    assert diff.matched_pairs[0][1]["poi_id"] == "u1_curr"
    assert [p["poi_id"] for p in diff.new_pois] == ["u2_far"]
    assert len(diff.closed_pois) == 1


def test_fuzzy_matcher_greedy_one_to_one_prefers_higher_similarity():
    prev = [
        {
            "poi_id": "b1",
            "name": "Kopi Kenangan",
            "sub_category": "coffee_shop",
            "lat": -7.56750,
            "lon": 110.81800,
        },
        {
            "poi_id": "b2",
            "name": "Kopi Kenangan Mantan",
            "sub_category": "coffee_shop",
            "lat": -7.56755,
            "lon": 110.81805,
        },
    ]
    curr = [
        {
            "poi_id": "c1",
            "name": "Kopi Kenangan Mantan",
            "sub_category": "coffee_shop",
            "lat": -7.56752,
            "lon": 110.81802,
        }
    ]
    diff = diff_pois_between_snapshots(prev, curr)
    assert len(diff.matched_pairs) == 1
    assert diff.matched_pairs[0][0]["poi_id"] == "b2"
    assert [p["poi_id"] for p in diff.closed_pois] == ["b1"]
    assert diff.new_pois == []


def test_user_override_misclassified_and_out_of_radius_and_demand_handling():
    assert HUFF_RADIUS_KM == 1.0
    assert HUFF_SELF_DIST_KM == 0.10
    assert HUFF_BETA == 2.5

    pois = [
        {"poi_id": "c1", "lat": -7.5676, "lon": 110.8181, "role": "COMPETITOR"},
        {"poi_id": "d1", "lat": -7.5676, "lon": 110.8181, "role": "DEMAND"},
        # ~1.33 km south (> 1000 m), must be ignored
        {"poi_id": "c_far", "lat": -7.5795, "lon": 110.8180, "role": "COMPETITOR"},
    ]
    base_share = compute_effective_market_share(-7.5675, 110.8180, pois, overrides={})
    # Removing c_far should produce the exact same market share as including it
    without_far = compute_effective_market_share(-7.5675, 110.8180, pois[:2], overrides={})
    assert base_share == without_far
    assert 0.0 < base_share < 100.0

    # Marking c1 as misclassified leaves zero effective competitors -> 100.0%
    misclassified_share = compute_effective_market_share(
        -7.5675, 110.8180, pois, overrides={"c1": "misclassified"}
    )
    assert misclassified_share == 100.0


def test_normalize_and_jaro_winkler_basics():
    assert normalize_poi_name("  Kopi Tuku - Solo! ") == "kopi tuku solo"
    assert normalize_poi_name("Warung_Mbak@Sri") == "warung mbak sri"
    assert jaro_winkler_similarity("kopi tuku", "kopi tuku") == 1.0
    assert jaro_winkler_similarity("kopi tuku", "") == 0.0
    assert jaro_winkler_similarity("kopi kenangan", "kopi kenagan") > 0.90
