export type CategoryType = "coffee_shop" | "laundry" | "minimarket";
export type RiskFilterType = "all" | "low" | "moderate" | "high";

export interface CategoryMetrics {
  category: CategoryType;
  label: string;
  roc_auc: number;
  pr_auc: number;
  ndcg_at_10: number;
  morans_i: number;
  n_cells: number;
  n_positive: number;
  overture_release: string;
  updated_at: string;
}

export interface HexCellSummary {
  h3_id: string;
  zone_name: string;
  lat: number;
  lon: number;
  target_count: number;
  total_pois: number;
  road_segments: number;
  suitability_score: number;
  cannibalization_risk: number;
  net_feasibility: number;
  decision_status: string;
}

export interface HexgridResponse {
  category: CategoryType;
  count: number;
  cells: HexCellSummary[];
}

export interface ShapContribution {
  feature: string;
  label: string;
  value: number;
  shap_value: number;
  direction: "positive" | "negative";
}

export interface NearbyPoi {
  poi_id: string;
  name: string;
  role: "COMPETITOR" | "DEMAND";
  sub_category: string;
  lat: number;
  lon: number;
  distance_m: number;
  confidence: number;
}

export interface InspectResponse {
  h3_id: string;
  category: CategoryType;
  zone_name: string;
  lat: number;
  lon: number;
  suitability_score: number;
  cannibalization_risk: number;
  net_feasibility: number;
  decision_status: string;
  target_count: number;
  comp_count_1km_lto: number;
  non_target_pois: number;
  edu_count: number;
  food_non_target: number;
  retail_count: number;
  road_segments: number;
  major_roads: number;
  oneway_ratio: number;
  huff_comp_index_lto: number;
  demand_pull_2km: number;
  supply_demand_ratio: number;
  shap_base_value: number;
  shap_contributions: ShapContribution[];
  nearby_pois: NearbyPoi[];
}

export interface CounterfactualCellSummary {
  h3_id: string;
  zone_name: string;
  lat: number;
  lon: number;
  suitability_score: number;
  cannibalization_risk: number;
  net_feasibility: number;
  decision_status: string;
}

export interface ShapDeltaItem {
  feature: string;
  label: string;
  delta_shap: number;
  explanation: string;
}

export interface CounterfactualResponse {
  category: CategoryType;
  origin: CounterfactualCellSummary;
  recommended_shift: CounterfactualCellSummary;
  shift_distance_m: number;
  est_travel_min: number;
  net_gain: number;
  risk_reduction: number;
  top_shap_deltas: ShapDeltaItem[];
}
