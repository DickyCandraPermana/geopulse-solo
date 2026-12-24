"""Pydantic v2 request and response schemas for GeoPulse API."""

from __future__ import annotations

from datetime import datetime
import re
from typing import Annotated, Any, Literal, Optional

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, field_validator, model_validator

_EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _normalize_and_validate_email(value: str) -> str:
    cleaned = value.strip().lower()
    if len(cleaned) > 320 or not _EMAIL_PATTERN.match(cleaned):
        raise ValueError("Format email tidak valid.")
    return cleaned


NormalizedEmail = Annotated[str, AfterValidator(_normalize_and_validate_email)]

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


class PersonaScoreItem(BaseModel):
    key: Literal["mahasiswa_gen_z", "pekerja_komuter", "nongkrong_malam", "warga_permukiman"]
    label: str
    age_band: str
    score: float
    reason: str


class DemographicProfile(BaseModel):
    radius_m: int = 1000
    total_pop_1km: int
    youth_15_34_1km: int
    adult_35_59_1km: int
    senior_60p_1km: int
    children_0_14_1km: int
    effective_market_share_pct: float
    effective_youth_15_34: int
    effective_adult_35_59: int
    effective_senior_60p: int
    primary_persona_key: Literal["mahasiswa_gen_z", "pekerja_komuter", "nongkrong_malam", "warga_permukiman"]
    primary_persona_label: str
    primary_persona_age_band: str
    primary_persona_reason: str
    persona_breakdown: list[PersonaScoreItem]


class EconomicsScenarioResult(BaseModel):
    scenario: Literal["konservatif", "moderat", "optimis"]
    label: str
    multiplier: float
    daily_units: float
    monthly_revenue_idr: int
    monthly_gross_profit_idr: int
    monthly_net_profit_idr: int
    payback_months: Optional[float] = None
    space_capacity_warning: bool = False


class UnitEconomicsSummary(BaseModel):
    unit_label: str
    uses_default_assumptions: bool
    initial_capex_idr: int
    monthly_opex_idr: int
    avg_ticket_idr: int
    cogs_pct: float
    demand_multiplier: float = 1.0
    gross_margin_per_unit_idr: int
    monthly_rent_idr: int
    monthly_fixed_cost_idr: int
    total_initial_investment_idr: int
    bep_units_per_day: float
    bep_monthly_revenue_idr: int
    max_healthy_rent_idr_year: int
    feasibility_status: Literal["perlu_input_sewa", "longgar", "ketat", "berat"]
    scenarios: list[EconomicsScenarioResult]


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
    wp_adult_35_59: float = 0.0
    wp_senior_60p: float = 0.0
    wp_youth_share: float = 0.0
    wp_pop_1km: float = 0.0
    wp_youth_15_34_1km: float = 0.0
    wp_adult_35_59_1km: float = 0.0
    wp_senior_60p_1km: float = 0.0
    demographic_profile: Optional[DemographicProfile] = None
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


class UserResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    email: str
    full_name: str
    auth_provider: Literal["email", "google"]
    notification_email_enabled: bool
    created_at: datetime


class AuthTokenResponse(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in: int
    user: UserResponse


class RegisterRequest(BaseModel):
    email: NormalizedEmail
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(default="", max_length=200)


class LoginRequest(BaseModel):
    email: NormalizedEmail
    password: str = Field(min_length=1, max_length=128)


class MagicLinkRequest(BaseModel):
    email: NormalizedEmail


class MagicLinkRequestResponse(BaseModel):
    status: Literal["sent"] = "sent"
    message: str


class MagicLinkVerifyRequest(BaseModel):
    token: str = Field(min_length=10, max_length=512)


class GoogleAuthRequest(BaseModel):
    id_token: str = Field(min_length=10)


class LogoutResponse(BaseModel):
    status: Literal["ok"] = "ok"


LocationStatus = Literal["incaran", "survei", "negosiasi", "ditolak", "sudah_buka"]


def _require_non_empty_text(value: Any, *, empty_msg: str, blank_msg: str) -> Any:
    if value is None:
        raise ValueError(empty_msg)
    if isinstance(value, str):
        cleaned = value.strip()
        if not cleaned:
            raise ValueError(blank_msg)
        return cleaned
    return value


def _clean_non_null_text(value: Any, *, empty_msg: str) -> Any:
    if value is None:
        raise ValueError(empty_msg)
    if isinstance(value, str):
        return value.strip()
    return value


def _normalize_project_name(value: Any) -> Any:
    return _require_non_empty_text(
        value,
        empty_msg="Nama proyek tidak boleh kosong.",
        blank_msg="Nama proyek wajib diisi.",
    )


def _normalize_project_notes(value: Any) -> Any:
    return _clean_non_null_text(value, empty_msg="Catatan proyek tidak boleh kosong.")


def _normalize_location_label(value: Any) -> Any:
    return _require_non_empty_text(
        value,
        empty_msg="Label lokasi tidak boleh kosong.",
        blank_msg="Label lokasi wajib diisi.",
    )


def _normalize_h3_id(value: Any) -> Any:
    return _require_non_empty_text(
        value,
        empty_msg="Kode sel H3 tidak boleh kosong.",
        blank_msg="Kode sel H3 wajib diisi.",
    )


def _normalize_field_notes(value: Any) -> Any:
    return _clean_non_null_text(value, empty_msg="Catatan lapangan tidak boleh kosong.")


class ProjectLocationCreate(BaseModel):
    h3_id: str = Field(min_length=1, max_length=32)
    label: str = Field(min_length=1, max_length=255)
    lat: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    lon: Optional[float] = Field(default=None, ge=-180.0, le=180.0)
    status: LocationStatus = "incaran"
    asking_rent_idr_year: Optional[int] = Field(default=None, ge=0)
    area_sqm: Optional[float] = Field(default=None, gt=0.0)
    initial_capex_idr: Optional[int] = Field(default=None, ge=0)
    monthly_opex_idr: Optional[int] = Field(default=None, ge=0)
    avg_ticket_idr: Optional[int] = Field(default=None, ge=1000)
    cogs_pct: Optional[float] = Field(default=None, ge=5.0, le=85.0)
    field_notes: str = Field(default="", max_length=5000)

    _clean_h3_id = field_validator("h3_id", mode="before")(_normalize_h3_id)
    _strip_label = field_validator("label", mode="before")(_normalize_location_label)
    _clean_notes = field_validator("field_notes", mode="before")(_normalize_field_notes)

    @field_validator("status", mode="before")
    @classmethod
    def _reject_null_status(cls, value: Any) -> Any:
        if value is None:
            raise ValueError("Status lokasi tidak boleh kosong.")
        return value


class ProjectLocationUpdate(BaseModel):
    label: Optional[str] = Field(default=None, min_length=1, max_length=255)
    lat: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    lon: Optional[float] = Field(default=None, ge=-180.0, le=180.0)
    status: Optional[LocationStatus] = None
    asking_rent_idr_year: Optional[int] = Field(default=None, ge=0)
    area_sqm: Optional[float] = Field(default=None, gt=0.0)
    initial_capex_idr: Optional[int] = Field(default=None, ge=0)
    monthly_opex_idr: Optional[int] = Field(default=None, ge=0)
    avg_ticket_idr: Optional[int] = Field(default=None, ge=1000)
    cogs_pct: Optional[float] = Field(default=None, ge=5.0, le=85.0)
    field_notes: Optional[str] = Field(default=None, max_length=5000)

    _strip_label = field_validator("label", mode="before")(_normalize_location_label)
    _clean_notes = field_validator("field_notes", mode="before")(_normalize_field_notes)

    @field_validator("status", mode="before")
    @classmethod
    def _reject_null_status(cls, value: Any) -> Any:
        if value is None:
            raise ValueError("Status lokasi tidak boleh kosong.")
        return value

    @field_validator("lat", "lon", mode="before")
    @classmethod
    def _reject_null_coords(cls, value: Any) -> Any:
        if value is None:
            raise ValueError("Koordinat lokasi tidak boleh kosong.")
        return value


class ImportLocalItem(BaseModel):
    h3_id: str = Field(min_length=1, max_length=32)
    label: Optional[str] = Field(default=None, max_length=255)

    _clean_h3_id = field_validator("h3_id", mode="before")(_normalize_h3_id)

    @field_validator("label", mode="before")
    @classmethod
    def _clean_optional_label(cls, value: Any) -> Any:
        if isinstance(value, str):
            return value.strip()
        return value


class ImportLocalRequest(BaseModel):
    category: CategoryType
    items: list[ImportLocalItem] = Field(default_factory=list, max_length=200)
    project_id: Optional[str] = None


class ProjectLocationResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    project_id: str
    h3_id: str
    label: str
    lat: float
    lon: float
    status: LocationStatus
    asking_rent_idr_year: Optional[int] = None
    area_sqm: Optional[float] = None
    initial_capex_idr: Optional[int] = None
    monthly_opex_idr: Optional[int] = None
    avg_ticket_idr: Optional[int] = None
    cogs_pct: Optional[float] = None
    field_notes: str = ""
    baseline_snapshot_id: Optional[str] = None
    opened_at: Optional[datetime] = None
    is_monitored: bool = False
    monitored_location_id: Optional[str] = None
    perwali_nsr_jt: Optional[float] = None
    monthly_rent_idr: Optional[int] = None
    rent_per_sqm_year: Optional[float] = None
    rent_vs_nsr_ratio: Optional[float] = None
    unit_economics: Optional[UnitEconomicsSummary] = None
    demographic_profile: Optional[DemographicProfile] = None
    created_at: datetime
    updated_at: datetime


class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    category: CategoryType
    notes: str = Field(default="", max_length=5000)

    _strip_name = field_validator("name", mode="before")(_normalize_project_name)
    _clean_notes = field_validator("notes", mode="before")(_normalize_project_notes)


class ProjectUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    category: Optional[CategoryType] = None
    notes: Optional[str] = Field(default=None, max_length=5000)

    _strip_name = field_validator("name", mode="before")(_normalize_project_name)
    _clean_notes = field_validator("notes", mode="before")(_normalize_project_notes)

    @field_validator("category", mode="before")
    @classmethod
    def _reject_null_category(cls, value: Any) -> Any:
        if value is None:
            raise ValueError("Kategori proyek tidak boleh kosong.")
        return value


class ProjectResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    user_id: str
    name: str
    category: CategoryType
    notes: str
    location_count: int = 0
    locations: list[ProjectLocationResponse] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


OverrideStatus = Literal["closed", "misclassified", "verified"]


def _reject_null_value(value: Any, msg: str) -> Any:
    if value is None:
        raise ValueError(msg)
    return value


class MonitorCreate(BaseModel):
    h3_id: str = Field(min_length=1, max_length=32)
    category: CategoryType
    label: str = Field(min_length=1, max_length=255)
    lat: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    lon: Optional[float] = Field(default=None, ge=-180.0, le=180.0)
    radius_m: int = Field(default=1000, ge=200, le=5000)
    alert_enabled: bool = True
    min_share_drop_pct: float = Field(default=2.0, ge=0.0, le=100.0)

    _clean_h3_id = field_validator("h3_id", mode="before")(_normalize_h3_id)
    _strip_label = field_validator("label", mode="before")(_normalize_location_label)

    @model_validator(mode="after")
    def _validate_paired_coordinates(self) -> "MonitorCreate":
        if (self.lat is None) != (self.lon is None):
            raise ValueError("Koordinat lintang dan bujur harus diisi bersamaan.")
        return self


class MonitorUpdate(BaseModel):
    label: Optional[str] = Field(default=None, min_length=1, max_length=255)
    radius_m: Optional[int] = Field(default=None, ge=200, le=5000)
    alert_enabled: Optional[bool] = None
    min_share_drop_pct: Optional[float] = Field(default=None, ge=0.0, le=100.0)
    is_active: Optional[bool] = None

    _strip_label = field_validator("label", mode="before")(_normalize_location_label)

    @field_validator("radius_m", mode="before")
    @classmethod
    def _reject_null_radius(cls, value: Any) -> Any:
        return _reject_null_value(value, "Radius pantauan tidak boleh kosong.")

    @field_validator("alert_enabled", mode="before")
    @classmethod
    def _reject_null_alert_enabled(cls, value: Any) -> Any:
        return _reject_null_value(value, "Status pengingat tidak boleh kosong.")

    @field_validator("min_share_drop_pct", mode="before")
    @classmethod
    def _reject_null_min_drop(cls, value: Any) -> Any:
        return _reject_null_value(value, "Ambang penurunan pangsa tidak boleh kosong.")

    @field_validator("is_active", mode="before")
    @classmethod
    def _reject_null_is_active(cls, value: Any) -> Any:
        return _reject_null_value(value, "Status aktif pantauan tidak boleh kosong.")


class MonitorResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    user_id: str
    project_location_id: Optional[str] = None
    h3_id: str
    category: CategoryType
    label: str
    lat: float
    lon: float
    radius_m: int
    baseline_snapshot_id: Optional[str] = None
    alert_enabled: bool
    is_active: bool
    min_share_drop_pct: float
    last_checked_snapshot_id: Optional[str] = None
    created_at: datetime


class PoiOverrideRequest(BaseModel):
    poi_id: str = Field(min_length=1, max_length=255)
    override_status: OverrideStatus
    note: str = Field(default="", max_length=2000)

    @field_validator("poi_id", mode="before")
    @classmethod
    def _clean_poi_id(cls, value: Any) -> Any:
        return _require_non_empty_text(
            value,
            empty_msg="ID POI tidak boleh kosong.",
            blank_msg="ID POI wajib diisi.",
        )

    @field_validator("note", mode="before")
    @classmethod
    def _clean_override_note(cls, value: Any) -> Any:
        return _clean_non_null_text(value, empty_msg="Catatan override tidak boleh kosong.")


class PoiOverrideResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    monitored_location_id: str
    poi_id: str
    override_status: OverrideStatus
    note: str
    created_at: datetime


class RadarPoiItem(BaseModel):
    poi_id: str
    name: str
    role: Literal["COMPETITOR", "DEMAND"]
    sub_category: str
    lat: float
    lon: float
    distance_m: float
    source: str = ""
    confidence: float = 0.0
    override_status: Optional[OverrideStatus] = None


class SnapshotCellMetricItem(BaseModel):
    snapshot_id: str
    h3_id: str
    category: CategoryType
    suitability_score: float
    cannibalization_risk: float
    post_entry_market_share: float
    net_feasibility: float
    target_count: int
    comp_count_1km_lto: int
    demand_pull_2km: float
    non_target_pois: int
    kos_dorm_count: int
    viirs_ntl: float


class MonitorRadarResponse(BaseModel):
    monitor: MonitorResponse
    status: Literal["waiting_next_snapshot", "active"]
    status_message: str
    latest_snapshot_id: str
    baseline_snapshot_id: Optional[str] = None
    comparison_snapshot_id: Optional[str] = None
    effective_market_share: float
    baseline_market_share_current_raw: float
    baseline_market_share: Optional[float] = None
    share_delta_pct: Optional[float] = None
    new_competitors_count: int = 0
    lost_competitors_count: int = 0
    new_pois: list[RadarPoiItem] = Field(default_factory=list)
    closed_pois: list[RadarPoiItem] = Field(default_factory=list)
    current_pois: list[RadarPoiItem] = Field(default_factory=list)
    overrides: list[PoiOverrideResponse] = Field(default_factory=list)
    history: list[SnapshotCellMetricItem] = Field(default_factory=list)


class RadarAlertResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    monitored_location_id: str
    monitor_label: str = ""
    from_snapshot_id: str
    to_snapshot_id: str
    new_competitors_count: int
    lost_competitors_count: int
    share_delta_pct: float
    payload: dict[str, Any] = Field(default_factory=dict)
    read_at: Optional[datetime] = None
    sent_email_at: Optional[datetime] = None
    created_at: datetime


class ForecastHistoryPoint(BaseModel):
    snapshot_id: str
    snapshot_date: str
    target_count: int
    post_entry_market_share: float
    suitability_score: float
    net_feasibility: float


class ForecastHorizonPoint(BaseModel):
    horizon_months: int
    target_count_p10: float
    target_count_p50: float
    target_count_p90: float
    share_p10: float
    share_p50: float
    share_p90: float


class ForecastValidationSummary(BaseModel):
    model_name: str
    backtest_smape: float
    naive_smape: float
    directional_accuracy: float
    n_periods: int
    is_validated: bool


class ForecastResponse(BaseModel):
    h3_id: str
    category: CategoryType
    forecast_available: bool
    reason: str
    history: list[ForecastHistoryPoint] = Field(default_factory=list)
    horizons: list[ForecastHorizonPoint] = Field(default_factory=list)
    validation: Optional[ForecastValidationSummary] = None
