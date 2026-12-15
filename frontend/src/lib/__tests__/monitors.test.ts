import { describe, expect, it } from "vitest";
import {
  computeAlertPopoverLayout,
  countUnreadAlerts,
  formatShareDeltaText,
  resolveAlertMapTarget,
} from "../monitors";
import type { MonitorResponse, RadarAlertResponse } from "../../types/geopulse";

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


