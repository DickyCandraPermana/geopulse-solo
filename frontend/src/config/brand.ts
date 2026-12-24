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
    "Cek perkiraan keramaian dan kepadatan saingan di Solo sebelum kamu sepakat menyewa ruko.",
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
  rdtr_comm_share: "Zona Perdagangan & Jasa (RDTR)",
  perwali_nsr_jt: "Kelas Koridor Jalan (Perwali 24/2024)",
  bst_stops_500m: "Akses Halte BST (500 m)",
};

export function formatCommercialTierHint(tier: string): {
  costHint: string;
  tone: "rose" | "amber" | "teal" | "emerald";
} {
  if (tier === "Zona A") {
    return { costHint: "Koridor utama (sewa cenderung tinggi)", tone: "rose" };
  }
  if (tier === "Zona B") {
    return { costHint: "Kawasan komersial sekunder (sewa menengah atas)", tone: "amber" };
  }
  if (tier === "Zona C") {
    return { costHint: "Koridor lokal (sewa menengah)", tone: "teal" };
  }
  return { costHint: "Kawasan permukiman (sewa lebih terjangkau)", tone: "emerald" };
}

export function formatHumanFeatureValue(feature: string, value: number): string {
  if (
    feature === "building_coverage" ||
    feature === "restricted_road_ratio" ||
    feature === "rdtr_comm_share"
  ) {
    return `${Math.round(value * 100)}%`;
  }
  if (feature === "perwali_nsr_jt") {
    if (value >= 4.0) return "Zona A (Rp 4,4 jt)";
    if (value >= 2.6) return "Zona B (Rp 2,8 jt)";
    if (value >= 1.8) return "Zona C (Rp 2,2 jt)";
    return "Zona D (Rp 1,2 jt)";
  }
  if (feature === "bst_stops_500m") {
    return `${Math.round(value)} halte`;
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
  return `https://www.google.com/maps/search/${term}/@${lat.toFixed(5)},${lon.toFixed(5)},17z`;
}

export function buildGoogleMapsPoiUrl(name: string, lat: number, lon: number): string {
  const clean = name.trim();
  if (clean) {
    return `https://www.google.com/maps/search/${encodeURIComponent(`${clean} Surakarta`)}/@${lat.toFixed(6)},${lon.toFixed(6)},18z`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lon.toFixed(6)}`;
}

export function formatPoiSource(source: string): string {
  if (source === "overture") return "Overture Maps";
  if (source === "foursquare_os") return "Foursquare OS";
  if (source === "osm_overpass") return "OpenStreetMap";
  if (source === "pemkot_wfs") return "Pemkot Surakarta";
  return source || "Data Terbuka";
}

export function buildPropertyLookupUrls(insp: InspectResponse): {
  rentSearchUrl: string;
  landSaleSearchUrl: string;
  bhumiZntUrl: string;
} {
  const area = insp.kelurahan_name
    ? `${insp.kelurahan_name} ${insp.kecamatan_name || "Surakarta"}`.trim()
    : insp.zone_name;
  return {
    rentSearchUrl: `https://www.google.com/search?q=${encodeURIComponent(`disewakan ruko kios ${area} Solo`)}`,
    landSaleSearchUrl: `https://www.google.com/search?q=${encodeURIComponent(`tanah dijual ${area} Solo`)}`,
    bhumiZntUrl: "https://bhumi.atrbpn.go.id/peta",
  };
}

const COMPETITOR_COUNT_FEATURES = new Set([
  "target_count",
  "comp_count_1km_lto",
  "huff_comp_index_lto",
  "supply_demand_ratio",
]);

const NEGATIVE_POLARITY_FEATURES = new Set([
  "restricted_road_ratio",
  "dist_campus_km",
  ...COMPETITOR_COUNT_FEATURES,
]);

function parseNumericPair(explanation: string): [number, number] | null {
  const match = explanation.match(/(-?\d+(?:[.,]\d+)?)\D*?→\D*?(-?\d+(?:[.,]\d+)?)/);
  if (!match) return null;
  const from = Number.parseFloat(match[1].replace(",", "."));
  const to = Number.parseFloat(match[2].replace(",", "."));
  if (Number.isNaN(from) || Number.isNaN(to)) return null;
  return [from, to];
}

export function formatHumanDelta(item: ShapDeltaItem): string {
  const arrowMatch = item.explanation.match(
    /^([^\s]+(?:\s+(?:km|m|%|titik|ruas|unit|jiwa|halte|gerai))?\s*→\s*[^\s]+(?:\s+(?:km|m|%|titik|ruas|unit|jiwa|halte|gerai))?)/i
  );
  const transition = arrowMatch ? `${arrowMatch[1].trim()} · ` : "";
  const pair = parseNumericPair(item.explanation);
  const reduced = pair ? pair[1] < pair[0] : null;

  if (NEGATIVE_POLARITY_FEATURES.has(item.feature)) {
    const improved = reduced !== null ? reduced : item.delta_shap >= 0;

    if (item.feature === "restricted_road_ratio") {
      return improved
        ? `${transition}Akses dua arah lebih lega (jalan satu arah berkurang)`
        : `${transition}Porsi jalan satu arah atau terbatas lebih tinggi`;
    }
    if (item.feature === "dist_campus_km") {
      return improved
        ? `${transition}Lebih dekat ke kampus di titik baru`
        : `${transition}Jarak ke kampus lebih jauh di titik baru`;
    }
    if (COMPETITOR_COUNT_FEATURES.has(item.feature)) {
      return improved
        ? `${transition}Persaingan lebih rendah di titik baru`
        : `${transition}Persaingan lebih padat dibanding titik awal`;
    }
    return improved
      ? `${transition}Hambatan faktor ini lebih rendah di titik baru`
      : `${transition}Hambatan faktor ini meningkat dibanding titik awal`;
  }

  if (item.delta_shap >= 0) {
    return `${transition}Lebih mendukung keramaian di titik baru`;
  }
  return `${transition}Nilainya lebih rendah dibanding titik awal`;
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
    `- Kelas Kawasan (Perwali 24/2024): *${insp.commercial_zone_tier}* (RDTR Komersial ${Math.round(insp.rdtr_comm_share * 100)}%, ${insp.bst_stops_500m} halte BST)`,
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
      `${idx + 1}. *${item.zone_name}* (${catLabel}, ${item.commercial_zone_tier})`,
      `   Skor: *${item.net_feasibility.toFixed(0)}/100* | Ramai: ${item.suitability_score.toFixed(0)}% | Saingan: ${item.cannibalization_risk.toFixed(0)}% | Porsi +1: ${item.post_entry_market_share.toFixed(0)}%`,
      `   Maps: https://maps.google.com/?q=${item.lat.toFixed(5)},${item.lon.toFixed(5)}`
    );
  });
  return lines.join("\n");
}
