import { useState } from "react";
import { ArrowRight, Check, Copy, MapPin, Scale, Trash2 } from "lucide-react";
import { buildCompareWhatsappSummary, CATEGORY_UI } from "../config/brand";
import type { CategoryType, InspectResponse } from "../types/geopulse";
import { AccessibleDialog } from "./ui/AccessibleDialog";

interface Props {
  open: boolean;
  onClose: () => void;
  items: InspectResponse[];
  onRemove: (h3Id: string, category: CategoryType) => void;
  onClear: () => void;
  onJumpTo: (h3Id: string, category: CategoryType) => void;
  onOpenProjects?: () => void;
}

export function CompareModal({
  open,
  onClose,
  items,
  onRemove,
  onClear,
  onJumpTo,
  onOpenProjects,
}: Props) {
  const [copied, setCopied] = useState(false);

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
    <AccessibleDialog
      open={open}
      onClose={onClose}
      titleId="compare-dialog-title"
      title={`Bandingkan Kandidat Lokasi (${items.length}/3)`}
      subtitle="Nilai terbaik di setiap baris ditandai warna hijau."
      icon={<Scale className="h-4 w-4" aria-hidden="true" />}
      maxWidthClass="max-w-4xl"
      closeLabel="Tutup perbandingan"
      footer={
        items.length > 0 ? (
          <>
            <button
              type="button"
              onClick={onClear}
              className="min-h-[40px] rounded-[10px] px-2 text-[13px] font-semibold text-fg-secondary transition hover:bg-status-danger-soft hover:text-status-danger"
            >
              Kosongkan Semua
            </button>

            <button
              type="button"
              onClick={handleCopyWa}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] bg-brand px-4 py-2 text-[13px] font-semibold text-brand-fg transition hover:bg-brand-hover"
            >
              {copied ? (
                <Check className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Copy className="h-4 w-4" aria-hidden="true" />
              )}
              {copied ? "Ringkasan Perbandingan Tersalin!" : "Salin Perbandingan untuk WA"}
            </button>
          </>
        ) : undefined
      }
    >
      <div className="space-y-4">
        {items.length === 0 ? (
          <div className="rounded-[12px] border border-line bg-canvas p-6 text-center text-[13px] text-fg-secondary">
            Belum ada lokasi yang disimpan. Klik titik di peta lalu pilih Bandingkan Cepat.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto rounded-[12px] border border-line">
              <table className="w-full text-left text-[13px]">
                <thead className="bg-elevated">
                  <tr>
                    <th className="px-4 py-3 text-xs font-semibold text-fg-secondary">
                      Kriteria
                    </th>
                    {items.map((item) => (
                      <th
                        key={`${item.h3_id}-${item.category}`}
                        className="min-w-[175px] px-4 py-3 align-top"
                      >
                        <div className="font-bold text-fg">{item.zone_name}</div>
                        <div className="mt-0.5 text-xs font-medium text-brand">
                          {CATEGORY_UI[item.category].label} ·{" "}
                          <span className="font-mono">#{item.h3_id.slice(-6)}</span>
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line tabular-nums">
                  <tr>
                    <td className="px-4 py-2.5 font-semibold text-fg-secondary">
                      Skor Lokasi
                    </td>
                    {items.map((item) => (
                      <td
                        key={`${item.h3_id}-${item.category}-net`}
                        className={`px-4 py-2.5 font-bold ${
                          item.net_feasibility === maxNet
                            ? "text-status-safe"
                            : "text-fg"
                        }`}
                      >
                        {item.net_feasibility.toFixed(0)}/100
                        {item.net_feasibility === maxNet && " (Terbaik)"}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-semibold text-fg-secondary">
                      Potensi Ramai
                    </td>
                    {items.map((item) => (
                      <td
                        key={`${item.h3_id}-${item.category}-suit`}
                        className={`px-4 py-2.5 font-bold ${
                          item.suitability_score === maxSuit
                            ? "text-status-safe"
                            : "text-fg"
                        }`}
                      >
                        {item.suitability_score.toFixed(0)}%
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-semibold text-fg-secondary">
                      Tingkat Saingan
                    </td>
                    {items.map((item) => (
                      <td
                        key={`${item.h3_id}-${item.category}-risk`}
                        className={`px-4 py-2.5 font-bold ${
                          item.cannibalization_risk === minRisk
                            ? "text-status-safe"
                            : "text-status-danger"
                        }`}
                      >
                        {item.cannibalization_risk.toFixed(0)}%
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-semibold text-fg-secondary">
                      Estimasi Porsi Pasar (+1)
                    </td>
                    {items.map((item) => (
                      <td
                        key={`${item.h3_id}-${item.category}-share`}
                        className={`px-4 py-2.5 font-bold ${
                          item.post_entry_market_share === maxShare
                            ? "text-status-safe"
                            : "text-fg"
                        }`}
                      >
                        {item.post_entry_market_share.toFixed(0)}%
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-semibold text-fg-secondary">
                      Saingan Radius 1 km
                    </td>
                    {items.map((item) => (
                      <td
                        key={`${item.h3_id}-${item.category}-comp`}
                        className={`px-4 py-2.5 font-semibold ${
                          item.comp_count_1km_lto === minComp
                            ? "text-status-safe"
                            : "text-fg-secondary"
                        }`}
                      >
                        {item.comp_count_1km_lto} gerai
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-semibold text-fg-secondary">
                      Kelas Kawasan (Perwali 24/2024)
                    </td>
                    {items.map((item) => (
                      <td
                        key={`${item.h3_id}-${item.category}-tier`}
                        className="px-4 py-2.5 text-fg-secondary"
                      >
                        <span className="font-semibold text-fg">
                          {item.commercial_zone_tier}
                        </span>{" "}
                        · RDTR {Math.round(item.rdtr_comm_share * 100)}%
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-semibold text-fg-secondary">
                      Rumah &amp; Kos Sekitar
                    </td>
                    {items.map((item) => (
                      <td
                        key={`${item.h3_id}-${item.category}-res`}
                        className="px-4 py-2.5 text-fg-secondary"
                      >
                        {item.res_buildings} unit ({item.edu_count} sekolah)
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-semibold text-fg-secondary">
                      Aksi Cepat
                    </td>
                    {items.map((item) => (
                      <td key={`${item.h3_id}-${item.category}-act`} className="px-4 py-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              onJumpTo(item.h3_id, item.category);
                              onClose();
                            }}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-[8px] bg-brand px-2.5 py-1 text-xs font-semibold text-brand-fg transition hover:bg-brand-hover"
                          >
                            <MapPin className="h-3 w-3" aria-hidden="true" />
                            Peta
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemove(item.h3_id, item.category)}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-[8px] border border-line px-2.5 py-1 text-xs font-semibold text-fg-secondary transition hover:bg-status-danger-soft hover:text-status-danger"
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                            Hapus
                          </button>
                        </div>
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Honest invite banner to Proyek Survei */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-line bg-brand-soft/60 px-4 py-3">
              <p className="min-w-0 flex-1 text-[13px] leading-snug text-fg">
                Ingin simpan lebih dari 3 titik, catat harga sewa ruko, dan pantau kompetitor baru?
                Lanjutkan ke <strong>Proyek Survei &amp; Radar</strong>.
              </p>
              {onOpenProjects && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenProjects();
                  }}
                  className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-[10px] border border-brand/30 bg-surface px-3 py-1.5 text-xs font-semibold text-brand transition hover:bg-elevated"
                >
                  Buka Proyek Survei
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </AccessibleDialog>
  );
}
