import { describe, expect, it } from "vitest";
import { formatHumanDelta } from "../brand";

describe("formatHumanDelta", () => {
  it("describes reduced restricted_road_ratio positively", () => {
    const text = formatHumanDelta({
      feature: "restricted_road_ratio",
      label: "Jalan Satu Arah / Terbatas",
      delta_shap: 0.14,
      explanation: "45% → 12% (lebih lega)",
    });

    expect(text).toContain("45% → 12%");
    expect(text).toContain("Akses dua arah lebih lega");
    expect(text).not.toContain("lebih rendah dibanding titik awal");
  });

  it("describes increased restricted_road_ratio as higher friction", () => {
    const text = formatHumanDelta({
      feature: "restricted_road_ratio",
      label: "Jalan Satu Arah / Terbatas",
      delta_shap: -0.08,
      explanation: "10% → 40%",
    });

    expect(text).toContain("10% → 40%");
    expect(text).toContain("lebih tinggi");
  });

  it("describes shorter dist_campus_km positively", () => {
    const text = formatHumanDelta({
      feature: "dist_campus_km",
      label: "Jarak ke Kampus Terdekat",
      delta_shap: 0.11,
      explanation: "2,1 km → 0,7 km",
    });

    expect(text).toContain("2,1 km → 0,7 km");
    expect(text).toContain("Lebih dekat ke kampus");
  });

  it("describes farther dist_campus_km accurately", () => {
    const text = formatHumanDelta({
      feature: "dist_campus_km",
      label: "Jarak ke Kampus Terdekat",
      delta_shap: -0.09,
      explanation: "0.5 km → 2.4 km",
    });

    expect(text).toContain("0.5 km → 2.4 km");
    expect(text).toContain("lebih jauh");
  });

  it("describes lower competitor count positively even when delta_shap is numeric", () => {
    const text = formatHumanDelta({
      feature: "comp_count_1km_lto",
      label: "Saingan 1 km",
      delta_shap: -0.05,
      explanation: "12 → 5",
    });

    expect(text).toContain("12 → 5");
    expect(text).toContain("Persaingan lebih rendah");
  });

  it("describes higher competitor count as denser competition", () => {
    const text = formatHumanDelta({
      feature: "target_count",
      label: "Gerai Sejenis",
      delta_shap: -0.1,
      explanation: "2 → 8",
    });

    expect(text).toContain("2 → 8");
    expect(text).toContain("Persaingan lebih padat");
  });

  it("keeps standard positive-polarity behavior for demand features", () => {
    expect(
      formatHumanDelta({
        feature: "est_population",
        label: "Penduduk Sekitar",
        delta_shap: 0.2,
        explanation: "1200 → 2400",
      })
    ).toBe("1200 → 2400 · Lebih mendukung keramaian di titik baru");

    expect(
      formatHumanDelta({
        feature: "est_population",
        label: "Penduduk Sekitar",
        delta_shap: -0.15,
        explanation: "2400 → 1200",
      })
    ).toBe("2400 → 1200 · Nilainya lebih rendah dibanding titik awal");
  });
});
