import { Compass, Loader2, MapPin, ShieldAlert, Store, X } from "lucide-react";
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
  onClose: () => void;
}

export function InspectorDrawer({
  inspection,
  loadingInspect,
  counterfactual,
  loadingCounterfactual,
  onRunCounterfactual,
  onJumpToCell,
  onClose,
}: Props) {
  if (!inspection && !loadingInspect) {
    return (
      <aside className="hidden md:flex w-96 shrink-0 flex-col justify-center border-l border-slate-800/90 bg-slate-950/95 p-6 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-900 text-cyan-400 ring-1 ring-slate-800">
          <MapPin className="h-6 w-6" />
        </div>
        <h3 className="text-sm font-semibold text-white">Pilih Sel Heksagon H3</h3>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
          Klik salah satu kolom 3D di peta Kota Surakarta, atau tekan tombol{" "}
          <strong className="text-rose-300">Demo Titik Jenuh</strong> di atas untuk melihat audit{" "}
          <span className="text-cyan-300">TreeSHAP</span> dan simulasi{" "}
          <span className="text-emerald-300">Geser Lokasi (&lt; 1 km)</span>.
        </p>
      </aside>
    );
  }

  return (
    <aside className="flex w-full md:w-[420px] shrink-0 flex-col border-l border-slate-800/90 bg-slate-950/95 overflow-y-auto">
      {loadingInspect || !inspection ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin text-cyan-400" />
          Memuat profil sel H3 &amp; TreeSHAP...
        </div>
      ) : (
        <div className="p-4 space-y-4">
          {/* Header */}
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-white">{inspection.zone_name}</h2>
                <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                  {inspection.h3_id}
                </span>
              </div>
              <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                {inspection.lat.toFixed(5)}, {inspection.lon.toFixed(5)}
              </p>
            </div>
            <button
              onClick={onClose}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-900 hover:text-white cursor-pointer"
              aria-label="Tutup panel"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Decision Badge & Dual Score Gauges */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] uppercase tracking-wider text-slate-400">Status Kelayakan</span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ${
                  inspection.cannibalization_risk >= 65
                    ? "bg-rose-500/15 text-rose-300 ring-rose-500/40"
                    : inspection.cannibalization_risk >= 35
                    ? "bg-amber-500/15 text-amber-200 ring-amber-500/40"
                    : "bg-emerald-500/15 text-emerald-300 ring-emerald-500/40"
                }`}
              >
                {inspection.decision_status}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg bg-slate-950/80 p-2 border border-slate-800/70">
                <div className="text-[10px] text-slate-400">Suitability</div>
                <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-cyan-300">
                  {inspection.suitability_score.toFixed(1)}%
                </div>
              </div>
              <div className="rounded-lg bg-slate-950/80 p-2 border border-slate-800/70">
                <div className="text-[10px] text-slate-400">Cannibalization</div>
                <div
                  className={`mt-0.5 font-mono text-base font-bold tabular-nums ${
                    inspection.cannibalization_risk >= 65
                      ? "text-rose-400"
                      : inspection.cannibalization_risk >= 35
                      ? "text-amber-300"
                      : "text-emerald-400"
                  }`}
                >
                  {inspection.cannibalization_risk.toFixed(1)}%
                </div>
              </div>
              <div className="rounded-lg bg-slate-950/80 p-2 border border-slate-800/70">
                <div className="text-[10px] text-slate-400">Net Score</div>
                <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-emerald-300">
                  {inspection.net_feasibility.toFixed(1)}
                </div>
              </div>
            </div>
          </div>

          {/* Primary Action: Counterfactual Search */}
          <button
            onClick={onRunCounterfactual}
            disabled={loadingCounterfactual}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-600 to-emerald-600 px-4 py-2.5 text-xs font-semibold text-white shadow-lg shadow-cyan-950/50 hover:from-cyan-500 hover:to-emerald-500 disabled:opacity-60 transition cursor-pointer"
          >
            {loadingCounterfactual ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Compass className="h-4 w-4" />
            )}
            Cari Titik Geser Optimal (&lt; 1 km)
          </button>

          {counterfactual && (
            <CounterfactualCard data={counterfactual} onJumpToRecommended={onJumpToCell} />
          )}

          {/* Spatial Context Metrics */}
          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-2.5">
              <div className="text-slate-400">Kompetitor (Sel / 1 km)</div>
              <div className="mt-0.5 font-mono font-semibold text-white tabular-nums">
                {inspection.target_count} di sel / {inspection.comp_count_1km_lto} radius 1 km
              </div>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-2.5">
              <div className="text-slate-400">Jalan &amp; Pembatasan</div>
              <div className="mt-0.5 font-mono font-semibold text-white tabular-nums">
                {inspection.road_segments} segmen ({(inspection.oneway_ratio * 100).toFixed(0)}% restricted)
              </div>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-2.5">
              <div className="text-slate-400">Demand Sekitar</div>
              <div className="mt-0.5 font-mono font-semibold text-white tabular-nums">
                {inspection.edu_count} edu · {inspection.food_non_target} F&amp;B · {inspection.retail_count} ritel
              </div>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-2.5">
              <div className="text-slate-400">Huff Gravity Index</div>
              <div className="mt-0.5 font-mono font-semibold text-white tabular-nums">
                {inspection.huff_comp_index_lto.toFixed(2)} (ρ={inspection.supply_demand_ratio.toFixed(3)})
              </div>
            </div>
          </div>

          {/* TreeSHAP Chart */}
          <ShapWaterfallChart
            items={inspection.shap_contributions}
            baseValue={inspection.shap_base_value}
          />

          {/* Nearby POIs */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
            <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
              <Store className="h-3.5 w-3.5 text-cyan-400" />
              POI Terdekat di Catchment (Overture Solo)
            </h4>
            {inspection.nearby_pois.length === 0 ? (
              <p className="text-[11px] text-slate-400">Tidak ada POI bernama di ring sekitar.</p>
            ) : (
              <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                {inspection.nearby_pois.map((poi) => (
                  <div
                    key={poi.poi_id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-slate-950/70 px-2.5 py-1.5 text-[11px] border border-slate-800/70"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        {poi.role === "COMPETITOR" ? (
                          <ShieldAlert className="h-3 w-3 shrink-0 text-rose-400" />
                        ) : (
                          <span className="h-2 w-2 shrink-0 rounded-full bg-cyan-400" />
                        )}
                        <span className="truncate font-medium text-slate-200">{poi.name}</span>
                      </div>
                      <span className="text-[10px] text-slate-400">{poi.sub_category}</span>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] tabular-nums text-slate-400">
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
