import type {
  CategoryType,
  CounterfactualResponse,
  InspectResponse,
  ShapDeltaItem,
} from "../types/geopulse";

export const BRAND = {
  name: "LokaPas",
  city: "Kota Solo",
  cityFormal: "Kota Surakarta",
  tagline: "Panduan Lokasi Usaha",
  heroHeadline: "Mau buka usaha di mana di Solo?",
  heroSubtitle:
    "Cek potensi keramaian, kepadatan saingan, dan temukan titik geser yang lebih lega sebelum kamu teken sewa tempat.",
} as const;

export const CATEGORY_UI: Record<
  CategoryType,
  { label: string; shortDesc: string }
> = {
  coffee_shop: {
    label: "Kedai Kopi",
    shortDesc: "Kafe, kopi susu, & tempat nongkrong",
  },
  laundry: {
    label: "Laundry",
    shortDesc: "Cuci kiloan, setrika, & binatu",
  },
  minimarket: {
    label: "Minimarket",
    shortDesc: "Toko kelontong modern & ritel harian",
  },
};

export function formatDecisionStatus(
  suitability: number,
  risk: number
): { label: string; tone: "rose" | "amber" | "emerald" | "teal" } {
  if (risk >= 65) {
    return { label: "Terlalu Padat, Sebaiknya Geser", tone: "rose" };
  }
  if (risk >= 35) {
    return { label: "Persaingan Cukup Ketat", tone: "amber" };
  }
  if (suitability >= 50) {
    return { label: "Sangat Direkomendasikan", tone: "emerald" };
  }
  return { label: "Cukup Potensial", tone: "teal" };
}

export const HUMAN_FEATURE_LABELS: Record<string, string> = {
  non_target_pois: "Keramaian Usaha Lain di Sekitar",
  edu: "Kampus & Sekolah Terdekat",
  food_non_target: "Pusat Kuliner Sekitar",
  retail: "Toko & Aktivitas Belanja",
  office_health: "Kantor, Bank & Klinik",
  est_population: "Perkiraan Penduduk Sekitar",
  kos_dorm_count: "Klaster Kos & Asrama",
  res_buildings: "Rumah & Kos di Sekitar",
  building_coverage: "Kepadatan Bangunan Area",
  road_segments: "Jaringan Akses Jalan",
  major_roads: "Akses Jalan Utama",
  residential_roads: "Jalan Lingkungan & Gang",
  restricted_road_ratio: "Jalan Satu Arah / Terbatas",
  dist_campus_km: "Jarak ke Kampus Terdekat",
  demand_pull_2km: "Daya Tarik Pengunjung (2 km)",
  lag1_non_target_pois: "Keramaian Area Tetangga",
  lag1_population: "Penduduk Area Tetangga",
  lag2_res_buildings: "Kawasan Hunian & Kos Sekitar",
};

export function formatHumanFeatureValue(feature: string, value: number): string {
  if (feature === "building_coverage" || feature === "restricted_road_ratio") {
    return `${Math.round(value * 100)}%`;
  }
  if (feature === "est_population" || feature === "lag1_population") {
    return `${Math.round(value).toLocaleString("id-ID")} jiwa`;
  }
  if (feature === "dist_campus_km") {
    return `${value.toFixed(1).replace(".", ",")} km`;
  }
  if (
    feature === "road_segments" ||
    feature === "major_roads" ||
    feature === "residential_roads"
  ) {
    return `${Math.round(value)} ruas`;
  }
  if (
    feature === "res_buildings" ||
    feature === "kos_dorm_count" ||
    feature === "lag2_res_buildings"
  ) {
    return `${Math.round(value)} unit`;
  }
  if (feature === "demand_pull_2km") {
    return `indeks ${Math.round(value).toLocaleString("id-ID")}`;
  }
  return `${Math.round(value)} titik`;
}

export function buildGoogleMapsSearchUrl(
  category: CategoryType,
  lat: number,
  lon: number
): string {
  const queryMap: Record<CategoryType, string> = {
    coffee_shop: "kedai kopi",
    laundry: "laundry",
    minimarket: "minimarket",
  };
  const term = encodeURIComponent(queryMap[category]);
  return `https://www.google.com/maps/search/${term}/@${lat.toFixed(5)},${lon.toFixed(5)},16z`;
}

export function formatHumanDelta(item: ShapDeltaItem): string {
  const arrowMatch = item.explanation.match(/^([^\s]+(?:\s*→\s*[^\s]+))/);
  const transition = arrowMatch ? `${arrowMatch[1]} · ` : "";
  if (item.delta_shap >= 0) {
    return `${transition}Mendorong potensi ramai di lokasi baru`;
  }
  return `${transition}Daya tarik faktor ini sedikit lebih rendah`;
}

export function buildSingleWhatsappSummary(
  insp: InspectResponse,
  cf?: CounterfactualResponse | null
): string {
  const catLabel = CATEGORY_UI[insp.category].label;
  const verdict = formatDecisionStatus(insp.suitability_score, insp.cannibalization_risk).label;
  const lines = [
    `*Cek Lokasi ${BRAND.name} (${BRAND.city})*`,
    `Usaha: *${catLabel}*`,
    `Area: *${insp.zone_name}* (#${insp.h3_id.slice(-6)})`,
    `Kesimpulan: *${verdict}*`,
    "",
    `- Skor Lokasi: *${insp.net_feasibility.toFixed(0)}/100*`,
    `- Potensi Ramai: *${insp.suitability_score.toFixed(0)}%*`,
    `- Tingkat Saingan: *${insp.cannibalization_risk.toFixed(0)}%* (${insp.comp_count_1km_lto} saingan dlm 1 km)`,
    `- Estimasi Porsi Pasar (+1 Gerai): *${insp.post_entry_market_share.toFixed(0)}%*`,
    `- Lingkungan: ${insp.res_buildings} rumah/kos, ${insp.edu_count} sekolah/kampus`,
    `Google Maps: https://maps.google.com/?q=${insp.lat.toFixed(5)},${insp.lon.toFixed(5)}`,
  ];

  if (cf) {
    lines.push(
      "",
      `*Saran Titik Lebih Lega (< 1 km):*`,
      `Geser *${cf.shift_distance_m.toFixed(0)} m* (~${cf.est_travel_min.toFixed(1)} mnt) ke *${cf.recommended_shift.zone_name}*`,
      `- Skor Lokasi naik ke *${cf.recommended_shift.net_feasibility.toFixed(0)}/100*`,
      `- Saingan turun ke *${cf.recommended_shift.cannibalization_risk.toFixed(0)}%*`,
      `Maps saran: https://maps.google.com/?q=${cf.recommended_shift.lat.toFixed(5)},${cf.recommended_shift.lon.toFixed(5)}`
    );
  }
  return lines.join("\n");
}

export function buildCompareWhatsappSummary(items: InspectResponse[]): string {
  const lines = [`*Perbandingan ${items.length} Calon Lokasi (${BRAND.name} Solo)*`, ""];
  items.forEach((item, idx) => {
    const catLabel = CATEGORY_UI[item.category].label;
    lines.push(
      `${idx + 1}. *${item.zone_name}* (${catLabel})`,
      `   Skor: *${item.net_feasibility.toFixed(0)}/100* | Ramai: ${item.suitability_score.toFixed(0)}% | Saingan: ${item.cannibalization_risk.toFixed(0)}% | Porsi +1: ${item.post_entry_market_share.toFixed(0)}%`,
      `   Maps: https://maps.google.com/?q=${item.lat.toFixed(5)},${item.lon.toFixed(5)}`
    );
  });
  return lines.join("\n");
}
