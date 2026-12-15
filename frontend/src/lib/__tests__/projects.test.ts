import { describe, expect, it } from "vitest";
import {
  formatRentComparisonHint,
  groupLocalCompareByCategory,
  LOCATION_STATUS_META,
} from "../projects";

describe("formatRentComparisonHint", () => {
  it("computes monthly rent and compares against Perwali NSR index", () => {
    const res = formatRentComparisonHint(48_000_000, 60, 4.4);
    expect(res.monthlyIdr).toBe(4_000_000);
    expect(res.rentPerSqmYear).toBe(800_000);
    expect(res.ratioVsNsr).toBe(0.18);
    expect(res.label).toContain("Rp 4.000.000/bln");
    expect(res.label).not.toContain("\u2014");
  });

  it("handles missing rent or area gracefully", () => {
    const empty = formatRentComparisonHint(null, null, 2.8);
    expect(empty.monthlyIdr).toBeNull();
    expect(empty.rentPerSqmYear).toBeNull();
    expect(empty.tone).toBe("slate");

    const noArea = formatRentComparisonHint(36_000_000, null, 2.8);
    expect(noArea.monthlyIdr).toBe(3_000_000);
    expect(noArea.rentPerSqmYear).toBeNull();
    expect(noArea.label).toContain("Rp 3.000.000/bln");
  });
});

describe("groupLocalCompareByCategory", () => {
  it("groups valid lokapas-compare-v1 items by category and deduplicates h3_id", () => {
    const grouped = groupLocalCompareByCategory([
      { h3_id: "898d8242003ffff", category: "coffee_shop", zone_name: "Manahan" },
      { h3_id: "898d8242003ffff", category: "coffee_shop", zone_name: "Manahan Duplikat" },
      { h3_id: "898d8242007ffff", category: "laundry", zone_name: "Kentingan" },
      { h3_id: "", category: "coffee_shop", zone_name: "Invalid" },
    ]);

    expect(grouped).toEqual([
      {
        category: "coffee_shop",
        items: [{ h3_id: "898d8242003ffff", label: "Manahan" }],
      },
      {
        category: "laundry",
        items: [{ h3_id: "898d8242007ffff", label: "Kentingan" }],
      },
    ]);
  });
});

describe("LOCATION_STATUS_META", () => {
  it("includes all 5 backend workflow statuses without em dashes", () => {
    const keys = Object.keys(LOCATION_STATUS_META);
    expect(keys).toEqual(["incaran", "survei", "negosiasi", "ditolak", "sudah_buka"]);
    for (const meta of Object.values(LOCATION_STATUS_META)) {
      expect(meta.label).not.toContain("\u2014");
    }
  });
});
