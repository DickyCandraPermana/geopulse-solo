import { useEffect, useState } from "react";
import { Check, Copy, MapPin, Scale, Trash2, X } from "lucide-react";
import { buildCompareWhatsappSummary, CATEGORY_UI } from "../config/brand";
import type { CategoryType, InspectResponse } from "../types/geopulse";

interface Props {
  open: boolean;
  onClose: () => void;
  items: InspectResponse[];
  onRemove: (h3Id: string, category: CategoryType) => void;
  onClear: () => void;
  onJumpTo: (h3Id: string, category: CategoryType) => void;
}

export function CompareModal({
  open,
  onClose,
  items,
  onRemove,
  onClear,
  onJumpTo,
}: Props) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const maxNet = Math.max(...items.map((i) => i.net_feasibility), 0);
  const maxSuit = Math.max(...items.map((i) => i.suitability_score), 0);
  const minRisk = Math.min(...items.map((i) => i.cannibalization_risk), 100);
  const maxShare = Math.max(...items.map((i) => i.post_entry_market_share), 0);
  const minComp = Math.min(...items.map((i) => i.comp_count_1km_lto), 9999);

  const handleCopyWa = async () => {
    try {
      await navigator.clipboard.writeText(buildCompareWhatsappSummary(items));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* ignore clipboard denial */
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-xs dark:bg-slate-950/80"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Perbandingan Kandidat Lokasi"
    >
      <div
        className="w-full max-w-4xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden dark:border-slate-800 dark:bg-slate-950"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-50 text-teal-700 ring-1 ring-teal-200 dark:bg-teal-500/15 dark:text-teal-300 dark:ring-teal-500/30">
              <Scale className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Bandingkan Kandidat Lokasi ({items.length}/3)
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Nilai terbaik di setiap baris ditandai warna hijau.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-900 dark:hover:text-white"
            aria-label="Tutup perbandingan"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          {items.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-stone-50 p-6 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
              Belum ada lokasi yang disimpan. Klik titik di peta lalu pilih Simpan Bandingkan.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-stone-50 dark:bg-slate-900">
                  <tr>
                    <th className="px-4 py-3 font-bold text-slate-600 dark:text-slate-300">
                      Kriteria
                    </th>
                    {items.map((item) => (
                      <th
                        key={`${item.h3_id}-${item.category}`}
                        className="min-w-[170px] px-4 py-3 align-top"
                      >
                        <div className="font-extrabold text-slate-900 dark:text-white">
                          {item.zone_name}
                        </div>
                        <div className="mt-0.5 text-[11px] font-medium text-teal-700 dark:text-teal-300">
                          {CATEGORY_UI[item.category].label} · #{item.h3_id.slice(-6)}
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80 tabular-nums">
                  <tr>
                    <td className="px-4 py-2.5 font-semibold text-slate-600 dark:text-slate-300">
                      Skor Lokasi
                    </td>
                    {items.map((item) => (
                      <td
                        key={item.h3_id + item.category}
                        className={`px-4 py-2.5 font-bold ${
                          item.net_feasibility === maxNet
                            ? "text-emerald-700 dark:text-emerald-300"
                            : "text-slate-800 dark:text-slate-200"
                        }`}
                      >
                        {item.net_feasibility.toFixed(0)}/100
                        {item.net_feasibility === maxNet && " ✓"}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-semibold text-slate-600 dark:text-slate-300">
                      Potensi Ramai
                    </td>
                    {items.map((item) => (
                      <td
                        key={item.h3_id + item.category}
                        className={`px-4 py-2.5 font-bold ${
                          item.suitability_score === maxSuit
                            ? "text-emerald-700 dark:text-emerald-300"
                            : "text-slate-800 dark:text-slate-200"
                        }`}
                      >
                        {item.suitability_score.toFixed(0)}%
                        {item.suitability_score === maxSuit && " ✓"}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-semibold text-slate-600 dark:text-slate-300">
                      Tingkat Saingan
                    </td>
                    {items.map((item) => (
                      <td
                        key={item.h3_id + item.category}
                        className={`px-4 py-2.5 font-bold ${
                          item.cannibalization_risk === minRisk
                            ? "text-emerald-700 dark:text-emerald-300"
                            : "text-rose-600 dark:text-rose-400"
                        }`}
                      >
                        {item.cannibalization_risk.toFixed(0)}%
                        {item.cannibalization_risk === minRisk && " ✓"}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-semibold text-slate-600 dark:text-slate-300">
                      Estimasi Porsi Pasar (+1)
                    </td>
                    {items.map((item) => (
                      <td
                        key={item.h3_id + item.category}
                        className={`px-4 py-2.5 font-bold ${
                          item.post_entry_market_share === maxShare
                            ? "text-emerald-700 dark:text-emerald-300"
                            : "text-slate-800 dark:text-slate-200"
                        }`}
                      >
                        {item.post_entry_market_share.toFixed(0)}%
                        {item.post_entry_market_share === maxShare && " ✓"}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-semibold text-slate-600 dark:text-slate-300">
                      Saingan Radius 1 km
                    </td>
                    {items.map((item) => (
                      <td
                        key={item.h3_id + item.category}
                        className={`px-4 py-2.5 font-semibold ${
                          item.comp_count_1km_lto === minComp
                            ? "text-emerald-700 dark:text-emerald-300"
                            : "text-slate-700 dark:text-slate-300"
                        }`}
                      >
                        {item.comp_count_1km_lto} gerai
                        {item.comp_count_1km_lto === minComp && " ✓"}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-semibold text-slate-600 dark:text-slate-300">
                      Kelas Kawasan (Perwali 24/2024)
                    </td>
                    {items.map((item) => (
                      <td
                        key={item.h3_id + item.category}
                        className="px-4 py-2.5 text-slate-700 dark:text-slate-300"
                      >
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {item.commercial_zone_tier}
                        </span>{" "}
                        · RDTR Komersial {Math.round(item.rdtr_comm_share * 100)}%
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-semibold text-slate-600 dark:text-slate-300">
                      Rumah &amp; Kos Sekitar
                    </td>
                    {items.map((item) => (
                      <td
                        key={item.h3_id + item.category}
                        className="px-4 py-2.5 text-slate-700 dark:text-slate-300"
                      >
                        {item.res_buildings} unit ({item.edu_count} sekolah)
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-semibold text-slate-600 dark:text-slate-300">
                      Aksi Cepat
                    </td>
                    {items.map((item) => (
                      <td key={item.h3_id + item.category} className="px-4 py-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              onJumpTo(item.h3_id, item.category);
                              onClose();
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-500"
                          >
                            <MapPin className="h-3 w-3" />
                            Peta
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemove(item.h3_id, item.category)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-rose-50 hover:text-rose-700 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-rose-950/40"
                          >
                            <Trash2 className="h-3 w-3" />
                            Hapus
                          </button>
                        </div>
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          )}

          {items.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={onClear}
                className="text-xs font-semibold text-slate-500 hover:text-rose-600 dark:text-slate-400"
              >
                Kosongkan Semua
              </button>

              <button
                type="button"
                onClick={handleCopyWa}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-teal-600 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-teal-500 transition"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? "Ringkasan Perbandingan Tersalin!" : "Salin Perbandingan untuk WA"}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
