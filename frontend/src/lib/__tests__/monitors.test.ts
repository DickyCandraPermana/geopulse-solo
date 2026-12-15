import { describe, expect, it } from "vitest";
import {
  addPendingPoiId,
  computeAlertPopoverLayout,
  countUnreadAlerts,
  formatShareDeltaText,
  isMonitoringAbortError,
  markAlertReadInList,
  mergeRefreshedRadarState,
  removePendingPoiId,
  resolveAlertMapTarget,
  resolveRadarHeadingLabel,
} from "../monitors";
import type {
  MonitorRadarResponse,
  MonitorResponse,
  RadarAlertResponse,
} from "../../types/geopulse";

describe("formatShareDeltaText", () => {
  it("formats negative share drop cleanly in Indonesian without em dash", () => {
    const text = formatShareDeltaText(-3.4, 2);
    expect(text).toContain("2 kompetitor baru");
    expect(text).toContain("-3,4%");
    expect(text).not.toContain("\u2014");
  });

  it("formats positive and zero share delta with comma decimals", () => {
    const positive = formatShareDeltaText(4.25, 0);
    expect(positive).toContain("Tidak ada kompetitor baru");
    expect(positive).toContain("+4,3%");
    expect(positive).not.toContain("\u2014");

    const neutral = formatShareDeltaText(-0.02, 1);
    expect(neutral).toContain("1 kompetitor baru");
    expect(neutral).toContain("0,0%");
    expect(neutral).not.toContain("-0,0%");
    expect(neutral).not.toContain("\u2014");
  });

  it("handles null share delta when waiting for next snapshot", () => {
    const waiting = formatShareDeltaText(null, 0);
    expect(waiting).toContain("Menunggu");
    expect(waiting).not.toContain("\u2014");
  });
});

describe("countUnreadAlerts", () => {
  const makeAlert = (id: string, readAt: string | null): RadarAlertResponse => ({
    id,
    monitored_location_id: "mon-1",
    monitor_label: "Kedai Manahan",
    from_snapshot_id: "2026-11-18",
    to_snapshot_id: "2026-12-15",
    new_competitors_count: 1,
    lost_competitors_count: 0,
    share_delta_pct: -2.5,
    payload: {},
    read_at: readAt,
    sent_email_at: null,
    created_at: "2026-12-15T00:00:00Z",
  });

  it("counts only alerts with null read_at", () => {
    expect(countUnreadAlerts([])).toBe(0);
    expect(
      countUnreadAlerts([
        makeAlert("a-1", null),
        makeAlert("a-2", "2026-12-15T01:00:00Z"),
        makeAlert("a-3", null),
      ])
    ).toBe(2);
  });
});

describe("resolveAlertMapTarget", () => {
  const sampleMonitor: MonitorResponse = {
    id: "mon-1",
    user_id: "user-1",
    project_location_id: "loc-1",
    h3_id: "898d8242003ffff",
    category: "coffee_shop",
    label: "Kedai Manahan",
    lat: -7.556,
    lon: 110.806,
    radius_m: 1000,
    baseline_snapshot_id: "2026-11-18",
    alert_enabled: true,
    is_active: true,
    min_share_drop_pct: 2.0,
    last_checked_snapshot_id: "2026-12-15",
    created_at: "2026-11-18T00:00:00Z",
  };

  const baseAlert: RadarAlertResponse = {
    id: "alert-1",
    monitored_location_id: "mon-1",
    monitor_label: "Kedai Manahan",
    from_snapshot_id: "2026-11-18",
    to_snapshot_id: "2026-12-15",
    new_competitors_count: 1,
    lost_competitors_count: 0,
    share_delta_pct: -2.0,
    payload: {},
    read_at: null,
    sent_email_at: null,
    created_at: "2026-12-15T00:00:00Z",
  };

  it("resolves target from monitors list or alert payload fallback", () => {
    expect(resolveAlertMapTarget(baseAlert, [sampleMonitor])).toEqual({
      h3Id: "898d8242003ffff",
      category: "coffee_shop",
    });

    expect(
      resolveAlertMapTarget(
        {
          ...baseAlert,
          monitored_location_id: "mon-unknown",
          payload: { h3_id: "898d8242007ffff", category: "laundry" },
        },
        [sampleMonitor]
      )
    ).toEqual({
      h3Id: "898d8242007ffff",
      category: "laundry",
    });

    expect(
      resolveAlertMapTarget(
        { ...baseAlert, monitored_location_id: "mon-unknown", payload: {} },
        [sampleMonitor]
      )
    ).toBeNull();
  });
});

describe("computeAlertPopoverLayout", () => {
  it("clamps popover inside 375px and 768px viewports when bell wraps near left edge", () => {
    const mobile = computeAlertPopoverLayout(
      { left: 130, right: 168, bottom: 136 },
      375,
      667
    );
    expect(mobile.left).toBe(12);
    expect(mobile.left + mobile.width).toBeLessThanOrEqual(375 - 12);
    expect(mobile.top).toBe(144);

    const tablet = computeAlertPopoverLayout(
      { left: 150, right: 188, bottom: 96 },
      768,
      1024
    );
    expect(tablet.left).toBe(12);
    expect(tablet.width).toBe(352);
    expect(tablet.left + tablet.width).toBeLessThanOrEqual(768 - 12);
    expect(tablet.top).toBe(104);
  });

  it("right-aligns to trigger on desktop 1280px when space allows and clamps near right edge", () => {
    const desktop = computeAlertPopoverLayout(
      { left: 1080, right: 1118, bottom: 50 },
      1280,
      800
    );
    expect(desktop.width).toBe(352);
    expect(desktop.left).toBe(1118 - 352);
    expect(desktop.left + desktop.width).toBe(1118);

    const nearRightEdge = computeAlertPopoverLayout(
      { left: 1238, right: 1276, bottom: 50 },
      1280,
      800
    );
    expect(nearRightEdge.left + nearRightEdge.width).toBeLessThanOrEqual(1280 - 12);
    expect(nearRightEdge.maxHeight).toBe(420);

    const shortViewport = computeAlertPopoverLayout(
      { left: 130, right: 168, bottom: 136 },
      375,
      400
    );
    expect(shortViewport.top + shortViewport.maxHeight).toBeLessThanOrEqual(400 - 12);
  });
});

describe("RadarPanel & App monitoring race helpers", () => {
  const baseMonitor: MonitorResponse = {
    id: "mon-1",
    user_id: "user-1",
    project_location_id: "loc-1",
    h3_id: "898d8242003ffff",
    category: "coffee_shop",
    label: "Kedai Lama",
    lat: -7.556,
    lon: 110.806,
    radius_m: 1000,
    baseline_snapshot_id: "2026-11-18",
    alert_enabled: true,
    is_active: true,
    min_share_drop_pct: 2.0,
    last_checked_snapshot_id: "2026-12-15",
    created_at: "2026-11-18T00:00:00Z",
  };

  const makeRadar = (alertEnabled: boolean, effectiveShare: number): MonitorRadarResponse => ({
    monitor: { ...baseMonitor, alert_enabled: alertEnabled },
    status: "active",
    status_message: "Pemantauan aktif",
    latest_snapshot_id: "2026-12-15",
    baseline_snapshot_id: "2026-11-18",
    comparison_snapshot_id: "2026-11-18",
    effective_market_share: effectiveShare,
    baseline_market_share_current_raw: 50.0,
    baseline_market_share: 52.0,
    share_delta_pct: effectiveShare - 52.0,
    new_competitors_count: 1,
    lost_competitors_count: 0,
    new_pois: [],
    closed_pois: [],
    current_pois: [],
    overrides: [],
    history: [],
  });

  it("detects AbortError across DOMException and standard Error instances", () => {
    expect(isMonitoringAbortError(new DOMException("Aborted", "AbortError"))).toBe(true);
    const err = new Error("Request aborted");
    err.name = "AbortError";
    expect(isMonitoringAbortError(err)).toBe(true);
    expect(isMonitoringAbortError(new Error("Network failure"))).toBe(false);
    expect(isMonitoringAbortError(null)).toBe(false);
  });

  it("prefers updated locationLabel over stale monitor.label in radar heading", () => {
    expect(resolveRadarHeadingLabel("Kedai Baru Renovasi", "Kedai Lama")).toBe(
      "Kedai Baru Renovasi"
    );
    expect(resolveRadarHeadingLabel("   ", "Kedai Lama")).toBe("Kedai Lama");
    expect(resolveRadarHeadingLabel(undefined, "Kedai Lama")).toBe("Kedai Lama");
  });

  it("preserves concurrent alert_enabled toggle when stale live radar refresh resolves", () => {
    const prevAfterToggle = makeRadar(false, 50.0);
    const staleRefresh = makeRadar(true, 58.4);

    // Toggle committed during in-flight refresh (seq 0 -> 1): keep alert_enabled=false while taking 58.4%
    const merged = mergeRefreshedRadarState(prevAfterToggle, staleRefresh, 0, 1);
    expect(merged.monitor.alert_enabled).toBe(false);
    expect(merged.effective_market_share).toBe(58.4);

    // No toggle during refresh (seq 1 -> 1): accept server's authoritative state
    const serverUpdated = mergeRefreshedRadarState(prevAfterToggle, staleRefresh, 1, 1);
    expect(serverUpdated.monitor.alert_enabled).toBe(true);
    expect(serverUpdated.effective_market_share).toBe(58.4);
  });

  it("tracks concurrent pending POI overrides independently per poi_id", () => {
    let pending: Record<string, boolean> = {};
    pending = addPendingPoiId(pending, "poi-1");
    pending = addPendingPoiId(pending, "poi-2");
    expect(pending).toEqual({ "poi-1": true, "poi-2": true });

    // Completing poi-1 must keep poi-2 locked
    pending = removePendingPoiId(pending, "poi-1");
    expect(pending).toEqual({ "poi-2": true });
    expect(Boolean(pending["poi-1"])).toBe(false);
    expect(Boolean(pending["poi-2"])).toBe(true);

    pending = removePendingPoiId(pending, "poi-2");
    expect(pending).toEqual({});
  });

  it("updates only matching alert read_at via markAlertReadInList", () => {
    const a1: RadarAlertResponse = {
      id: "a1",
      monitored_location_id: "mon-1",
      monitor_label: "Kedai A",
      from_snapshot_id: "2026-11-18",
      to_snapshot_id: "2026-12-15",
      new_competitors_count: 1,
      lost_competitors_count: 0,
      share_delta_pct: -2.0,
      payload: {},
      read_at: null,
      sent_email_at: null,
      created_at: "2026-12-15T00:00:00Z",
    };
    const a2: RadarAlertResponse = { ...a1, id: "a2", monitor_label: "Kedai B" };
    const updated = markAlertReadInList([a1, a2], {
      ...a1,
      read_at: "2026-12-15T05:00:00Z",
    });
    expect(updated[0].read_at).toBe("2026-12-15T05:00:00Z");
    expect(updated[1].read_at).toBeNull();
  });
});


