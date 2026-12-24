// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ForecastPanel } from "../ForecastPanel";
import type { ForecastResponse } from "../../types/geopulse";

function mockFetchJson(payload: ForecastResponse) {
  return vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })
  );
}

describe("ForecastPanel", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("shows honest reason and hides P10/P50/P90 bands when unvalidated", async () => {
    mockFetchJson({
      h3_id: "898c0000000ffff",
      category: "coffee_shop",
      forecast_available: false,
      reason: "Tersedia 2 dari minimal 6 periode historis.",
      history: [
        {
          snapshot_id: "2026-09-01",
          snapshot_date: "2026-09-01",
          target_count: 3,
          post_entry_market_share: 21.4,
          suitability_score: 64,
          net_feasibility: 68,
        },
        {
          snapshot_id: "2026-12-01",
          snapshot_date: "2026-12-01",
          target_count: 4,
          post_entry_market_share: 19.8,
          suitability_score: 63,
          net_feasibility: 65,
        },
      ],
      horizons: [],
      validation: null,
    });

    render(<ForecastPanel h3Id="898c0000000ffff" category="coffee_shop" />);

    expect(
      await screen.findByText("Tersedia 2 dari minimal 6 periode historis.")
    ).toBeInTheDocument();
    expect(screen.getByText("Belum Tervalidasi")).toBeInTheDocument();
    expect(
      screen.getByText("Rekaman Snapshot Historis (2)")
    ).toBeInTheDocument();

    expect(screen.queryByText(/Skenario Dasar P50/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Rentang P10 - P90/i)).not.toBeInTheDocument();
    expect(screen.queryByText("+3 bulan")).not.toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("renders P10/P50/P90 horizons, SMAPE metrics, and metric switcher when validated", async () => {
    mockFetchJson({
      h3_id: "898c0000000ffff",
      category: "coffee_shop",
      forecast_available: true,
      reason: "Lolos uji walk-forward 8 periode.",
      history: [
        {
          snapshot_id: "2025-03-01",
          snapshot_date: "2025-03-01",
          target_count: 2,
          post_entry_market_share: 26.0,
          suitability_score: 65,
          net_feasibility: 70,
        },
        {
          snapshot_id: "2025-06-01",
          snapshot_date: "2025-06-01",
          target_count: 3,
          post_entry_market_share: 24.5,
          suitability_score: 66,
          net_feasibility: 69,
        },
      ],
      horizons: [
        {
          horizon_months: 3,
          target_count_p10: 2,
          target_count_p50: 3,
          target_count_p90: 4,
          share_p10: 20.1,
          share_p50: 24.5,
          share_p90: 29.0,
        },
        {
          horizon_months: 6,
          target_count_p10: 2,
          target_count_p50: 4,
          target_count_p90: 5,
          share_p10: 18.4,
          share_p50: 22.8,
          share_p90: 27.6,
        },
        {
          horizon_months: 12,
          target_count_p10: 3,
          target_count_p50: 4,
          target_count_p90: 6,
          share_p10: 16.0,
          share_p50: 21.2,
          share_p90: 26.5,
        },
      ],
      validation: {
        model_name: "HistGBR-Panel-Quantile",
        backtest_smape: 11.4,
        naive_smape: 18.2,
        directional_accuracy: 0.78,
        n_periods: 8,
        is_validated: true,
      },
    });

    render(<ForecastPanel h3Id="898c0000000ffff" category="coffee_shop" />);

    expect(
      await screen.findByText("Tervalidasi (8 periode)")
    ).toBeInTheDocument();
    expect(screen.getByRole("img")).toBeInTheDocument();

    expect(screen.getByText("+3 bulan")).toBeInTheDocument();
    expect(screen.getByText("+6 bulan")).toBeInTheDocument();
    expect(screen.getByText("+12 bulan")).toBeInTheDocument();
    expect(screen.getByText("24,5%")).toBeInTheDocument();
    expect(screen.getByText("20,1% - 29,0%")).toBeInTheDocument();
    expect(screen.getByText("16,0% - 26,5%")).toBeInTheDocument();

    expect(screen.getByText(/SMAPE 11,4% vs patokan tetap 18,2%/)).toBeInTheDocument();
    expect(screen.getByText(/HistGBR-Panel-Quantile/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Jumlah Kompetitor" }));
    expect(screen.getByText("3 gerai")).toBeInTheDocument();
    expect(screen.getByText("2 - 4 gerai")).toBeInTheDocument();
    expect(screen.getByText("3 - 6 gerai")).toBeInTheDocument();
  });

  it("stays honest and hides bands if forecast_available is true but horizons is empty", async () => {
    mockFetchJson({
      h3_id: "898c0000000ffff",
      category: "coffee_shop",
      forecast_available: true,
      reason: "Horizon proyeksi belum terbentuk.",
      history: [],
      horizons: [],
      validation: null,
    });

    render(<ForecastPanel h3Id="898c0000000ffff" category="coffee_shop" />);

    expect(
      await screen.findByText("Belum Tervalidasi")
    ).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.queryByText(/Skenario Dasar P50/i)).not.toBeInTheDocument();
  });
});
