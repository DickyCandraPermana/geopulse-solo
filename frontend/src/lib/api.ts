import type {
  BoundaryResponse,
  CategoryMetrics,
  CategoryType,
  CounterfactualResponse,
  HexgridResponse,
  InspectResponse,
  ModelBenchmark,
  RiskFilterType,
  RoadsResponse,
  SearchResultItem,
} from "../types/geopulse";

const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? "";

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${url}`, init);
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`API ${res.status}: ${detail}`);
  }
  return res.json() as Promise<T>;
}

export function fetchCategories(): Promise<CategoryMetrics[]> {
  return requestJson<CategoryMetrics[]>("/api/v1/categories");
}

export function fetchBenchmarks(category?: CategoryType): Promise<ModelBenchmark[]> {
  const qs = category ? `?${new URLSearchParams({ category }).toString()}` : "";
  return requestJson<ModelBenchmark[]>(`/api/v1/benchmarks${qs}`);
}

export function fetchBoundary(): Promise<BoundaryResponse> {
  return requestJson<BoundaryResponse>("/api/v1/boundary");
}

export function fetchOfficialRoads(tier: "major" | "all" = "major"): Promise<RoadsResponse> {
  const params = new URLSearchParams({ tier });
  return requestJson<RoadsResponse>(`/api/v1/roads?${params.toString()}`);
}

export function searchLocations(
  query: string,
  limit = 8,
  signal?: AbortSignal
): Promise<SearchResultItem[]> {
  const params = new URLSearchParams({ q: query, limit: String(limit) });
  return requestJson<SearchResultItem[]>(`/api/v1/search?${params.toString()}`, { signal });
}

export function fetchHexgrid(
  category: CategoryType,
  riskFilter: RiskFilterType = "all",
  signal?: AbortSignal
): Promise<HexgridResponse> {
  const params = new URLSearchParams({ category, risk_filter: riskFilter });
  return requestJson<HexgridResponse>(`/api/v1/hexgrid?${params.toString()}`, { signal });
}

export function inspectCell(
  h3Id: string,
  category: CategoryType,
  signal?: AbortSignal
): Promise<InspectResponse> {
  const params = new URLSearchParams({ category });
  return requestJson<InspectResponse>(
    `/api/v1/inspect/${encodeURIComponent(h3Id)}?${params.toString()}`,
    { signal }
  );
}

export function findCounterfactual(
  h3Id: string,
  category: CategoryType,
  maxShiftMeters = 1000
): Promise<CounterfactualResponse> {
  return requestJson<CounterfactualResponse>("/api/v1/counterfactual", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      h3_id: h3Id,
      category,
      max_shift_meters: maxShiftMeters,
    }),
  });
}
