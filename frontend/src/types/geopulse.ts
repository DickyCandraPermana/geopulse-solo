export type CategoryType = "coffee_shop" | "laundry" | "minimarket";
export type RiskFilterType = "all" | "low" | "moderate" | "high";
export type MapModeType = "risk" | "roads";

export interface RoadsResponse {
  count: number;
  geojson: Record<string, unknown>;
}

export interface CategoryMetrics {
  category: CategoryType;
  label: string;
  champion_model: string;
  roc_auc: number;
  pr_auc: number;
  ndcg_at_10: number;
  morans_i: number;
  morans_p_value: number;
  n_cells: number;
  n_positive: number;
  overture_release: string;
  updated_at: string;
}

export interface HexCellSummary {
  h3_id: string;
  zone_name: string;
  kelurahan_name: string;
  commercial_zone_tier: string;
  perwali_nsr_jt: number;
  rdtr_comm_share: number;
  lat: number;
  lon: number;
  est_population: number;
  target_count: number;
  total_pois: number;
  road_segments: number;
  major_roads: number;
  bst_stops_500m: number;
  restricted_road_ratio: number;
  road_access_score: number;
  suitability_score: number;
  cannibalization_risk: number;
  post_entry_market_share: number;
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
  source: string;
  address: string;
  phone: string;
  website: string;
  social: string;
  updated_at: string;
}

export interface InspectResponse {
  h3_id: string;
  category: CategoryType;
  zone_name: string;
  kelurahan_name: string;
  kecamatan_name: string;
  commercial_zone_tier: string;
  commercial_zone_source: string;
  perwali_nsr_jt: number;
  rdtr_comm_share: number;
  rdtr_res_share: number;
  dist_ppk_km: number;
  bst_stops_500m: number;
  lat: number;
  lon: number;
  suitability_score: number;
  cannibalization_risk: number;
  post_entry_market_share: number;
  captured_demand_post_entry: number;
  net_feasibility: number;
  decision_status: string;
  target_count: number;
  comp_count_1km_lto: number;
  non_target_pois: number;
  edu_count: number;
  food_non_target: number;
  retail_count: number;
  office_health_count: number;
  est_population: number;
  wp_pop_2025: number;
  wp_youth_15_34: number;
  wp_youth_share: number;
  viirs_ntl_2025: number;
  kos_dorm_count: number;
  dist_campus_km: number;
  building_count: number;
  res_buildings: number;
  comm_buildings: number;
  building_coverage: number;
  road_segments: number;
  major_roads: number;
  residential_roads: number;
  restricted_road_ratio: number;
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
  post_entry_market_share: number;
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
  market_share_gain: number;
  captured_demand_gain_pct: number;
  is_already_optimal: boolean;
  top_shap_deltas: listOrArray<ShapDeltaItem>;
}

type listOrArray<T> = T[];

export interface ModelBenchmark {
  category: CategoryType;
  model_name: string;
  feature_set: string;
  roc_auc: number;
  pr_auc: number;
  ndcg_at_10: number;
  brier_score: number;
  morans_i: number;
}

export interface BoundaryResponse {
  name: string;
  area_km2: number;
  geojson: Record<string, unknown>;
}

export interface ShiftArrival {
  originH3Id: string;
  originZone: string;
  targetH3Id: string;
  distanceM: number;
  netGain: number;
  riskReduction: number;
}

export interface SearchResultItem {
  kind: "zone" | "poi";
  label: string;
  sublabel: string;
  h3_id: string;
  lat: number;
  lon: number;
}

export interface UserResponse {
  id: string;
  email: string;
  full_name: string;
  auth_provider: "email" | "google";
  notification_email_enabled: boolean;
  created_at: string;
}

export interface AuthTokenResponse {
  access_token: string;
  token_type: "bearer";
  expires_in: number;
  user: UserResponse;
}

export interface MagicLinkRequestResponse {
  status: "sent";
  message: string;
}

export type LocationStatus =
  | "incaran"
  | "survei"
  | "negosiasi"
  | "ditolak"
  | "sudah_buka";

export interface ProjectLocationResponse {
  id: string;
  project_id: string;
  h3_id: string;
  label: string;
  lat: number;
  lon: number;
  status: LocationStatus;
  asking_rent_idr_year: number | null;
  area_sqm: number | null;
  field_notes: string;
  baseline_snapshot_id: string | null;
  opened_at: string | null;
  is_monitored: boolean;
  monitored_location_id: string | null;
  perwali_nsr_jt: number | null;
  monthly_rent_idr: number | null;
  rent_per_sqm_year: number | null;
  rent_vs_nsr_ratio: number | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectResponse {
  id: string;
  user_id: string;
  name: string;
  category: CategoryType;
  notes: string;
  location_count: number;
  locations: ProjectLocationResponse[];
  created_at: string;
  updated_at: string;
}

export interface ProjectCreatePayload {
  name: string;
  category: CategoryType;
  notes?: string;
}

export interface ProjectUpdatePayload {
  name?: string;
  category?: CategoryType;
  notes?: string;
}

export interface ProjectLocationCreatePayload {
  h3_id: string;
  label: string;
  lat?: number;
  lon?: number;
  status?: LocationStatus;
  asking_rent_idr_year?: number | null;
  area_sqm?: number | null;
  field_notes?: string;
}

export interface ProjectLocationUpdatePayload {
  label?: string;
  lat?: number;
  lon?: number;
  status?: LocationStatus;
  asking_rent_idr_year?: number | null;
  area_sqm?: number | null;
  field_notes?: string;
}

export interface ImportLocalItemPayload {
  h3_id: string;
  label?: string;
}

export interface ImportLocalPayload {
  category: CategoryType;
  items: ImportLocalItemPayload[];
  project_id?: string;
}

export type OverrideStatus = "closed" | "misclassified" | "verified";

export interface MonitorCreatePayload {
  h3_id: string;
  category: CategoryType;
  label: string;
  lat?: number;
  lon?: number;
  radius_m?: number;
  alert_enabled?: boolean;
  min_share_drop_pct?: number;
}

export interface MonitorUpdatePayload {
  label?: string;
  radius_m?: number;
  alert_enabled?: boolean;
  min_share_drop_pct?: number;
  is_active?: boolean;
}

export interface MonitorResponse {
  id: string;
  user_id: string;
  project_location_id: string | null;
  h3_id: string;
  category: CategoryType;
  label: string;
  lat: number;
  lon: number;
  radius_m: number;
  baseline_snapshot_id: string | null;
  alert_enabled: boolean;
  is_active: boolean;
  min_share_drop_pct: number;
  last_checked_snapshot_id: string | null;
  created_at: string;
}

export interface PoiOverridePayload {
  poi_id: string;
  override_status: OverrideStatus;
  note?: string;
}

export interface PoiOverrideResponse {
  id: string;
  monitored_location_id: string;
  poi_id: string;
  override_status: OverrideStatus;
  note: string;
  created_at: string;
}

export interface RadarPoiItem {
  poi_id: string;
  name: string;
  role: "COMPETITOR" | "DEMAND";
  sub_category: string;
  lat: number;
  lon: number;
  distance_m: number;
  source: string;
  confidence: number;
  override_status: OverrideStatus | null;
}

export interface SnapshotCellMetricItem {
  snapshot_id: string;
  h3_id: string;
  category: CategoryType;
  suitability_score: number;
  cannibalization_risk: number;
  post_entry_market_share: number;
  net_feasibility: number;
  target_count: number;
  comp_count_1km_lto: number;
  demand_pull_2km: number;
  non_target_pois: number;
  kos_dorm_count: number;
  viirs_ntl: number;
}

export type MonitorRadarStatus = "waiting_next_snapshot" | "active";

export interface MonitorRadarResponse {
  monitor: MonitorResponse;
  status: MonitorRadarStatus;
  status_message: string;
  latest_snapshot_id: string;
  baseline_snapshot_id: string | null;
  comparison_snapshot_id: string | null;
  effective_market_share: number;
  baseline_market_share_current_raw: number;
  baseline_market_share: number | null;
  share_delta_pct: number | null;
  new_competitors_count: number;
  lost_competitors_count: number;
  new_pois: RadarPoiItem[];
  closed_pois: RadarPoiItem[];
  current_pois: RadarPoiItem[];
  overrides: PoiOverrideResponse[];
  history: SnapshotCellMetricItem[];
}

export interface RadarAlertResponse {
  id: string;
  monitored_location_id: string;
  monitor_label: string;
  from_snapshot_id: string;
  to_snapshot_id: string;
  new_competitors_count: number;
  lost_competitors_count: number;
  share_delta_pct: number;
  payload: Record<string, unknown>;
  read_at: string | null;
  sent_email_at: string | null;
  created_at: string;
}

export interface ForecastHistoryPoint {
  snapshot_id: string;
  snapshot_date: string;
  target_count: number;
  post_entry_market_share: number;
  suitability_score: number;
  net_feasibility: number;
}

export interface ForecastHorizonPoint {
  horizon_months: number;
  target_count_p10: number;
  target_count_p50: number;
  target_count_p90: number;
  share_p10: number;
  share_p50: number;
  share_p90: number;
}

export interface ForecastValidationSummary {
  model_name: string;
  backtest_smape: number;
  naive_smape: number;
  directional_accuracy: number;
  n_periods: number;
  is_validated: boolean;
}

export interface ForecastResponse {
  h3_id: string;
  category: CategoryType;
  forecast_available: boolean;
  reason: string;
  history: ForecastHistoryPoint[];
  horizons: ForecastHorizonPoint[];
  validation: ForecastValidationSummary | null;
}

