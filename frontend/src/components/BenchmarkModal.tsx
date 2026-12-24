import { useEffect, useState } from "react";
import {
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Info,
  Loader2,
  PieChart,
} from "lucide-react";
import { BRAND, CATEGORY_UI } from "../config/brand";
import {
  ENABLED_CATEGORIES,
  isSingleCategoryMode,
} from "../config/categories";
import { fetchBenchmarks } from "../lib/api";
import type { CategoryMetrics, CategoryType, ModelBenchmark } from "../types/geopulse";
import { AccessibleDialog } from "./ui/AccessibleDialog";

interface Props {
  open: boolean;
  onClose: () => void;
  categories: CategoryMetrics[];
  selectedCategory: CategoryType;
  onSelectCategory: (cat: CategoryType) => void;
}

const FEATURE_SET_BADGE: Record<string, string> = {
  poi_roads: "POI + Jalan",
  poi_roads_buildings: "+ Tapak Bangunan",
  poi_roads_buildings_pop: "+ Populasi & OSM",
  full: "Lengkap + Konteks Tetangga",
  full_wp_viirs: "Lengkap + Kepadatan Penduduk & Aktivitas Malam",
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

  const categoryList: CategoryType[] =
    categories.length > 0
      ? categories.map((c) => c.category)
      : ENABLED_CATEGORIES;
  const singleCategoryMode = isSingleCategoryMode(categoryList);
  const activeMetric = categories.find((c) => c.category === selectedCategory);
  const filteredRows = rows.filter((r) => r.category === selectedCategory);

  return (
    <AccessibleDialog
      open={open}
      onClose={onClose}
      titleId="benchmark-dialog-title"
      title={`Tentang Data & Cara Kerja ${BRAND.name}`}
      subtitle={`Peta wilayah ${BRAND.cityFormal} (46,5 km²) · Pembaruan data terbuka Overture Maps`}
      icon={<Info className="h-4 w-4" aria-hidden="true" />}
      maxWidthClass="max-w-3xl"
      closeLabel="Tutup jendela informasi"
    >
      <div className="space-y-5">
        {/* Flat hairline 3-column summary (no nested boxed card soup) */}
        <div className="grid divide-y divide-line border-y border-line md:grid-cols-3 md:divide-x md:divide-y-0">
          <div className="py-4 md:pr-5">
            <div className="mb-2 inline-flex h-8 w-8 items-center justify-center rounded-[10px] bg-brand-soft text-brand">
              <Building2 className="h-4 w-4" aria-hidden="true" />
            </div>
            <h3 className="text-[13px] font-bold text-fg">Data Nyata {BRAND.city}</h3>
            <p className="mt-1 text-[13px] leading-relaxed text-fg-secondary">
              Menggabungkan 349.006 tapak bangunan, data penduduk Kontur H3, 15.875 tempat usaha
              &amp; fasilitas (Overture, Foursquare OS, OSM &amp; WFS Pemkot), pola ruang RDTR, 675
              halte BST, serta klasifikasi zona jalan Perwali Surakarta No. 24/2024.
            </p>
          </div>

          <div className="py-4 md:px-5">
            <div className="mb-2 inline-flex h-8 w-8 items-center justify-center rounded-[10px] bg-status-safe-soft text-status-safe">
              <PieChart className="h-4 w-4" aria-hidden="true" />
            </div>
            <h3 className="text-[13px] font-bold text-fg">
              Simulasi Porsi Pasar (+1 Gerai)
            </h3>
            <p className="mt-1 text-[13px] leading-relaxed text-fg-secondary">
              Menghitung perkiraan porsi pembeli jika kamu membuka 1 gerai baru di titik tersebut,
              dengan memperhitungkan seluruh saingan dalam radius 1 km.
            </p>
          </div>

          <div className="py-4 md:pl-5">
            <div className="mb-2 inline-flex h-8 w-8 items-center justify-center rounded-[10px] bg-status-warn-soft text-status-warn">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            </div>
            <h3 className="text-[13px] font-bold text-fg">Alasan yang Transparan</h3>
            <p className="mt-1 text-[13px] leading-relaxed text-fg-secondary">
              Setiap skor disertai rincian faktor pendukung dan penahannya, lengkap dengan saran
              titik geser di bawah 1 km saat area incaran terlalu padat.
            </p>
          </div>
        </div>

        <div className="rounded-[10px] border border-status-warn/30 bg-status-warn-soft px-4 py-3 text-[13px] leading-relaxed text-status-warn">
          <strong>Catatan survei lapangan:</strong> skor ini membantu menyaring kandidat lokasi
          dengan cepat. Sebelum sepakat menyewa, tetap periksa kondisi fisik ruko, harga sewa, dan
          area parkirnya secara langsung.
        </div>

        {/* Collapsible Technical Validation Accordion (for Analysts / Thesis Defense) */}
        <div className="border-t border-line pt-2">
          <button
            type="button"
            aria-expanded={showTechnical}
            onClick={() => setShowTechnical((v) => !v)}
            className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[10px] px-2 py-2.5 text-left text-[13px] font-semibold text-fg transition hover:bg-elevated"
          >
            <span>Lihat Detail Validasi Model (Untuk Analis &amp; Akademik)</span>
            {showTechnical ? (
              <ChevronUp className="h-4 w-4 shrink-0 text-fg-muted" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4 shrink-0 text-fg-muted" aria-hidden="true" />
            )}
          </button>

          {showTechnical && (
            <div className="mt-2 space-y-3 border-t border-line pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {singleCategoryMode ? (
                  <span className="inline-flex items-center rounded-full bg-brand-soft px-3 py-1 text-xs font-semibold text-brand">
                    {CATEGORY_UI[categoryList[0] ?? "coffee_shop"].label}
                  </span>
                ) : (
                  <div className="flex items-center gap-1 rounded-[10px] bg-elevated p-1">
                    {categories.map((cat) => {
                      const active = cat.category === selectedCategory;
                      return (
                        <button
                          key={cat.category}
                          type="button"
                          onClick={() => onSelectCategory(cat.category)}
                          className={`min-h-[34px] rounded-[8px] px-2.5 py-1 text-xs font-semibold transition ${
                            active
                              ? "bg-surface text-fg shadow-xs"
                              : "text-fg-secondary hover:text-fg"
                          }`}
                        >
                          {CATEGORY_UI[cat.category].label}
                        </button>
                      );
                    })}
                  </div>
                )}

                {activeMetric && (
                  <div className="font-mono text-xs text-fg-muted tabular-nums">
                    {activeMetric.n_positive}/{activeMetric.n_cells} sel positif · Moran&apos;s I ={" "}
                    <span className="font-semibold text-fg">
                      {activeMetric.morans_i.toFixed(4)}
                    </span>{" "}
                    (p={activeMetric.morans_p_value.toFixed(3)})
                  </div>
                )}
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-[10px] border border-status-danger/30 bg-status-danger-soft px-3 py-2 text-[13px] text-status-danger"
                >
                  {error}
                </div>
              )}

              {loading ? (
                <div className="flex items-center justify-center gap-2 py-8 text-[13px] text-fg-muted">
                  <Loader2 className="h-4 w-4 animate-spin text-brand" aria-hidden="true" />
                  Memuat tabel evaluasi Spatial Block CV...
                </div>
              ) : (
                <div className="overflow-x-auto rounded-[10px] border border-line">
                  <table className="w-full text-left text-[13px]">
                    <thead className="bg-elevated text-xs font-semibold text-fg-secondary">
                      <tr>
                        <th className="px-3 py-2.5">Model</th>
                        <th className="px-3 py-2.5">Feature Set</th>
                        <th className="px-3 py-2.5 text-right">ROC-AUC</th>
                        <th className="px-3 py-2.5 text-right">PR-AUC</th>
                        <th className="px-3 py-2.5 text-right">NDCG@10</th>
                        <th className="px-3 py-2.5 text-right">Brier</th>
                        <th className="px-3 py-2.5 text-right">Moran&apos;s I</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line tabular-nums">
                      {filteredRows.map((row) => {
                        const isProd = row.model_name === activeMetric?.champion_model;
                        return (
                          <tr
                            key={`${row.model_name}-${row.feature_set}`}
                            className={
                              isProd
                                ? "bg-brand-soft/60"
                                : "bg-surface hover:bg-elevated/60"
                            }
                          >
                            <td className="px-3 py-2.5 font-semibold text-fg">
                              <div className="flex items-center gap-1.5">
                                {isProd && (
                                  <CheckCircle2
                                    className="h-3.5 w-3.5 shrink-0 text-status-safe"
                                    aria-hidden="true"
                                  />
                                )}
                                <span>{row.model_name}</span>
                              </div>
                            </td>
                            <td className="px-3 py-2.5">
                              <span className="inline-block rounded bg-elevated px-2 py-0.5 font-mono text-xs text-fg-secondary">
                                {FEATURE_SET_BADGE[row.feature_set] ?? row.feature_set}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono font-semibold text-brand">
                              {row.roc_auc.toFixed(4)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono text-fg-secondary">
                              {row.pr_auc.toFixed(4)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono text-fg-secondary">
                              {row.ndcg_at_10.toFixed(4)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono text-fg-secondary">
                              {row.brier_score.toFixed(4)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono text-fg-secondary">
                              {row.morans_i.toFixed(4)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <p className="text-xs leading-relaxed text-fg-muted">
                Evaluasi menggunakan <strong>5-Fold Spatial K-Means Block CV</strong> dengan fitur
                eksogen bebas target leakage (termasuk RDTR Geoportal Surakarta, Halte BST, kelas
                zona jalan Perwali No. 24/2024, kepadatan penduduk WorldPop, dan aktivitas malam
                VIIRS), Out-of-Fold SHAP, serta simulasi probabilitas Huff post-entry (+1 gerai)
                pada 469 sel H3 Res-9 resmi Kota Surakarta.
              </p>
            </div>
          )}
        </div>
      </div>
    </AccessibleDialog>
  );
}
