// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as monitorsLib from "../../lib/monitors";
import { RadarPanel } from "../RadarPanel";
import type { MonitorRadarResponse, PoiOverrideResponse } from "../../types/geopulse";

function buildRadarResponse(
  overrides: Partial<MonitorRadarResponse> = {}
): MonitorRadarResponse {
  return {
    monitor: {
      id: "mon-1",
      user_id: "user-1",
      project_location_id: "loc-1",
      h3_id: "898c0000000ffff",
      category: "coffee_shop",
      label: "Cabang Slamet Riyadi",
      lat: -7.568,
      lon: 110.818,
      radius_m: 500,
      baseline_snapshot_id: "2026-09-01",
      alert_enabled: true,
      is_active: true,
      min_share_drop_pct: 2,
      last_checked_snapshot_id: "2026-12-01",
      created_at: "2026-09-01T00:00:00Z",
    },
    status: "active",
    status_message: "Perubahan terdeteksi",
    latest_snapshot_id: "2026-12-01",
    baseline_snapshot_id: "2026-09-01",
    comparison_snapshot_id: "2026-09-01",
    effective_market_share: 18.5,
    baseline_market_share_current_raw: 18.5,
    baseline_market_share: 22.0,
    share_delta_pct: -3.5,
    new_competitors_count: 1,
    lost_competitors_count: 0,
    new_pois: [
      {
        poi_id: "poi-new-1",
        name: "Kopi Senja Solo",
        role: "COMPETITOR",
        sub_category: "coffee_shop",
        lat: -7.5685,
        lon: 110.8185,
        distance_m: 180,
        source: "overture",
        confidence: 0.92,
        override_status: null,
      },
    ],
    closed_pois: [],
    current_pois: [
      {
        poi_id: "poi-new-1",
        name: "Kopi Senja Solo",
        role: "COMPETITOR",
        sub_category: "coffee_shop",
        lat: -7.5685,
        lon: 110.8185,
        distance_m: 180,
        source: "overture",
        confidence: 0.92,
        override_status: null,
      },
      {
        poi_id: "poi-old-2",
        name: "Warung Seduh Lama",
        role: "COMPETITOR",
        sub_category: "cafe",
        lat: -7.569,
        lon: 110.817,
        distance_m: 310,
        source: "osm_overpass",
        confidence: 0.85,
        override_status: null,
      },
    ],
    overrides: [],
    history: [
      {
        snapshot_id: "2026-09-01",
        h3_id: "898c0000000ffff",
        category: "coffee_shop",
        suitability_score: 64,
        cannibalization_risk: 42,
        post_entry_market_share: 22.0,
        net_feasibility: 66,
        target_count: 2,
        comp_count_1km_lto: 8,
        demand_pull_2km: 1200,
        non_target_pois: 45,
        kos_dorm_count: 6,
        viirs_ntl: 12.4,
      },
      {
        snapshot_id: "2026-12-01",
        h3_id: "898c0000000ffff",
        category: "coffee_shop",
        suitability_score: 64,
        cannibalization_risk: 48,
        post_entry_market_share: 18.5,
        net_feasibility: 62,
        target_count: 3,
        comp_count_1km_lto: 9,
        demand_pull_2km: 1200,
        non_target_pois: 45,
        kos_dorm_count: 6,
        viirs_ntl: 12.4,
      },
    ],
    ...overrides,
  };
}

describe("RadarPanel", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders active radar competitors and triggers private override callback with poi_id and status", async () => {
    const initialRadar = buildRadarResponse();
    const updatedRadar = buildRadarResponse({
      effective_market_share: 21.0,
      current_pois: initialRadar.current_pois.map((p) =>
        p.poi_id === "poi-new-1" ? { ...p, override_status: "closed" } : p
      ),
    });

    const fetchSpy = vi
      .spyOn(monitorsLib, "fetchMonitorRadar")
      .mockResolvedValueOnce(initialRadar)
      .mockResolvedValueOnce(updatedRadar);

    const overrideResponse: PoiOverrideResponse = {
      id: "ovr-1",
      monitored_location_id: "mon-1",
      poi_id: "poi-new-1",
      override_status: "closed",
      note: "",
      created_at: "2026-12-02T00:00:00Z",
    };
    const overrideSpy = vi
      .spyOn(monitorsLib, "upsertMonitorPoiOverride")
      .mockResolvedValueOnce(overrideResponse)
      .mockResolvedValueOnce({
        ...overrideResponse,
        id: "ovr-2",
        poi_id: "poi-old-2",
        override_status: "misclassified",
      });

    fetchSpy.mockResolvedValueOnce(
      buildRadarResponse({
        effective_market_share: 23.0,
        current_pois: updatedRadar.current_pois.map((p) =>
          p.poi_id === "poi-old-2" ? { ...p, override_status: "misclassified" } : p
        ),
      })
    );

    render(<RadarPanel monitorId="mon-1" locationLabel="Ruko Slamet Riyadi" />);

    expect(
      await screen.findByText("Radar Area: Ruko Slamet Riyadi")
    ).toBeInTheDocument();
    expect(screen.getAllByText("Kopi Senja Solo").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Warung Seduh Lama")).toBeInTheDocument();
    expect(screen.getByText("-3,5%")).toBeInTheDocument();

    const closedButtons = screen.getAllByRole("button", { name: "Sudah Tutup" });
    fireEvent.click(closedButtons[0]);

    await waitFor(() => {
      expect(overrideSpy).toHaveBeenCalledWith("mon-1", {
        poi_id: "poi-new-1",
        override_status: "closed",
      });
    });

    expect(await screen.findByText("Ditandai Tutup")).toBeInTheDocument();
    expect(screen.getByText("21,0%")).toBeInTheDocument();

    const misclassifiedButtons = screen.getAllByRole("button", {
      name: "Bukan Kompetitor",
    });
    fireEvent.click(misclassifiedButtons[1]);

    await waitFor(() => {
      expect(overrideSpy).toHaveBeenCalledWith("mon-1", {
        poi_id: "poi-old-2",
        override_status: "misclassified",
      });
    });

    expect(await screen.findByText("23,0%")).toBeInTheDocument();
    expect(misclassifiedButtons[1]).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getAllByText("Bukan Kompetitor").some((el) => el.tagName === "SPAN")
    ).toBe(true);
  });
});
