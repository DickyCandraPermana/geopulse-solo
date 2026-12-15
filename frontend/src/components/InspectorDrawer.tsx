import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  AtSign,
  Bookmark,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Copy,
  Download,
  ExternalLink,
  Flame,
  FolderKanban,
  FolderPlus,
  Globe,
  Loader2,
  MapPin,
  Moon,
  Phone,
  Printer,
  Scale,
  ShieldAlert,
  Store,
  TrendingUp,
  Users,
  X,
} from "lucide-react";
import {
  BRAND,
  buildGoogleMapsPoiUrl,
  buildGoogleMapsSearchUrl,
  buildPropertyLookupUrls,
  buildSingleWhatsappSummary,
  formatCommercialTierHint,
  formatDecisionStatus,
  formatPoiSource,
} from "../config/brand";
import { downloadHexKml } from "../lib/kml";
import type {
  CounterfactualResponse,
  InspectResponse,
  ProjectResponse,
  ShiftArrival,
  UserResponse,
} from "../types/geopulse";
import { CounterfactualCard } from "./CounterfactualCard";
import { ForecastPanel } from "./ForecastPanel";
import { ShapWaterfallChart } from "./ShapWaterfallChart";

interface Props {
  inspection: InspectResponse | null;
  loadingInspect: boolean;
  counterfactual: CounterfactualResponse | null;
  loadingCounterfactual: boolean;
  arrivedFromShift: ShiftArrival | null;
  onRunCounterfactual: () => void;
  onJumpToCell: (h3Id: string, shiftMeta?: ShiftArrival | null) => void;
  onFocusPoint: (lat: number, lon: number) => void;
  onDemoHighestRisk: () => void;
  onDemoBestOpportunity: () => void;
  isSavedForCompare: boolean;
  savedCount: number;
  onToggleSaveCompare: (item: InspectResponse) => void;
  onOpenCompare: () => void;
  onClose: () => void;
  user: UserResponse | null;
  projects: ProjectResponse[];
  activeProjectId: string | null;
  savingToProject: boolean;
  onSelectProject: (projectId: string) => void;
  onSaveToProject: (item: InspectResponse, targetProjectId?: string) => void;
  onOpenProjects: () => void;
}

const BADGE_CLASSES: Record<"rose" | "amber" | "emerald" | "teal", string> = {
  rose: "bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/40",
  amber:
    "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-500/40",
  emerald:
    "bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/40",
  teal: "bg-teal-50 text-teal-700 ring-teal-200 dark:bg-teal-500/15 dark:text-teal-300 dark:ring-teal-500/40",
};

function VerdictIcon({ tone }: { tone: "rose" | "amber" | "emerald" | "teal" }) {
  if (tone === "rose") return <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
  if (tone === "amber") return <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
  return <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
}

function formatHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function formatSocialLabel(url: string): string {
  const lower = url.toLowerCase();
  if (lower.includes("instagram.com")) return "Profil Instagram";
  if (lower.includes("facebook.com")) return "Halaman Facebook";
  return formatHostname(url);
}

export function InspectorDrawer({
  inspection,
  loadingInspect,
  counterfactual,
  loadingCounterfactual,
  arrivedFromShift,
  onRunCounterfactual,
  onJumpToCell,
  onFocusPoint,
  onDemoHighestRisk,
  onDemoBestOpportunity,
  isSavedForCompare,
  savedCount,
  onToggleSaveCompare,
  onOpenCompare,
  onClose,
  user,
  projects,
  activeProjectId,
  savingToProject,
  onSelectProject,
  onSaveToProject,
  onOpenProjects,
}: Props) {
  const [copiedWa, setCopiedWa] = useState(false);
  const [activeTab, setActiveTab] = useState<"analisis" | "proyeksi" | "sekitar">("analisis");
  const [poiFilter, setPoiFilter] = useState<"ALL" | "COMPETITOR" | "DEMAND">("ALL");
  const [expandedPoiId, setExpandedPoiId] = useState<string | null>(null);

  useEffect(() => {
    setExpandedPoiId(null);
  }, [inspection?.h3_id]);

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
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-teal-500 transition"
          >
            <TrendingUp className="h-4 w-4" aria-hidden="true" />
            Lihat Peluang Terbaik
          </button>
          <button
            type="button"
            onClick={onDemoHighestRisk}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-200 dark:hover:bg-rose-500/25 transition"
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

  const isArrivedShift = Boolean(
    inspection && arrivedFromShift && arrivedFromShift.targetH3Id === inspection.h3_id
  );
  const isLowRisk = Boolean(inspection && inspection.cannibalization_risk < 35);
  const primaryIsCompare = Boolean(isArrivedShift || isLowRisk);

  const filteredPois = inspection
    ? inspection.nearby_pois.filter((p) => poiFilter === "ALL" || p.role === poiFilter)
    : [];

  const matchingProjects = inspection
    ? projects.filter((p) => p.category === inspection.category)
    : [];
  const selectedProject =
    matchingProjects.find((p) => p.id === activeProjectId) ??
    matchingProjects[0] ??
    null;
  const savedInProject = Boolean(
    inspection &&
      selectedProject &&
      selectedProject.locations.some((loc) => loc.h3_id === inspection.h3_id)
  );

  return (
    <aside className="fixed inset-0 z-40 flex w-full flex-col border-l border-slate-200 bg-stone-50/95 overflow-y-auto md:static md:z-auto md:w-[420px] md:shrink-0 md:bg-stone-50/60 dark:border-slate-800/90 dark:bg-slate-950">
      {loadingInspect || !inspection || !decision ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin text-teal-600 dark:text-teal-400" />
          Sedang memuat data area dan saingan...
        </div>
      ) : (
        <>
          {/* Sticky Header */}
          <div className="sticky top-0 z-10 flex items-start justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-950">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-base font-extrabold text-slate-900 dark:text-white">
                  {inspection.zone_name}
                </h2>
                <span className="rounded-md bg-slate-200/70 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  #{inspection.h3_id.slice(-6)}
                </span>
              </div>
              <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                {inspection.kelurahan_name
                  ? `${inspection.kelurahan_name}${
                      inspection.kecamatan_name ? `, ${inspection.kecamatan_name}` : ""
                    } · `
                  : ""}
                {inspection.lat.toFixed(4)}, {inspection.lon.toFixed(4)} · ±0,10 km²
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-900 dark:hover:text-white"
              aria-label="Tutup panel"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="p-4 space-y-3.5">
            {/* Hero Decision Card */}
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3 shadow-2xs dark:border-slate-800 dark:bg-slate-900/80">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Kesimpulan Lokasi
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ring-1 ${BADGE_CLASSES[decision.tone]}`}
                >
                  <VerdictIcon tone={decision.tone} />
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

            {/* Contextual Next-Step Zone (stops infinite relocation loops) */}
            {isArrivedShift && arrivedFromShift ? (
              <div className="space-y-2">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-3 text-[11px] dark:border-emerald-500/30 dark:bg-emerald-950/30">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2">
                      <CheckCircle2
                        className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                        aria-hidden="true"
                      />
                      <div>
                        <div className="font-bold text-emerald-900 dark:text-emerald-200">
                          Titik rekomendasi terpilih
                        </div>
                        <p className="mt-0.5 text-emerald-800/90 dark:text-emerald-300/90">
                          Geser {arrivedFromShift.distanceM.toFixed(0)} m dari{" "}
                          <span className="font-semibold">{arrivedFromShift.originZone}</span>
                          {arrivedFromShift.riskReduction > 0
                            ? ` (saingan turun ${arrivedFromShift.riskReduction.toFixed(0)}%)`
                            : ""}
                          .
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onJumpToCell(arrivedFromShift.originH3Id, null)}
                      className="no-print inline-flex shrink-0 items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2 py-1 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-500/40 dark:bg-slate-900 dark:text-emerald-200 dark:hover:bg-slate-800 transition"
                    >
                      <ArrowLeft className="h-3 w-3" aria-hidden="true" />
                      Titik Awal
                    </button>
                  </div>
                </div>

                {isSavedForCompare ? (
                  <button
                    type="button"
                    onClick={onOpenCompare}
                    className="no-print flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-teal-500 transition"
                  >
                    <Scale className="h-4 w-4" aria-hidden="true" />
                    Buka Perbandingan ({savedCount}/3)
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onToggleSaveCompare(inspection)}
                    disabled={savedCount >= 3}
                    className="no-print flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-teal-500 disabled:opacity-50 transition"
                  >
                    <Bookmark className="h-4 w-4" aria-hidden="true" />
                    Simpan ke Bandingkan ({savedCount}/3)
                  </button>
                )}
              </div>
            ) : counterfactual ? (
              <CounterfactualCard
                data={counterfactual}
                onJumpToRecommended={(id, meta) => onJumpToCell(id, meta)}
                isSaved={isSavedForCompare}
                savedCount={savedCount}
                onSaveCurrent={() => onToggleSaveCompare(inspection)}
                onOpenCompare={onOpenCompare}
              />
            ) : isLowRisk ? (
              <div className="no-print space-y-1.5">
                {isSavedForCompare ? (
                  <button
                    type="button"
                    onClick={onOpenCompare}
                    className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-teal-500 transition"
                  >
                    <Scale className="h-4 w-4" aria-hidden="true" />
                    Buka Perbandingan ({savedCount}/3)
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onToggleSaveCompare(inspection)}
                    disabled={savedCount >= 3}
                    className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-teal-500 disabled:opacity-50 transition"
                  >
                    <Bookmark className="h-4 w-4" aria-hidden="true" />
                    Simpan ke Bandingkan ({savedCount}/3)
                  </button>
                )}
                <button
                  type="button"
                  onClick={onRunCounterfactual}
                  disabled={loadingCounterfactual}
                  className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-60 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 transition"
                >
                  {loadingCounterfactual ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Compass className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                  )}
                  Cek apakah ada titik lebih optimal (&lt; 1 km)
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onRunCounterfactual}
                disabled={loadingCounterfactual}
                className="no-print flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-teal-500 disabled:opacity-60 transition"
              >
                {loadingCounterfactual ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Compass className="h-4 w-4" aria-hidden="true" />
                )}
                Carikan Lokasi Lebih Lega (&lt; 1 km)
              </button>
            )}

            {/* Secondary Business Action Row */}
            <div
              className={`no-print grid gap-2 ${
                primaryIsCompare && !counterfactual ? "grid-cols-2" : "grid-cols-3"
              }`}
            >
              {(!primaryIsCompare || Boolean(counterfactual)) && (
                <button
                  type="button"
                  onClick={() => onToggleSaveCompare(inspection)}
                  disabled={!isSavedForCompare && savedCount >= 3}
                  className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-[11px] font-semibold ring-1 transition ${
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
              )}

              <button
                type="button"
                onClick={handleCopyWa}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-white px-2.5 py-2 text-[11px] font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700 transition"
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
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-white px-2.5 py-2 text-[11px] font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700 transition"
              >
                <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Cetak</span>
              </button>
            </div>

            {/* Save to Survey Project */}
            <div className="no-print rounded-xl border border-slate-200 bg-white p-2.5 space-y-2 dark:border-slate-800 dark:bg-slate-900/70">
              {user && matchingProjects.length > 1 && selectedProject && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                    Proyek target:
                  </span>
                  <select
                    value={selectedProject.id}
                    onChange={(e) => onSelectProject(e.target.value)}
                    aria-label="Pilih proyek survei"
                    className="max-w-[210px] rounded-lg border border-slate-200 bg-stone-50 px-2 py-1 text-[11px] font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {matchingProjects.map((proj) => (
                      <option key={proj.id} value={proj.id}>
                        {proj.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {savedInProject ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Tersimpan di {selectedProject?.name}
                  </span>
                  <button
                    type="button"
                    onClick={onOpenProjects}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 text-[11px] font-bold text-teal-800 hover:bg-teal-100 dark:border-teal-500/30 dark:bg-teal-500/15 dark:text-teal-200 transition"
                  >
                    <FolderKanban className="h-3.5 w-3.5" aria-hidden="true" />
                    Buka Proyek
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={savingToProject}
                  onClick={() => onSaveToProject(inspection, selectedProject?.id)}
                  className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-teal-200 bg-teal-50/80 px-3 py-2 text-xs font-bold text-teal-800 hover:bg-teal-100 disabled:opacity-60 dark:border-teal-500/30 dark:bg-teal-500/15 dark:text-teal-200 dark:hover:bg-teal-500/25 transition"
                >
                  {savingToProject ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>Simpan ke Proyek</span>
                </button>
              )}
            </div>

            {/* Segmented Detail Tabs */}
            <div
              className="no-print grid grid-cols-3 gap-1 rounded-xl bg-slate-200/70 p-1 dark:bg-slate-900"
              role="tablist"
              aria-label="Detail lokasi"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "analisis"}
                onClick={() => setActiveTab("analisis")}
                className={`min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg px-2 py-1.5 text-[11px] font-semibold leading-tight transition ${
                  activeTab === "analisis"
                    ? "bg-white text-slate-900 shadow-2xs dark:bg-slate-800 dark:text-white"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                }`}
              >
                Analisis Area
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "proyeksi"}
                onClick={() => setActiveTab("proyeksi")}
                className={`min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg px-2 py-1.5 text-[11px] font-semibold leading-tight transition ${
                  activeTab === "proyeksi"
                    ? "bg-white text-teal-800 shadow-2xs dark:bg-slate-800 dark:text-teal-300"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                }`}
              >
                Proyeksi 3-12 Bulan
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "sekitar"}
                onClick={() => setActiveTab("sekitar")}
                className={`min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg px-2 py-1.5 text-[11px] font-semibold leading-tight transition ${
                  activeTab === "sekitar"
                    ? "bg-white text-slate-900 shadow-2xs dark:bg-slate-800 dark:text-white"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                }`}
              >
                Sekitar &amp; Sewa ({inspection.nearby_pois.length})
              </button>
            </div>

            {/* Tab 1: Analisis Area (also printed) */}
            <div className={`space-y-3.5 ${activeTab === "analisis" ? "block" : "hidden print:block"}`}>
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
                {(inspection.wp_pop_2025 > 0 || inspection.viirs_ntl_2025 > 0) && (
                  <>
                    <div className="rounded-xl border border-slate-200 bg-white p-2.5 shadow-2xs dark:border-slate-800 dark:bg-slate-900/60">
                      <div className="flex items-center gap-1 text-slate-500 dark:text-slate-400">
                        <Users className="h-3 w-3 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                        Usia Muda 15-34 th
                      </div>
                      <div className="mt-0.5 font-semibold text-slate-900 dark:text-white tabular-nums">
                        {Math.round(inspection.wp_youth_15_34).toLocaleString("id-ID")} jiwa (
                        {Math.round(inspection.wp_youth_share * 100)}%)
                      </div>
                      <div className="mt-0.5 text-[10px] text-slate-400 dark:text-slate-500">
                        WorldPop 2025
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-2.5 shadow-2xs dark:border-slate-800 dark:bg-slate-900/60">
                      <div className="flex items-center gap-1 text-slate-500 dark:text-slate-400">
                        <Moon className="h-3 w-3 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                        Aktivitas Malam (VIIRS)
                      </div>
                      <div className="mt-0.5 font-semibold text-slate-900 dark:text-white tabular-nums">
                        {inspection.viirs_ntl_2025.toFixed(1).replace(".", ",")} nW ·{" "}
                        {inspection.viirs_ntl_2025 >= 28
                          ? "Tinggi"
                          : inspection.viirs_ntl_2025 >= 18
                          ? "Sedang"
                          : "Tenang"}
                      </div>
                      <div className="mt-0.5 text-[10px] text-slate-400 dark:text-slate-500">
                        Cahaya malam 2025
                      </div>
                    </div>
                  </>
                )}
              </div>

              <ShapWaterfallChart
                items={inspection.shap_contributions}
                baseValue={inspection.shap_base_value}
              />
            </div>

            {/* Tab 2: Proyeksi 3-12 Bulan (also printed) */}
            <div className={`space-y-3.5 ${activeTab === "proyeksi" ? "block" : "hidden print:block"}`}>
              <ForecastPanel
                h3Id={inspection.h3_id}
                category={inspection.category}
              />
            </div>

            {/* Tab 3: Sekitar & Sewa (also printed) */}
            <div className={`space-y-3.5 ${activeTab === "sekitar" ? "block" : "hidden print:block"}`}>
              {/* Official Pemkot Surakarta Zoning & Property Lookup */}
              {(() => {
                const tierInfo = formatCommercialTierHint(inspection.commercial_zone_tier);
                const propUrls = buildPropertyLookupUrls(inspection);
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
                      Gambaran kelas sewa ini mengacu pada Perwali Surakarta No. 24/2024 (NSR Rp{" "}
                      {inspection.perwali_nsr_jt.toFixed(1).replace(".", ",")} jt/m²/thn) dan peta
                      RDTR Pemkot Surakarta. Tetap cek NJOP dan harga sewa ruko langsung di lokasi.
                    </p>
                    <div className="no-print border-t border-slate-100 pt-2 dark:border-slate-800 space-y-2">
                      <div>
                        <div className="mb-1.5 text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                          Cek Properti &amp; Batas Wilayah Sekitar:
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <a
                            href={propUrls.rentSearchUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-teal-50 px-2.5 py-1 text-[10px] font-bold text-teal-700 ring-1 ring-teal-200 hover:bg-teal-100 dark:bg-teal-500/15 dark:text-teal-300 dark:ring-teal-500/30 transition"
                          >
                            <span>Cari Ruko Sewa</span>
                            <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                          </a>
                          <a
                            href={propUrls.landSaleSearchUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-teal-50 px-2.5 py-1 text-[10px] font-bold text-teal-700 ring-1 ring-teal-200 hover:bg-teal-100 dark:bg-teal-500/15 dark:text-teal-300 dark:ring-teal-500/30 transition"
                          >
                            <span>Cari Tanah Dijual</span>
                            <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                          </a>
                          <a
                            href={propUrls.bhumiZntUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Buka Peta Zona Nilai Tanah resmi ATR/BPN"
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-stone-100 px-2.5 py-1 text-[10px] font-bold text-slate-700 ring-1 ring-slate-200 hover:bg-stone-200 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700 dark:hover:bg-slate-700 transition"
                          >
                            <span>Cek ZNT (BHUMI)</span>
                            <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                          </a>
                          <button
                            type="button"
                            onClick={() => downloadHexKml(inspection, counterfactual)}
                            title="Impor ke Google My Maps atau Google Earth untuk melihat garis batas area"
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-stone-100 px-2.5 py-1 text-[10px] font-bold text-slate-700 ring-1 ring-slate-200 hover:bg-stone-200 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700 dark:hover:bg-slate-700 transition"
                          >
                            <Download className="h-2.5 w-2.5" aria-hidden="true" />
                            <span>Unduh Batas (.KML)</span>
                          </button>
                        </div>
                      </div>
                      <p className="text-[10px] leading-relaxed text-slate-500 dark:text-slate-400">
                        Aktifkan mode <strong>Satelit</strong> dan <strong>Opasitas 0%</strong> di
                        peta untuk melihat garis batas langsung di atas atap bangunan, atau impor
                        file .KML ini ke{" "}
                        <a
                          href="https://www.google.com/maps/d/"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-semibold text-teal-700 underline dark:text-teal-300"
                        >
                          Google My Maps
                        </a>
                        .
                      </p>
                    </div>
                  </div>
                );
              })()}

              {/* Nearby POIs + Filter + Live Google Maps Verification Link */}
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs space-y-2.5 dark:border-slate-800 dark:bg-slate-900/60">
                <div className="flex items-center justify-between gap-2">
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

                {inspection.nearby_pois.length > 0 && (
                  <div className="no-print flex items-center gap-1">
                    {(
                      [
                        { id: "ALL", label: "Semua" },
                        { id: "COMPETITOR", label: "Saingan" },
                        { id: "DEMAND", label: "Pendukung" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setPoiFilter(opt.id)}
                        className={`rounded-lg px-2 py-1 text-[10px] font-semibold transition ${
                          poiFilter === opt.id
                            ? "bg-teal-600 text-white"
                            : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}

                {filteredPois.length === 0 ? (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {inspection.nearby_pois.length === 0
                      ? "Belum ada tempat tercatat di sekitar titik ini."
                      : "Tidak ada titik pada filter ini."}
                  </p>
                ) : (
                  <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                    {filteredPois.map((poi) => {
                      const isExpanded = expandedPoiId === poi.poi_id;
                      return (
                        <div
                          key={poi.poi_id}
                          className={`rounded-lg border transition ${
                            isExpanded
                              ? "border-teal-300 bg-teal-50/40 dark:border-teal-500/40 dark:bg-slate-900"
                              : "border-slate-200/80 bg-stone-50/70 hover:border-slate-300 dark:border-slate-800/70 dark:bg-slate-950/70 dark:hover:border-slate-700"
                          }`}
                        >
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={() => setExpandedPoiId(isExpanded ? null : poi.poi_id)}
                            className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left text-[11px]"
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
                              <span className="block truncate text-[10px] text-slate-500 dark:text-slate-400">
                                {poi.role === "COMPETITOR" ? "Saingan sejenis" : "Pendukung ramai"} ·{" "}
                                {poi.sub_category} · {formatPoiSource(poi.source)}
                              </span>
                            </div>
                            <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                              {poi.distance_m.toFixed(0)} m
                              {isExpanded ? (
                                <ChevronUp className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />
                              )}
                            </span>
                          </button>

                          {isExpanded && (
                            <div className="border-t border-slate-200/80 px-2.5 py-2.5 space-y-2 text-[11px] bg-white/90 rounded-b-lg dark:border-slate-800 dark:bg-slate-950/90">
                              <div className="space-y-1.5 text-slate-600 dark:text-slate-300">
                                <div className="flex items-start gap-2">
                                  <MapPin
                                    className="mt-0.5 h-3 w-3 shrink-0 text-teal-600 dark:text-teal-400"
                                    aria-hidden="true"
                                  />
                                  <span>
                                    {poi.address
                                      ? poi.address
                                      : `Koordinat ${poi.lat.toFixed(5)}, ${poi.lon.toFixed(5)}`}
                                  </span>
                                </div>

                                {poi.phone && (
                                  <div className="flex items-center gap-2">
                                    <Phone
                                      className="h-3 w-3 shrink-0 text-teal-600 dark:text-teal-400"
                                      aria-hidden="true"
                                    />
                                    <a
                                      href={`tel:${poi.phone}`}
                                      className="font-medium text-slate-800 hover:text-teal-700 hover:underline dark:text-slate-200 dark:hover:text-teal-300"
                                    >
                                      {poi.phone}
                                    </a>
                                  </div>
                                )}

                                {poi.website && (
                                  <div className="flex items-center gap-2">
                                    <Globe
                                      className="h-3 w-3 shrink-0 text-teal-600 dark:text-teal-400"
                                      aria-hidden="true"
                                    />
                                    <a
                                      href={poi.website}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="truncate font-medium text-teal-700 hover:underline dark:text-teal-300"
                                    >
                                      {formatHostname(poi.website)}
                                    </a>
                                  </div>
                                )}

                                {poi.social && (
                                  <div className="flex items-center gap-2">
                                    <AtSign
                                      className="h-3 w-3 shrink-0 text-teal-600 dark:text-teal-400"
                                      aria-hidden="true"
                                    />
                                    <a
                                      href={poi.social}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="truncate font-medium text-teal-700 hover:underline dark:text-teal-300"
                                    >
                                      {formatSocialLabel(poi.social)}
                                    </a>
                                  </div>
                                )}
                              </div>

                              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                Sumber: {formatPoiSource(poi.source)}
                                {poi.updated_at ? ` · Diperbarui ${poi.updated_at}` : ""}
                              </div>

                              <div className="no-print flex flex-wrap gap-1.5 pt-0.5">
                                <button
                                  type="button"
                                  onClick={() => onFocusPoint(poi.lat, poi.lon)}
                                  className="inline-flex min-h-[30px] items-center gap-1 rounded-lg bg-teal-600 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-teal-500 transition"
                                >
                                  <MapPin className="h-3 w-3" aria-hidden="true" />
                                  Fokus di Peta
                                </button>
                                <a
                                  href={buildGoogleMapsPoiUrl(poi.name, poi.lat, poi.lon)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 transition"
                                >
                                  <span>Buka di Google Maps</span>
                                  <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                                </a>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </aside>
  );
}
