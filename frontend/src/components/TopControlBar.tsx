import { Box, Flame, Layers, MapPin } from "lucide-react";
import type { CategoryMetrics, CategoryType, RiskFilterType } from "../types/geopulse";

interface Props {
  categories: CategoryMetrics[];
  selectedCategory: CategoryType;
  onSelectCategory: (cat: CategoryType) => void;
  riskFilter: RiskFilterType;
  onChangeRiskFilter: (rf: RiskFilterType) => void;
  extruded: boolean;
  onToggleExtruded: () => void;
  showPois: boolean;
  onToggleShowPois: () => void;
  onDemoHighestRisk: () => void;
  cellCount: number;
}

const RISK_OPTIONS: { value: RiskFilterType; label: string }[] = [
  { value: "all", label: "Semua Sel" },
  { value: "low", label: "Aman (<35%)" },
  { value: "moderate", label: "Moderat" },
  { value: "high", label: "Jenuh (>65%)" },
];

export function TopControlBar({
  categories,
  selectedCategory,
  onSelectCategory,
  riskFilter,
  onChangeRiskFilter,
  extruded,
  onToggleExtruded,
  showPois,
  onToggleShowPois,
  onDemoHighestRisk,
  cellCount,
}: Props) {
  const activeMetrics = categories.find((c) => c.category === selectedCategory);

  return (
    <header className="z-20 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/90 bg-slate-950/90 px-4 py-2.5 backdrop-blur-md">
      {/* Brand */}
      <div className="flex items-center gap-3">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-500/15 text-cyan-400 ring-1 ring-cyan-500/30">
          <MapPin className="h-4 w-4" />
        </div>
        <div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold tracking-tight text-white">GeoPulse</span>
            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
              SURAKARTA H3-R9
            </span>
          </div>
          <p className="text-[11px] text-slate-400">
            Spatial Suitability &amp; Cannibalization Telemetry ({cellCount} sel aktif)
          </p>
        </div>
      </div>

      {/* Category Switcher */}
      <div className="flex items-center gap-1 rounded-lg bg-slate-900 p-1 ring-1 ring-slate-800">
        {categories.map((cat) => {
          const active = cat.category === selectedCategory;
          return (
            <button
              key={cat.category}
              onClick={() => onSelectCategory(cat.category)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                active
                  ? "bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/40"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {cat.label}
            </button>
          );
        })}
      </div>

      {/* Risk Filter + Toggles + Metrics + Demo Button */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="hidden xl:flex items-center gap-1 rounded-lg bg-slate-900 p-1 ring-1 ring-slate-800">
          {RISK_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              onClick={() => onChangeRiskFilter(opt.value)}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                riskFilter === opt.value
                  ? "bg-slate-800 text-white"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <button
          onClick={onToggleExtruded}
          className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium ring-1 transition cursor-pointer ${
            extruded
              ? "bg-indigo-500/20 text-indigo-200 ring-indigo-500/40"
              : "bg-slate-900 text-slate-400 ring-slate-800 hover:text-slate-200"
          }`}
          title="Toggle 3D Hexagon Extrusion"
        >
          <Box className="h-3.5 w-3.5" />
          3D
        </button>

        <button
          onClick={onToggleShowPois}
          className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium ring-1 transition cursor-pointer ${
            showPois
              ? "bg-cyan-500/20 text-cyan-200 ring-cyan-500/40"
              : "bg-slate-900 text-slate-400 ring-slate-800 hover:text-slate-200"
          }`}
          title="Tampilkan titik POI sekitar sel terpilih"
        >
          <Layers className="h-3.5 w-3.5" />
          POIs
        </button>

        {activeMetrics && (
          <div className="hidden lg:flex items-center gap-2.5 rounded-lg bg-slate-900/90 px-3 py-1.5 ring-1 ring-slate-800 font-mono text-[11px] tabular-nums text-slate-300">
            <span>
              AUC <strong className="text-emerald-400">{activeMetrics.roc_auc.toFixed(3)}</strong>
            </span>
            <span className="text-slate-700">|</span>
            <span>
              NDCG@10 <strong className="text-cyan-400">{activeMetrics.ndcg_at_10.toFixed(3)}</strong>
            </span>
            <span className="text-slate-700">|</span>
            <span>
              Moran&apos;s I <strong className="text-indigo-300">{activeMetrics.morans_i.toFixed(3)}</strong>
            </span>
          </div>
        )}

        <button
          onClick={onDemoHighestRisk}
          className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-rose-200 ring-1 ring-rose-500/40 hover:bg-rose-500/30 transition cursor-pointer"
        >
          <Flame className="h-3.5 w-3.5 text-rose-400" />
          Demo Titik Jenuh
        </button>
      </div>
    </header>
  );
}
