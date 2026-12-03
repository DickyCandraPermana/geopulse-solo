"""Pydantic v2 request and response schemas for GeoPulse API."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

CategoryType = Literal["coffee_shop", "laundry", "minimarket"]


class CategoryMetrics(BaseModel):
    category: CategoryType
    label: str
    roc_auc: float
    pr_auc: float
    ndcg_at_10: float
    morans_i: float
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
    lat: float
    lon: float
    target_count: int
    total_pois: int
    road_segments: int
    suitability_score: float
    cannibalization_risk: float
    net_feasibility: float
    decision_status: str


class HexgridResponse(BaseModel):
    category: CategoryType
    count: int
    cells: list[HexCellSummary]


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


class InspectResponse(BaseModel):
    h3_id: str
    category: CategoryType
    zone_name: str
    lat: float
    lon: float
    suitability_score: float
    cannibalization_risk: float
    net_feasibility: float
    decision_status: str
    target_count: int
    comp_count_1km_lto: int
    non_target_pois: int
    edu_count: int
    food_non_target: int
    retail_count: int
    road_segments: int
    major_roads: int
    oneway_ratio: float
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
    top_shap_deltas: list[ShapDeltaItem]
