import { useState } from "react";
import {
  Bookmark,
  Building2,
  Check,
  Compass,
  Copy,
  ExternalLink,
  Flame,
  Loader2,
  MapPin,
  Printer,
  ShieldAlert,
  Store,
  TrendingUp,
  Users,
  X,
} from "lucide-react";
import {
  BRAND,
  buildGoogleMapsSearchUrl,
  buildSingleWhatsappSummary,
  formatCommercialTierHint,
  formatDecisionStatus,
} from "../config/brand";
import type { CounterfactualResponse, InspectResponse } from "../types/geopulse";
import { CounterfactualCard } from "./CounterfactualCard";
import { ShapWaterfallChart } from "./ShapWaterfallChart";

interface Props {
  inspection: InspectResponse | null;
  loadingInspect: boolean;
  counterfactual: CounterfactualResponse | null;
  loadingCounterfactual: boolean;
  onRunCounterfactual: () => void;
  onJumpToCell: (h3Id: string) => void;
  onDemoHighestRisk: () => void;
  onDemoBestOpportunity: () => void;
  isSavedForCompare: boolean;
  savedCount: number;
  onToggleSaveCompare: (item: InspectResponse) => void;
  onClose: () => void;
}

const BADGE_CLASSES: Record<"rose" | "amber" | "emerald" | "teal", string> = {
  rose: "bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/40",
  amber:
    "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-500/40",
  emerald:
    "bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/40",
  teal: "bg-teal-50 text-teal-700 ring-teal-200 dark:bg-teal-500/15 dark:text-teal-300 dark:ring-teal-500/40",
};

export function InspectorDrawer({
  inspection,
  loadingInspect,
  counterfactual,
  loadingCounterfactual,
  onRunCounterfactual,
  onJumpToCell,
  onDemoHighestRisk,
  onDemoBestOpportunity,
  isSavedForCompare,
  savedCount,
  onToggleSaveCompare,
  onClose,
}: Props) {
  const [copiedWa, setCopiedWa] = useState(false);

  if (!inspection && !loadingInspect) {
    return (
      <aside className="hidden md:flex w-96 shrink-0 flex-col justify-center border-l border-slate-200 bg-white p-6 dark:border-slate-800/90 dark:bg-slate-950/95">
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-50 text-teal-600 ring-1 ring-teal-200 dark:bg-slate-900 dark:text-teal-400 dark:ring-slate-800">
          <MapPin className="h-6 w-6" aria-hidden="true" />
        </div>
        <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
          {BRAND.heroHeadline}
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
          {BRAND.heroSubtitle}
        </p>

        <ol className="mt-5 space-y-2.5 text-xs text-slate-700 dark:text-slate-300">
          <li className="flex items-start gap-2.5">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-teal-600 text-[10px] font-bold text-white">
              1
            </span>
            <span>Pilih jenis usaha atau cari patokan Solo di bar atas.</span>
          </li>
          <li className="flex items-start gap-2.5">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-teal-600 text-[10px] font-bold text-white">
              2
            </span>
            <span>Klik area incaran di peta {BRAND.city} untuk melihat skor &amp; saingan.</span>
          </li>
          <li className="flex items-start gap-2.5">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-teal-600 text-[10px] font-bold text-white">
              3
            </span>
            <span>Simpan hingga 3 calon lokasi untuk dibandingkan atau kirim ke WhatsApp.</span>
          </li>
        </ol>

        <div className="mt-6 space-y-2">
          <button
            type="button"
            onClick={onDemoBestOpportunity}
            className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-teal-500 transition"
          >
            <TrendingUp className="h-4 w-4" aria-hidden="true" />
            Lihat Peluang Terbaik
          </button>
          <button
            type="button"
            onClick={onDemoHighestRisk}
            className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-200 dark:hover:bg-rose-500/25 transition"
          >
            <Flame className="h-3.5 w-3.5 text-amber-600 dark:text-rose-400" aria-hidden="true" />
            Contoh Area Terlalu Padat
          </button>
        </div>
      </aside>
    );
  }

  const decision = inspection
    ? formatDecisionStatus(inspection.suitability_score, inspection.cannibalization_risk)
    : null;

  const handleCopyWa = async () => {
    if (!inspection) return;
    try {
      await navigator.clipboard.writeText(buildSingleWhatsappSummary(inspection, counterfactual));
      setCopiedWa(true);
      window.setTimeout(() => setCopiedWa(false), 2000);
    } catch {
      /* ignore clipboard denial */
    }
  };

  return (
    <aside className="fixed inset-0 z-40 flex w-full flex-col border-l border-slate-200 bg-stone-50/95 overflow-y-auto md:static md:z-auto md:w-[420px] md:shrink-0 md:bg-stone-50/60 dark:border-slate-800/90 dark:bg-slate-950">
      {loadingInspect || !inspection || !decision ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin text-teal-600 dark:text-teal-400" />
          Memuat profil area &amp; hitungan saingan...
        </div>
      ) : (
        <div className="p-4 space-y-3.5">
          {/* Header */}
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                  {inspection.zone_name}
                </h2>
                <span className="rounded-md bg-slate-200/70 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  #{inspection.h3_id.slice(-6)}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                {inspection.kelurahan_name
                  ? `${inspection.kelurahan_name}${
                      inspection.kecamatan_name ? `, ${inspection.kecamatan_name}` : ""
                    } · `
                  : ""}
                {inspection.lat.toFixed(4)}, {inspection.lon.toFixed(4)} · {BRAND.city}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 dark:hover:bg-slate-900 dark:hover:text-white"
              aria-label="Tutup panel"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Hero Decision Card */}
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3 shadow-2xs dark:border-slate-800 dark:bg-slate-900/80">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Kesimpulan Lokasi
              </span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ring-1 ${BADGE_CLASSES[decision.tone]}`}
              >
                {decision.label}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg border border-teal-200/80 bg-teal-50/60 p-2 dark:border-teal-500/30 dark:bg-teal-950/30">
                <div className="text-[10px] font-medium text-teal-700 dark:text-teal-300">
                  Skor Lokasi
                </div>
                <div className="mt-0.5 text-lg font-extrabold tabular-nums text-teal-700 dark:text-teal-300">
                  {inspection.net_feasibility.toFixed(0)}
                  <span className="text-xs font-medium text-teal-600/70 dark:text-teal-400/70">
                    /100
                  </span>
                </div>
              </div>
              <div className="rounded-lg border border-slate-200/80 bg-stone-50/70 p-2 dark:border-slate-800/70 dark:bg-slate-950/80">
                <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                  Potensi Ramai
                </div>
                <div className="mt-0.5 text-lg font-extrabold tabular-nums text-slate-900 dark:text-cyan-300">
                  {inspection.suitability_score.toFixed(0)}%
                </div>
              </div>
              <div className="rounded-lg border border-slate-200/80 bg-stone-50/70 p-2 dark:border-slate-800/70 dark:bg-slate-950/80">
                <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                  Tingkat Saingan
                </div>
                <div
                  className={`mt-0.5 text-lg font-extrabold tabular-nums ${
                    inspection.cannibalization_risk >= 65
                      ? "text-rose-600 dark:text-rose-400"
                      : inspection.cannibalization_risk >= 35
                      ? "text-amber-600 dark:text-amber-300"
                      : "text-emerald-600 dark:text-emerald-400"
                  }`}
                >
                  {inspection.cannibalization_risk.toFixed(0)}%
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-slate-200/80 bg-stone-50/80 px-3 py-2 text-[11px] dark:border-slate-800/60 dark:bg-slate-950/60">
              <span className="text-slate-600 dark:text-slate-400">
                Estimasi porsi pasar jika buka 1 gerai:
              </span>
              <span className="font-bold text-teal-700 dark:text-emerald-300 tabular-nums">
                {inspection.post_entry_market_share.toFixed(0)}% pembeli sekitar
              </span>
            </div>
          </div>

          {/* Primary Action: Relocation Suggestion */}
          <button
            type="button"
            onClick={onRunCounterfactual}
            disabled={loadingCounterfactual}
            className="no-print flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-teal-600 to-emerald-600 px-4 py-2.5 text-xs font-bold text-white shadow-md shadow-teal-900/15 hover:from-teal-500 hover:to-emerald-500 disabled:opacity-60 transition"
          >
            {loadingCounterfactual ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Compass className="h-4 w-4" aria-hidden="true" />
            )}
            Carikan Lokasi Lebih Lega (&lt; 1 km)
          </button>

          {/* Business Decision Action Row: Compare + Share WA + Print */}
          <div className="no-print grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => onToggleSaveCompare(inspection)}
              disabled={!isSavedForCompare && savedCount >= 3}
              className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-[11px] font-semibold ring-1 transition ${
                isSavedForCompare
                  ? "bg-teal-600 text-white ring-teal-600"
                  : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50 disabled:opacity-50 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700"
              }`}
              title={
                !isSavedForCompare && savedCount >= 3
                  ? "Maksimal 3 lokasi tersimpan"
                  : "Simpan untuk dibandingkan"
              }
            >
              <Bookmark className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{isSavedForCompare ? "Tersimpan" : "Bandingkan"}</span>
            </button>

            <button
              type="button"
              onClick={handleCopyWa}
              className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-white px-2.5 py-2 text-[11px] font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700 transition"
            >
              {copiedWa ? (
                <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{copiedWa ? "Tersalin!" : "Salin WA"}</span>
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-white px-2.5 py-2 text-[11px] font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700 transition"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Cetak</span>
            </button>
          </div>

          {counterfactual && (
            <CounterfactualCard data={counterfactual} onJumpToRecommended={onJumpToCell} />
          )}

          {/* Business Context Cards */}
          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <div className="rounded-xl border border-slate-200 bg-white p-2.5 shadow-2xs dark:border-slate-800 dark:bg-slate-900/60">
              <div className="flex items-center gap-1 text-slate-500 dark:text-slate-400">
                <Users className="h-3 w-3 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                Perkiraan Penduduk
              </div>
              <div className="mt-0.5 font-semibold text-slate-900 dark:text-white tabular-nums">
                {inspection.est_population.toLocaleString("id-ID")} jiwa ({inspection.kos_dorm_count}{" "}
                kos)
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-2.5 shadow-2xs dark:border-slate-800 dark:bg-slate-900/60">
              <div className="flex items-center gap-1 text-slate-500 dark:text-slate-400">
                <Building2 className="h-3 w-3 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                Rumah &amp; Bangunan
              </div>
              <div className="mt-0.5 font-semibold text-slate-900 dark:text-white tabular-nums">
                {inspection.building_count} bangunan ({inspection.res_buildings} rumah/kos)
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-2.5 shadow-2xs dark:border-slate-800 dark:bg-slate-900/60">
              <div className="text-slate-500 dark:text-slate-400">Saingan Sejenis</div>
              <div className="mt-0.5 font-semibold text-slate-900 dark:text-white tabular-nums">
                {inspection.target_count} di sini · {inspection.comp_count_1km_lto} dlm 1 km
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-2.5 shadow-2xs dark:border-slate-800 dark:bg-slate-900/60">
              <div className="text-slate-500 dark:text-slate-400">Pusat Keramaian &amp; Akses</div>
              <div className="mt-0.5 font-semibold text-slate-900 dark:text-white tabular-nums">
                {inspection.edu_count} sekolah · {inspection.bst_stops_500m} halte BST
              </div>
            </div>
          </div>

          {/* Official Pemkot Surakarta Zoning & Commercial Class Proxy */}
          {(() => {
            const tierInfo = formatCommercialTierHint(inspection.commercial_zone_tier);
            return (
              <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs space-y-2 dark:border-slate-800 dark:bg-slate-900/60">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
                    Kelas Kawasan &amp; Tata Ruang Resmi
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${BADGE_CLASSES[tierInfo.tone]}`}
                  >
                    {inspection.commercial_zone_tier}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                  <span>{tierInfo.costHint}</span>
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    RDTR Komersial {Math.round(inspection.rdtr_comm_share * 100)}%
                  </span>
                </div>
                <p className="text-[10px] leading-relaxed text-slate-500 dark:text-slate-400">
                  Proksi kelas biaya lokasi berdasarkan Perwali Surakarta No. 24/2024 (NSR Rp{" "}
                  {inspection.perwali_nsr_jt.toFixed(1).replace(".", ",")} jt/m²/thn) dan pola
                  ruang RDTR Geoportal Surakarta (bukan pengganti NJOP PBB per bidang).
                </p>
              </div>
            );
          })()}

          {/* Human-Friendly Factor Breakdown */}
          <ShapWaterfallChart
            items={inspection.shap_contributions}
            baseValue={inspection.shap_base_value}
          />

          {/* Nearby POIs + Live Google Maps Verification Link */}
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs dark:border-slate-800 dark:bg-slate-900/60">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h4 className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200">
                <Store className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                Tempat &amp; Saingan Terdekat
              </h4>
              <a
                href={buildGoogleMapsSearchUrl(inspection.category, inspection.lat, inspection.lon)}
                target="_blank"
                rel="noopener noreferrer"
                className="no-print inline-flex items-center gap-1 rounded-lg bg-teal-50 px-2 py-1 text-[10px] font-bold text-teal-700 ring-1 ring-teal-200 hover:bg-teal-100 dark:bg-teal-500/15 dark:text-teal-300 dark:ring-teal-500/30 transition"
              >
                <span>Cek di Google Maps</span>
                <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
              </a>
            </div>
            {inspection.nearby_pois.length === 0 ? (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Belum ada tempat tercatat di sekitar titik ini.
              </p>
            ) : (
              <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                {inspection.nearby_pois.map((poi) => (
                  <div
                    key={poi.poi_id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-stone-50/70 px-2.5 py-1.5 text-[11px] dark:border-slate-800/70 dark:bg-slate-950/70"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        {poi.role === "COMPETITOR" ? (
                          <ShieldAlert
                            className="h-3 w-3 shrink-0 text-rose-500 dark:text-rose-400"
                            aria-hidden="true"
                          />
                        ) : (
                          <span className="h-2 w-2 shrink-0 rounded-full bg-teal-500 dark:bg-teal-400" />
                        )}
                        <span className="truncate font-semibold text-slate-800 dark:text-slate-200">
                          {poi.name}
                        </span>
                      </div>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">
                        {poi.role === "COMPETITOR" ? "Saingan sejenis" : "Pendukung ramai"} ·{" "}
                        {poi.sub_category}
                      </span>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                      {poi.distance_m.toFixed(0)} m
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
