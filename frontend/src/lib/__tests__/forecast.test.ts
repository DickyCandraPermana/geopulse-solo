import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildForecastChartGeometry,
  fetchCellForecast,
  getForecastBannerCopy,
  isForecastAbortError,
} from "../forecast";
import type { ForecastHistoryPoint, ForecastHorizonPoint, ForecastResponse } from "../../types/geopulse";

describe("getForecastBannerCopy", () => {
  it("shows transparent unavailable notice without fake projections when unvalidated", () => {
    const copy = getForecastBannerCopy({
      h3_id: "898c0000000ffff",
      category: "coffee_shop",
      forecast_available: false,
      reason: "Tersedia 2 dari minimal 6 periode historis.",
      history: [],
      horizons: [],
      validation: null,
    });
    expect(copy.showChart).toBe(false);
    expect(copy.message).toContain("2 dari minimal 6 periode");
    expect(copy.title).not.toContain("\u2014");
    expect(copy.message).not.toContain("\u2014");
    expect(copy.badgeText).not.toContain("\u2014");
  });

  it("uses fallback copy mentioning minimal 6 periode when reason is empty", () => {
    const copy = getForecastBannerCopy({
      h3_id: "898c0000000ffff",
      category: "laundry",
      forecast_available: false,
      reason: "   ",
      history: [],
      horizons: [],
      validation: null,
    });
    expect(copy.showChart).toBe(false);
    expect(copy.message).toContain("minimal 6 periode");
    expect(copy.title + copy.message + copy.badgeText).not.toContain("\u2014");
  });

  it("does not show chart when forecast_available is true but horizons is empty", () => {
    const copy = getForecastBannerCopy({
      h3_id: "898c0000000ffff",
      category: "minimarket",
      forecast_available: true,
      reason: "Proyeksi tervalidasi.",
      history: [],
      horizons: [],
      validation: null,
    });
    expect(copy.showChart).toBe(false);
  });

  it("returns showChart true and validated badge when forecast_available and horizons exist", () => {
    const copy = getForecastBannerCopy({
      h3_id: "898c0000000ffff",
      category: "coffee_shop",
      forecast_available: true,
      reason: "Lolos uji historis walk-forward.",
      history: [],
      horizons: [
        {
          horizon_months: 3,
          target_count_p10: 2,
          target_count_p50: 3,
          target_count_p90: 4,
          share_p10: 18,
          share_p50: 22,
          share_p90: 26,
        },
      ],
      validation: {
        model_name: "HistGBR-Panel-Quantile",
        backtest_smape: 9.2,
        naive_smape: 15.1,
        directional_accuracy: 0.82,
        n_periods: 8,
        is_validated: true,
      },
    });
    expect(copy.showChart).toBe(true);
    expect(copy.badgeText).toContain("Tervalidasi");
    expect(copy.badgeText).toContain("8 periode");
    expect(copy.title + copy.message + copy.badgeText).not.toContain("\u2014");
  });
});

describe("buildForecastChartGeometry", () => {
  const sampleHistory: ForecastHistoryPoint[] = [
    {
      snapshot_id: "2024-01-01",
      snapshot_date: "2024-01-01",
      target_count: 2,
      post_entry_market_share: 30.0,
      suitability_score: 62,
      net_feasibility: 58,
    },
    {
      snapshot_id: "2024-04-01",
      snapshot_date: "2024-04-01",
      target_count: 3,
      post_entry_market_share: 27.5,
      suitability_score: 64,
      net_feasibility: 57,
    },
    {
      snapshot_id: "2024-07-01",
      snapshot_date: "2024-07-01",
      target_count: 3,
      post_entry_market_share: 26.0,
      suitability_score: 65,
      net_feasibility: 56,
    },
  ];

  const sampleHorizons: ForecastHorizonPoint[] = [
    {
      horizon_months: 3,
      target_count_p10: 3.0,
      target_count_p50: 3.5,
      target_count_p90: 4.5,
      share_p10: 21.0,
      share_p50: 24.5,
      share_p90: 28.0,
    },
    {
      horizon_months: 6,
      target_count_p10: 3.0,
      target_count_p50: 4.0,
      target_count_p90: 5.5,
      share_p10: 19.0,
      share_p50: 23.0,
      share_p90: 27.5,
    },
    {
      horizon_months: 12,
      target_count_p10: 3.5,
      target_count_p50: 4.5,
      target_count_p90: 6.5,
      share_p10: 16.0,
      share_p50: 21.0,
      share_p90: 26.0,
    },
  ];

  it("returns empty geometry when both history and horizons are empty", () => {
    const geom = buildForecastChartGeometry([], [], "share");
    expect(geom.historyPoints).toEqual([]);
    expect(geom.p50Points).toEqual([]);
    expect(geom.bandPolygonPoints).toEqual([]);
    expect(geom.labels).toEqual([]);
    expect(geom.minVal).toBe(0);
    expect(geom.maxVal).toBe(0);
  });

  it("builds monotonic x coordinates and valid P10..P90 band ordering for share metric", () => {
    const geom = buildForecastChartGeometry(sampleHistory, sampleHorizons, "share");

    expect(geom.historyPoints).toHaveLength(3);
    expect(geom.p50Points).toHaveLength(3);
    expect(geom.p10Points).toHaveLength(3);
    expect(geom.p90Points).toHaveLength(3);
    expect(geom.bandPolygonPoints.length).toBeGreaterThanOrEqual(6);
    expect(geom.minVal).toBeGreaterThanOrEqual(0);
    expect(geom.maxVal).toBeLessThanOrEqual(100);
    expect(geom.maxVal).toBeGreaterThan(geom.minVal);

    const allX = [
      ...geom.historyPoints.map((p) => p.x),
      ...geom.p50Points.map((p) => p.x),
    ];
    for (let i = 1; i < allX.length; i += 1) {
      expect(allX[i]).toBeGreaterThan(allX[i - 1]);
    }

    // In SVG coordinates, larger values have smaller y; since p10 <= p50 <= p90, p10.y >= p50.y >= p90.y
    for (let i = 0; i < geom.p50Points.length; i += 1) {
      expect(geom.p10Points[i].y).toBeGreaterThanOrEqual(geom.p50Points[i].y);
      expect(geom.p50Points[i].y).toBeGreaterThanOrEqual(geom.p90Points[i].y);
    }

    // Decreasing p50 share (24.5 -> 23.0 -> 21.0) should produce increasing SVG y
    expect(geom.p50Points[1].y).toBeGreaterThan(geom.p50Points[0].y);
    expect(geom.p50Points[2].y).toBeGreaterThan(geom.p50Points[1].y);

    const labelTexts = geom.labels.map((l) => l.text);
    expect(labelTexts).toContain("+3 bln");
    expect(labelTexts).toContain("+6 bln");
    expect(labelTexts).toContain("+12 bln");
    for (const txt of labelTexts) {
      expect(txt).not.toContain("\u2014");
    }
  });

  it("handles competitors metric and flat series without NaN coordinates", () => {
    const flatHistory: ForecastHistoryPoint[] = [
      {
        snapshot_id: "2024-01-01",
        snapshot_date: "2024-01-01",
        target_count: 3,
        post_entry_market_share: 25,
        suitability_score: 60,
        net_feasibility: 55,
      },
      {
        snapshot_id: "2024-02-01",
        snapshot_date: "2024-02-01",
        target_count: 3,
        post_entry_market_share: 25,
        suitability_score: 60,
        net_feasibility: 55,
      },
    ];
    const geom = buildForecastChartGeometry(flatHistory, [], "competitors");
    expect(geom.historyPoints).toHaveLength(2);
    expect(geom.p50Points).toEqual([]);
    expect(geom.bandPolygonPoints).toEqual([]);
    expect(geom.maxVal).toBeGreaterThan(geom.minVal);
    for (const pt of geom.historyPoints) {
      expect(Number.isFinite(pt.x)).toBe(true);
      expect(Number.isFinite(pt.y)).toBe(true);
    }
  });
});

describe("fetchCellForecast & isForecastAbortError", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("requests the forecast endpoint with encoded h3Id and category", async () => {
    const mockPayload: ForecastResponse = {
      h3_id: "898d8242003ffff",
      category: "coffee_shop",
      forecast_available: false,
      reason: "Tersedia 1 dari minimal 6 periode historis.",
      history: [],
      horizons: [],
      validation: null,
    };
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => mockPayload,
    });
    vi.stubGlobal("fetch", fetchMock);

    const ctrl = new AbortController();
    const res = await fetchCellForecast("898d8242003ffff", "coffee_shop", ctrl.signal);

    expect(res).toEqual(mockPayload);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchMock.mock.calls[0];
    expect(String(calledUrl)).toBe(
      "/api/v1/forecast/898d8242003ffff?category=coffee_shop"
    );
    expect(init).toEqual({ signal: ctrl.signal });
  });

  it("detects AbortError across DOMException and Error", () => {
    expect(isForecastAbortError(new DOMException("Aborted", "AbortError"))).toBe(true);
    const err = new Error("Aborted");
    err.name = "AbortError";
    expect(isForecastAbortError(err)).toBe(true);
    expect(isForecastAbortError(new Error("Other"))).toBe(false);
  });
});
