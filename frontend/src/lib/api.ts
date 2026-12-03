import type {
  CategoryMetrics,
  CategoryType,
  CounterfactualResponse,
  HexgridResponse,
  InspectResponse,
  RiskFilterType,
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

export function fetchHexgrid(
  category: CategoryType,
  riskFilter: RiskFilterType = "all"
): Promise<HexgridResponse> {
  const params = new URLSearchParams({ category, risk_filter: riskFilter });
  return requestJson<HexgridResponse>(`/api/v1/hexgrid?${params.toString()}`);
}

export function inspectCell(
  h3Id: string,
  category: CategoryType
): Promise<InspectResponse> {
  const params = new URLSearchParams({ category });
  return requestJson<InspectResponse>(`/api/v1/inspect/${encodeURIComponent(h3Id)}?${params.toString()}`);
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
