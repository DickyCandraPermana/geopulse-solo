import { useEffect, useState } from "react";
import {
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Info,
  Loader2,
  PieChart,
  X,
} from "lucide-react";
import { BRAND, CATEGORY_UI } from "../config/brand";
import {
  ENABLED_CATEGORIES,
  isSingleCategoryMode,
} from "../config/categories";
import { fetchBenchmarks } from "../lib/api";
import type { CategoryMetrics, CategoryType, ModelBenchmark } from "../types/geopulse";

interface Props {
  open: boolean;
  onClose: () => void;
  categories: CategoryMetrics[];
  selectedCategory: CategoryType;
  onSelectCategory: (cat: CategoryType) => void;
}

const FEATURE_SET_BADGE: Record<string, string> = {
  poi_roads: "POI + Roads",
  poi_roads_buildings: "+ Buildings",
  poi_roads_buildings_pop: "+ Populasi & OSM",
  full: "Full + Spatial Lag",
};

export function BenchmarkModal({
  open,
  onClose,
  categories,
  selectedCategory,
  onSelectCategory,
}: Props) {
  const [showTechnical, setShowTechnical] = useState(false);
  const [rows, setRows] = useState<ModelBenchmark[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !showTechnical || rows.length > 0) return;
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    fetchBenchmarks()
      .then((data) => {
        if (!ctrl.signal.aborted) setRows(data);
      })
      .catch((err) => {
        if (!ctrl.signal.aborted) setError(String(err));
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [open, showTechnical, rows.length]);

  if (!open) return null;

  const categoryList: CategoryType[] =
    categories.length > 0
      ? categories.map((c) => c.category)
      : ENABLED_CATEGORIES;
  const singleCategoryMode = isSingleCategoryMode(categoryList);
  const activeMetric = categories.find((c) => c.category === selectedCategory);
  const filteredRows = rows.filter((r) => r.category === selectedCategory);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm dark:bg-slate-950/80"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden dark:border-slate-800 dark:bg-slate-950"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-50 text-teal-600 ring-1 ring-teal-200 dark:bg-teal-500/15 dark:text-teal-400 dark:ring-teal-500/30">
              <Info className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Tentang Data &amp; Cara Kerja {BRAND.name}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Peta wilayah {BRAND.cityFormal} (46,5 km²) · Pembaruan data Overture Maps
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-900 dark:hover:text-white cursor-pointer"
            aria-label="Tutup jendela informasi"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          {/* End-User Friendly Trust Cards */}
          <div className="grid gap-3 md:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-stone-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-900/60">
              <div className="mb-2 inline-flex h-7 w-7 items-center justify-center rounded-lg bg-teal-100 text-teal-700 dark:bg-teal-500/20 dark:text-teal-300">
                <Building2 className="h-4 w-4" />
              </div>
              <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                Data Nyata {BRAND.city}
              </h3>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                Menggabungkan 349.006 tapak bangunan, data penduduk Kontur H3, 15.875 tempat
                usaha &amp; fasilitas (Overture, Foursquare OS, OSM &amp; WFS Pemkot), serta pola ruang RDTR, 675 halte BST, dan klasifikasi
                zona jalan Perwali Surakarta No. 24/2024.
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-stone-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-900/60">
              <div className="mb-2 inline-flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                <PieChart className="h-4 w-4" />
              </div>
              <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                Simulasi Porsi Pasar (+1 Gerai)
              </h3>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                Menghitung perkiraan porsi pembeli jika kamu membuka 1 gerai baru di titik
                tersebut, dengan memperhitungkan seluruh saingan dalam radius 1 km.
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-stone-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-900/60">
              <div className="mb-2 inline-flex h-7 w-7 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              </div>
              <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                Alasan yang Transparan
              </h3>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                Setiap skor disertai rincian faktor pendukung dan penahannya, lengkap dengan saran
                titik geser di bawah 1 km saat area incaran terlalu padat.
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-amber-200/80 bg-amber-50/60 px-3.5 py-2.5 text-[11px] text-amber-900 dark:border-amber-500/20 dark:bg-amber-950/20 dark:text-amber-200">
            <strong>Catatan survei lapangan:</strong> skor ini membantu menyaring kandidat lokasi
            dengan cepat. Sebelum sepakat menyewa, tetap periksa kondisi fisik ruko, harga sewa,
            dan area parkirnya secara langsung.
          </div>

          {/* Collapsible Technical Validation Drawer (for Analysts / Thesis Defense) */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800">
            <button
              onClick={() => setShowTechnical((v) => !v)}
              className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-900/60 transition cursor-pointer"
            >
              <span>Lihat Detail Validasi Model (Untuk Analis &amp; Akademik)</span>
              {showTechnical ? (
                <ChevronUp className="h-4 w-4 text-slate-400" />
              ) : (
                <ChevronDown className="h-4 w-4 text-slate-400" />
              )}
            </button>

            {showTechnical && (
              <div className="border-t border-slate-200 p-4 space-y-3 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {singleCategoryMode ? (
                    <span className="inline-flex items-center rounded-lg bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-800 ring-1 ring-teal-200 dark:bg-teal-500/15 dark:text-teal-200 dark:ring-teal-500/30">
                      {CATEGORY_UI[categoryList[0] ?? "coffee_shop"].label}
                    </span>
                  ) : (
                    <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-900">
                      {categories.map((cat) => {
                        const active = cat.category === selectedCategory;
                        return (
                          <button
                            key={cat.category}
                            onClick={() => onSelectCategory(cat.category)}
                            className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                              active
                                ? "bg-white text-slate-900 shadow-xs dark:bg-teal-500/20 dark:text-teal-200"
                                : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                            }`}
                          >
                            {CATEGORY_UI[cat.category].label}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {activeMetric && (
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {activeMetric.n_positive}/{activeMetric.n_cells} sel positif · Moran&apos;s I ={" "}
                      <span className="font-semibold text-slate-800 dark:text-indigo-300">
                        {activeMetric.morans_i.toFixed(4)}
                      </span>{" "}
                      (p={activeMetric.morans_p_value.toFixed(3)})
                    </div>
                  )}
                </div>

                {error && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
                    {error}
                  </div>
                )}

                {loading ? (
                  <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500 dark:text-slate-400">
                    <Loader2 className="h-4 w-4 animate-spin text-teal-600 dark:text-teal-400" />
                    Memuat tabel evaluasi Spatial Block CV...
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 dark:bg-slate-900/90 dark:text-slate-400">
                        <tr>
                          <th className="px-3 py-2">Model</th>
                          <th className="px-3 py-2">Feature Set</th>
                          <th className="px-3 py-2 text-right">ROC-AUC</th>
                          <th className="px-3 py-2 text-right">PR-AUC</th>
                          <th className="px-3 py-2 text-right">NDCG@10</th>
                          <th className="px-3 py-2 text-right">Brier</th>
                          <th className="px-3 py-2 text-right">Moran&apos;s I</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                        {filteredRows.map((row) => {
                          const isProd = row.model_name === activeMetric?.champion_model;
                          return (
                            <tr
                              key={`${row.model_name}-${row.feature_set}`}
                              className={
                                isProd
                                  ? "bg-teal-50/70 dark:bg-teal-950/30"
                                  : "bg-white hover:bg-slate-50 dark:bg-slate-950/40 dark:hover:bg-slate-900/40"
                              }
                            >
                              <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100">
                                <div className="flex items-center gap-1.5">
                                  {isProd && (
                                    <CheckCircle2 className="h-3.5 w-3.5 text-teal-600 dark:text-emerald-400 shrink-0" />
                                  )}
                                  <span>{row.model_name}</span>
                                </div>
                              </td>
                              <td className="px-3 py-2">
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                  {FEATURE_SET_BADGE[row.feature_set] ?? row.feature_set}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-teal-700 dark:text-emerald-300">
                                {row.roc_auc.toFixed(4)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700 dark:text-cyan-300">
                                {row.pr_auc.toFixed(4)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                                {row.ndcg_at_10.toFixed(4)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                                {row.brier_score.toFixed(4)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-indigo-300">
                                {row.morans_i.toFixed(4)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  Evaluasi menggunakan <strong>5-Fold Spatial K-Means Block CV</strong> dengan 21
                  fitur eksogen bebas target leakage (termasuk RDTR Geoportal Surakarta, Halte BST,
                  dan kelas zona jalan Perwali No. 24/2024), Out-of-Fold SHAP, dan simulasi
                  probabilitas Huff post-entry (+1 gerai) pada 469 sel H3 Res-9 resmi Kota
                  Surakarta.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
