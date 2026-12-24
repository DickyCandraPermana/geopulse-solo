import { useMemo } from "react";
import { MapPin, Pencil, ShieldCheck } from "lucide-react";
import { formatIdr, LOCATION_STATUS_META } from "../../lib/projects";
import { formatPaybackMonths } from "../../lib/unitEconomics";
import type {
  LocationStatus,
  ProjectLocationResponse,
} from "../../types/geopulse";

const ALL_STATUSES: LocationStatus[] = [
  "incaran",
  "survei",
  "negosiasi",
  "ditolak",
  "sudah_buka",
];

const STATUS_CHIP_CLASS: Record<
  "slate" | "teal" | "amber" | "rose" | "emerald",
  string
> = {
  slate: "bg-elevated text-fg-secondary",
  teal: "bg-brand-soft text-brand",
  amber: "bg-status-warn-soft text-status-warn",
  rose: "bg-status-danger-soft text-status-danger",
  emerald: "bg-status-safe-soft text-status-safe",
};

interface CandidateTableProps {
  locations: ProjectLocationResponse[];
  statusFilter: LocationStatus | "all";
  onStatusFilterChange: (next: LocationStatus | "all") => void;
  onSelectLocation: (loc: ProjectLocationResponse) => void;
  onAddFromMap: () => void;
}

function formatRentShort(loc: ProjectLocationResponse): string {
  if (loc.asking_rent_idr_year == null || loc.asking_rent_idr_year <= 0) {
    return "Belum diisi";
  }
  const millions = loc.asking_rent_idr_year / 1_000_000;
  if (millions >= 1) {
    const formatted = millions
      .toFixed(millions % 1 === 0 ? 0 : 1)
      .replace(".", ",");
    return `Rp ${formatted} jt`;
  }
  return formatIdr(loc.asking_rent_idr_year);
}

export function CandidateTable({
  locations,
  statusFilter,
  onStatusFilterChange,
  onSelectLocation,
  onAddFromMap,
}: CandidateTableProps) {
  const statusCounts = useMemo(() => {
    const counts: Record<LocationStatus, number> = {
      incaran: 0,
      survei: 0,
      negosiasi: 0,
      ditolak: 0,
      sudah_buka: 0,
    };
    for (const loc of locations) {
      counts[loc.status] += 1;
    }
    return counts;
  }, [locations]);

  const filteredLocations = useMemo(() => {
    if (statusFilter === "all") return locations;
    return locations.filter((loc) => loc.status === statusFilter);
  }, [locations, statusFilter]);

  if (locations.length === 0) {
    return (
      <div className="rounded-[14px] border border-dashed border-line bg-surface px-6 py-10 text-center">
        <p className="text-[13px] text-fg-secondary">
          Belum ada lokasi kandidat di proyek ini. Pilih titik area di peta Solo
          lalu klik Simpan ke Proyek.
        </p>
        <button
          type="button"
          onClick={onAddFromMap}
          className="mt-4 inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] bg-brand px-4 py-2 text-[13px] font-semibold text-brand-fg transition hover:bg-brand-hover"
        >
          <MapPin className="h-4 w-4" aria-hidden="true" />
          <span>Pilih Area di Peta Solo</span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3.5">
      {/* Status filter pills */}
      <div
        className="flex flex-wrap gap-1.5"
        role="group"
        aria-label="Filter status kandidat"
      >
        <button
          type="button"
          aria-pressed={statusFilter === "all"}
          onClick={() => onStatusFilterChange("all")}
          className={`inline-flex min-h-[44px] items-center rounded-full px-3.5 text-xs font-semibold tabular-nums transition ${
            statusFilter === "all"
              ? "bg-brand text-brand-fg"
              : "border border-line bg-surface text-fg-secondary hover:bg-elevated hover:text-fg"
          }`}
        >
          Semua ({locations.length})
        </button>
        {ALL_STATUSES.map((st) => {
          const count = statusCounts[st];
          const active = statusFilter === st;
          return (
            <button
              key={st}
              type="button"
              aria-pressed={active}
              onClick={() => onStatusFilterChange(st)}
              className={`inline-flex min-h-[44px] items-center rounded-full px-3.5 text-xs font-semibold tabular-nums transition ${
                active
                  ? "bg-brand text-brand-fg"
                  : "border border-line bg-surface text-fg-secondary hover:bg-elevated hover:text-fg"
              }`}
            >
              {LOCATION_STATUS_META[st].label} ({count})
            </button>
          );
        })}
      </div>

      {/* Ledger table shell */}
      <div className="overflow-hidden rounded-[14px] border border-line bg-surface">
        {filteredLocations.length === 0 ? (
          <div className="px-5 py-8 text-center text-[13px] text-fg-secondary">
            Tidak ada kandidat dengan status{" "}
            {statusFilter === "all"
              ? "ini"
              : LOCATION_STATUS_META[statusFilter].label}
            .
          </div>
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full border-collapse text-left text-[13px] tabular-nums">
                <thead>
                  <tr className="border-b border-line text-xs font-semibold text-fg-muted">
                    <th className="px-4 py-3">Nama Titik</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Sewa / Thn</th>
                    <th className="px-4 py-3 text-right">Luas</th>
                    <th className="px-4 py-3 text-right">Rasio Perwali</th>
                    <th className="px-4 py-3 text-right">BEP &amp; Balik Modal</th>
                    <th className="px-4 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filteredLocations.map((loc) => {
                    const meta = LOCATION_STATUS_META[loc.status];
                    const ratioText =
                      loc.rent_vs_nsr_ratio != null
                        ? `${loc.rent_vs_nsr_ratio.toFixed(2).replace(".", ",")}x`
                        : "-";
                    const ratioTone =
                      loc.rent_vs_nsr_ratio == null
                        ? "text-fg-muted"
                        : loc.rent_vs_nsr_ratio >= 1.25
                        ? "text-status-danger font-semibold"
                        : loc.rent_vs_nsr_ratio >= 0.8
                        ? "text-status-warn font-semibold"
                        : "text-status-safe font-semibold";
                    const econ = loc.unit_economics;
                    const modScenario = econ?.scenarios.find(
                      (s) => s.scenario === "moderat"
                    );
                    const bepText =
                      econ && loc.asking_rent_idr_year && loc.asking_rent_idr_year > 0
                        ? `${Math.ceil(econ.bep_units_per_day)} ${econ.unit_label}/hr`
                        : "Isi sewa";
                    const paybackText =
                      econ && loc.asking_rent_idr_year && loc.asking_rent_idr_year > 0
                        ? econ.feasibility_status === "berat"
                          ? `${formatPaybackMonths(modScenario?.payback_months)} · Berat`
                          : formatPaybackMonths(modScenario?.payback_months)
                        : "-";
                    const paybackTone =
                      !econ || econ.feasibility_status === "perlu_input_sewa"
                        ? "text-fg-muted"
                        : econ.feasibility_status === "longgar"
                          ? "text-status-safe"
                          : econ.feasibility_status === "ketat"
                            ? "text-status-warn"
                            : "text-status-danger";
                    return (
                      <tr
                        key={loc.id}
                        onClick={() => onSelectLocation(loc)}
                        className="cursor-pointer transition hover:bg-elevated"
                      >
                        <td className="px-4 py-3.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-fg">
                              {loc.label}
                            </span>
                            {loc.is_monitored && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-status-safe-soft px-2 py-0.5 text-xs font-semibold text-status-safe">
                                <ShieldCheck
                                  className="h-3 w-3"
                                  aria-hidden="true"
                                />
                                Dipantau
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 font-mono text-xs text-fg-muted">
                            #{loc.h3_id.slice(-6)}
                          </div>
                        </td>
                        <td className="px-4 py-3.5">
                          <span
                            className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_CHIP_CLASS[meta.tone]}`}
                          >
                            {meta.label}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 text-right text-fg">
                          <div>{formatRentShort(loc)}</div>
                          {loc.monthly_rent_idr != null &&
                            loc.monthly_rent_idr > 0 && (
                              <div className="text-xs text-fg-muted">
                                {formatIdr(loc.monthly_rent_idr)}/bln
                              </div>
                            )}
                        </td>
                        <td className="px-4 py-3.5 text-right text-fg-secondary">
                          {loc.area_sqm != null ? `${loc.area_sqm} m2` : "-"}
                        </td>
                        <td className={`px-4 py-3.5 text-right ${ratioTone}`}>
                          {ratioText}
                        </td>
                        <td className="px-4 py-3.5 text-right">
                          <div className="font-semibold text-fg">{bepText}</div>
                          <div className={`text-xs font-medium ${paybackTone}`}>
                            {paybackText}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-right">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectLocation(loc);
                            }}
                            aria-label={`Edit ${loc.label}`}
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-line bg-surface px-3 text-xs font-semibold text-fg transition hover:bg-canvas"
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Edit</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile compact 2-line hairline rows */}
            <ul className="divide-y divide-line sm:hidden">
              {filteredLocations.map((loc) => {
                const meta = LOCATION_STATUS_META[loc.status];
                return (
                  <li key={loc.id}>
                    <button
                      type="button"
                      onClick={() => onSelectLocation(loc)}
                      className="flex min-h-[60px] w-full flex-col gap-1.5 px-4 py-3.5 text-left transition hover:bg-elevated"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-[13px] font-bold text-fg">
                          {loc.label}
                        </span>
                        <span
                          className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_CHIP_CLASS[meta.tone]}`}
                        >
                          {meta.label}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-secondary tabular-nums">
                        <span>
                          {formatRentShort(loc)}
                          {loc.area_sqm != null ? ` | ${loc.area_sqm} m2` : ""}
                          {loc.unit_economics &&
                          loc.asking_rent_idr_year &&
                          loc.asking_rent_idr_year > 0
                            ? ` | BEP ${Math.ceil(loc.unit_economics.bep_units_per_day)} ${loc.unit_economics.unit_label}/hr`
                            : ""}
                        </span>
                        {loc.is_monitored ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-status-safe">
                            <ShieldCheck
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            Dipantau
                          </span>
                        ) : (
                          <span className="font-semibold text-brand">
                            Edit detail
                          </span>
                        )}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
