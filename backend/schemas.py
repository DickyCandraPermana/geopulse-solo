"""Pydantic v2 request and response schemas for GeoPulse API."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

CategoryType = Literal["coffee_shop", "laundry", "minimarket"]


class CategoryMetrics(BaseModel):
    category: CategoryType
    label: str
    champion_model: str
    roc_auc: float
    pr_auc: float
    ndcg_at_10: float
    morans_i: float
    morans_p_value: float
    n_cells: int
    n_positive: int
    overture_release: str
    updated_at: str


class HealthResponse(BaseModel):
    status: str
    db_path: str
    categories: list[CategoryMetrics]


class HexCellSummary(BaseModel):
    h3_id: str
    zone_name: str
    kelurahan_name: str = ""
    commercial_zone_tier: str = "Zona C"
    perwali_nsr_jt: float = 2.2
    rdtr_comm_share: float = 0.0
    lat: float
    lon: float
    est_population: int
    target_count: int
    total_pois: int
    road_segments: int
    major_roads: int = 0
    bst_stops_500m: int = 0
    restricted_road_ratio: float = 0.0
    road_access_score: float = 0.0
    suitability_score: float
    cannibalization_risk: float
    post_entry_market_share: float
    net_feasibility: float
    decision_status: str


class HexgridResponse(BaseModel):
    category: CategoryType
    count: int
    cells: list[HexCellSummary]


class RoadsResponse(BaseModel):
    count: int
    geojson: dict[str, Any]


class ShapContribution(BaseModel):
    feature: str
    label: str
    value: float
    shap_value: float
    direction: Literal["positive", "negative"]


class NearbyPoi(BaseModel):
    poi_id: str
    name: str
    role: Literal["COMPETITOR", "DEMAND"]
    sub_category: str
    lat: float
    lon: float
    distance_m: float
    confidence: float
    source: str = ""
    address: str = ""
    phone: str = ""
    website: str = ""
    social: str = ""
    updated_at: str = ""


class InspectResponse(BaseModel):
    h3_id: str
    category: CategoryType
    zone_name: str
    kelurahan_name: str = ""
    kecamatan_name: str = ""
    commercial_zone_tier: str = "Zona C"
    commercial_zone_source: str = "rdtr_inferred"
    perwali_nsr_jt: float = 2.2
    rdtr_comm_share: float = 0.0
    rdtr_res_share: float = 0.0
    dist_ppk_km: float = 0.0
    bst_stops_500m: int = 0
    lat: float
    lon: float
    suitability_score: float
    cannibalization_risk: float
    post_entry_market_share: float
    captured_demand_post_entry: float
    net_feasibility: float
    decision_status: str
    target_count: int
    comp_count_1km_lto: int
    non_target_pois: int
    edu_count: int
    food_non_target: int
    retail_count: int
    office_health_count: int
    est_population: int
    wp_pop_2025: float = 0.0
    wp_youth_15_34: float = 0.0
    wp_youth_share: float = 0.0
    viirs_ntl_2025: float = 0.0
    kos_dorm_count: int
    dist_campus_km: float
    building_count: int
    res_buildings: int
    comm_buildings: int
    building_coverage: float
    road_segments: int
    major_roads: int
    residential_roads: int
    restricted_road_ratio: float
    huff_comp_index_lto: float
    demand_pull_2km: float
    supply_demand_ratio: float
    shap_base_value: float
    shap_contributions: list[ShapContribution]
    nearby_pois: list[NearbyPoi]


class CounterfactualRequest(BaseModel):
    h3_id: str
    category: CategoryType = "coffee_shop"
    max_shift_meters: int = Field(default=1000, ge=200, le=2500)


class CounterfactualCellSummary(BaseModel):
    h3_id: str
    zone_name: str
    lat: float
    lon: float
    suitability_score: float
    cannibalization_risk: float
    post_entry_market_share: float
    net_feasibility: float
    decision_status: str


class ShapDeltaItem(BaseModel):
    feature: str
    label: str
    delta_shap: float
    explanation: str


class CounterfactualResponse(BaseModel):
    category: CategoryType
    origin: CounterfactualCellSummary
    recommended_shift: CounterfactualCellSummary
    shift_distance_m: float
    est_travel_min: float
    net_gain: float
    risk_reduction: float
    market_share_gain: float
    captured_demand_gain_pct: float
    is_already_optimal: bool
    top_shap_deltas: list[ShapDeltaItem]


class ModelBenchmark(BaseModel):
    category: CategoryType
    model_name: str
    feature_set: str
    roc_auc: float
    pr_auc: float
    ndcg_at_10: float
    brier_score: float
    morans_i: float


class BoundaryResponse(BaseModel):
    name: str
    area_km2: float
    geojson: dict[str, Any]


class SearchResultItem(BaseModel):
    kind: Literal["zone", "poi"]
    label: str
    sublabel: str
    h3_id: str
    lat: float
    lon: float
