import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Compass,
  Loader2,
  Radar,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import {
  deleteProjectLocation,
  formatRentComparisonHint,
  LOCATION_STATUS_META,
  parseAreaInput,
  parseRentInput,
  updateProjectLocation,
} from "../../lib/projects";
import {
  formatPaybackMonths,
  parseOptionalInt,
  parseOptionalPercent,
} from "../../lib/unitEconomics";
import { UnitEconomicsSimulator } from "./UnitEconomicsSimulator";
import type {
  CategoryType,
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

const HINT_TONE_CLASSES: Record<
  "slate" | "emerald" | "amber" | "rose",
  string
> = {
  slate: "border-line bg-elevated text-fg-secondary",
  emerald: "border-line bg-status-safe-soft text-status-safe",
  amber: "border-line bg-status-warn-soft text-status-warn",
  rose: "border-line bg-status-danger-soft text-status-danger",
};

interface CandidateEditorSheetProps {
  projectId: string;
  category: CategoryType;
  location: ProjectLocationResponse;
  onClose: () => void;
  onUpdated: (updated: ProjectLocationResponse) => void;
  onDeleted: (locId: string) => void;
  onJumpToMap: (h3Id: string, category: CategoryType) => void;
  onOpenRadar?: (monitorId: string) => void;
}

export function CandidateEditorSheet({
  projectId,
  category,
  location,
  onClose,
  onUpdated,
  onDeleted,
  onJumpToMap,
  onOpenRadar,
}: CandidateEditorSheetProps) {
  const [label, setLabel] = useState(location.label);
  const [status, setStatus] = useState<LocationStatus>(location.status);
  const [rentInput, setRentInput] = useState(
    location.asking_rent_idr_year != null
      ? String(location.asking_rent_idr_year)
      : ""
  );
  const [areaInput, setAreaInput] = useState(
    location.area_sqm != null ? String(location.area_sqm) : ""
  );
  const [capexInput, setCapexInput] = useState(
    location.initial_capex_idr != null ? String(location.initial_capex_idr) : ""
  );
  const [opexInput, setOpexInput] = useState(
    location.monthly_opex_idr != null ? String(location.monthly_opex_idr) : ""
  );
  const [ticketInput, setTicketInput] = useState(
    location.avg_ticket_idr != null ? String(location.avg_ticket_idr) : ""
  );
  const [cogsInput, setCogsInput] = useState(
    location.cogs_pct != null ? String(location.cogs_pct) : ""
  );
  const [fieldNotes, setFieldNotes] = useState(location.field_notes);

  const [saving, setSaving] = useState(false);
  const [savedFlag, setSavedFlag] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    setLabel(location.label);
    setStatus(location.status);
    setRentInput(
      location.asking_rent_idr_year != null
        ? String(location.asking_rent_idr_year)
        : ""
    );
    setAreaInput(location.area_sqm != null ? String(location.area_sqm) : "");
    setCapexInput(
      location.initial_capex_idr != null
        ? String(location.initial_capex_idr)
        : ""
    );
    setOpexInput(
      location.monthly_opex_idr != null ? String(location.monthly_opex_idr) : ""
    );
    setTicketInput(
      location.avg_ticket_idr != null ? String(location.avg_ticket_idr) : ""
    );
    setCogsInput(location.cogs_pct != null ? String(location.cogs_pct) : "");
    setFieldNotes(location.field_notes);
    setConfirmDelete(false);
    setFormError(null);
    setSavedFlag(false);
  }, [
    location.id,
    location.label,
    location.status,
    location.asking_rent_idr_year,
    location.area_sqm,
    location.initial_capex_idr,
    location.monthly_opex_idr,
    location.avg_ticket_idr,
    location.cogs_pct,
    location.field_notes,
  ]);

  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const prevFocused = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      prevFocused?.focus();
    };
  }, [onClose]);

  const rentParsed = parseRentInput(rentInput);
  const areaParsed = parseAreaInput(areaInput);
  const capexParsed = parseOptionalInt(capexInput, 0);
  const opexParsed = parseOptionalInt(opexInput, 0);
  const ticketParsed = parseOptionalInt(ticketInput, 1000);
  const cogsParsed = parseOptionalPercent(cogsInput, 5, 85);
  const parsedRent = rentParsed.value;
  const parsedArea = areaParsed.value;

  const isDirty =
    label.trim() !== location.label ||
    status !== location.status ||
    !rentParsed.valid ||
    parsedRent !== location.asking_rent_idr_year ||
    !areaParsed.valid ||
    parsedArea !== location.area_sqm ||
    !capexParsed.valid ||
    capexParsed.value !== (location.initial_capex_idr ?? null) ||
    !opexParsed.valid ||
    opexParsed.value !== (location.monthly_opex_idr ?? null) ||
    !ticketParsed.valid ||
    ticketParsed.value !== (location.avg_ticket_idr ?? null) ||
    !cogsParsed.valid ||
    cogsParsed.value !== (location.cogs_pct ?? null) ||
    fieldNotes.trim() !== location.field_notes;

  const rentHint = formatRentComparisonHint(
    parsedRent,
    parsedArea,
    location.perwali_nsr_jt
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim()) {
      setFormError("Nama titik lokasi wajib diisi.");
      return;
    }
    if (!rentParsed.valid) {
      setFormError(
        "Harga sewa tahunan harus berupa angka non-negatif yang valid."
      );
      return;
    }
    if (!areaParsed.valid) {
      setFormError("Luas bangunan harus lebih dari 0 m2.");
      return;
    }
    if (!capexParsed.valid) {
      setFormError("Modal awal (CAPEX) harus berupa angka bulat non-negatif.");
      return;
    }
    if (!opexParsed.valid) {
      setFormError("Opex bulanan harus berupa angka bulat non-negatif.");
      return;
    }
    if (!ticketParsed.valid) {
      setFormError("Rata-rata harga struk minimal Rp 1.000.");
      return;
    }
    if (!cogsParsed.valid) {
      setFormError("HPP bahan harus antara 5% sampai 85%.");
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const updated = await updateProjectLocation(projectId, location.id, {
        label: label.trim(),
        status,
        asking_rent_idr_year: parsedRent,
        area_sqm: parsedArea,
        initial_capex_idr: capexParsed.value,
        monthly_opex_idr: opexParsed.value,
        avg_ticket_idr: ticketParsed.value,
        cogs_pct: cogsParsed.value,
        field_notes: fieldNotes.trim(),
      });
      onUpdated(updated);
      setSavedFlag(true);
      window.setTimeout(() => setSavedFlag(false), 2000);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    setFormError(null);
    try {
      await deleteProjectLocation(projectId, location.id);
      onDeleted(location.id);
      onClose();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-fg/40"
        aria-hidden="true"
        onClick={onClose}
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="candidate-editor-title"
        className="relative z-10 flex h-full w-full max-w-xl flex-col border-l border-line bg-surface"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2
              id="candidate-editor-title"
              className="truncate font-display text-lg font-bold text-fg"
            >
              {location.label}
            </h2>
            <p className="mt-0.5 font-mono text-xs text-fg-muted tabular-nums">
              #{location.h3_id.slice(-6)} | {location.lat.toFixed(4)},{" "}
              {location.lon.toFixed(4)}
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Tutup panel edit"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] text-fg-secondary transition hover:bg-elevated hover:text-fg"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Form Body */}
        <form
          onSubmit={handleSave}
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
            {location.is_monitored && (
              <div className="flex items-center justify-between gap-2 rounded-[10px] bg-status-safe-soft px-3.5 py-2.5 text-xs font-semibold text-status-safe">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  Cabang aktif dipantau di Radar
                </span>
                {onOpenRadar && location.monitored_location_id && (
                  <button
                    type="button"
                    onClick={() => {
                      const monId = location.monitored_location_id;
                      if (monId) onOpenRadar(monId);
                    }}
                    className="inline-flex min-h-[36px] items-center gap-1 underline"
                  >
                    <Radar className="h-3.5 w-3.5" aria-hidden="true" />
                    Buka Radar
                  </button>
                )}
              </div>
            )}

            <div>
              <label
                htmlFor="edit-loc-label"
                className="mb-1.5 block text-xs font-semibold text-fg-secondary"
              >
                Nama Titik Ruko
              </label>
              <input
                id="edit-loc-label"
                type="text"
                maxLength={255}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                className="min-h-[44px] w-full rounded-[10px] border border-line bg-canvas px-3 text-[13px] text-fg focus:border-brand focus:bg-surface focus:outline-hidden"
              />
            </div>

            <div>
              <label
                htmlFor="edit-loc-status"
                className="mb-1.5 block text-xs font-semibold text-fg-secondary"
              >
                Status Survei
              </label>
              <select
                id="edit-loc-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as LocationStatus)}
                className="min-h-[44px] w-full rounded-[10px] border border-line bg-canvas px-3 text-[13px] font-medium text-fg focus:border-brand focus:bg-surface focus:outline-hidden"
              >
                {ALL_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {LOCATION_STATUS_META[st].label}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-fg-muted">
                {LOCATION_STATUS_META[status].description}
              </p>
            </div>

            {status === "sudah_buka" && !location.is_monitored && (
              <p className="rounded-[10px] bg-status-safe-soft px-3 py-2 text-xs text-status-safe">
                Klik Simpan Perubahan untuk menandai lokasi ini aktif beroperasi
                dan mulai dipantau di Radar Cabang.
              </p>
            )}

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="edit-loc-rent"
                  className="mb-1.5 block text-xs font-semibold text-fg-secondary"
                >
                  Sewa Diminta (Rp/tahun)
                </label>
                <input
                  id="edit-loc-rent"
                  type="number"
                  min={0}
                  step={500000}
                  value={rentInput}
                  onChange={(e) => setRentInput(e.target.value)}
                  placeholder="48000000"
                  className="min-h-[44px] w-full rounded-[10px] border border-line bg-canvas px-3 text-[13px] text-fg tabular-nums placeholder:text-fg-muted focus:border-brand focus:bg-surface focus:outline-hidden"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-loc-area"
                  className="mb-1.5 block text-xs font-semibold text-fg-secondary"
                >
                  Luas Tempat (m2)
                </label>
                <input
                  id="edit-loc-area"
                  type="number"
                  min={1}
                  step={0.5}
                  value={areaInput}
                  onChange={(e) => setAreaInput(e.target.value)}
                  placeholder="60"
                  className="min-h-[44px] w-full rounded-[10px] border border-line bg-canvas px-3 text-[13px] text-fg tabular-nums placeholder:text-fg-muted focus:border-brand focus:bg-surface focus:outline-hidden"
                />
              </div>
            </div>

            <div
              className={`rounded-[10px] border px-3.5 py-2.5 text-[13px] leading-relaxed tabular-nums ${HINT_TONE_CLASSES[rentHint.tone]}`}
            >
              <span className="font-semibold">Hitungan Sewa: </span>
              <span>{rentHint.label}</span>
            </div>

            <UnitEconomicsSimulator
              category={category}
              demographicProfile={location.demographic_profile}
              suitabilityScore={null}
              askingRentIdrYear={parsedRent}
              areaSqm={parsedArea}
              capexInput={capexInput}
              opexInput={opexInput}
              ticketInput={ticketInput}
              cogsInput={cogsInput}
              parsedCapex={capexParsed.value}
              parsedOpex={opexParsed.value}
              parsedTicket={ticketParsed.value}
              parsedCogs={cogsParsed.value}
              onCapexChange={setCapexInput}
              onOpexChange={setOpexInput}
              onTicketChange={setTicketInput}
              onCogsChange={setCogsInput}
              onResetDefaults={() => {
                setCapexInput("");
                setOpexInput("");
                setTicketInput("");
                setCogsInput("");
              }}
              serverSummary={location.unit_economics}
            />

            <div>
              <label
                htmlFor="edit-loc-notes"
                className="mb-1.5 block text-xs font-semibold text-fg-secondary"
              >
                Catatan Lapangan (parkir, lebar muka, pemilik)
              </label>
              <textarea
                id="edit-loc-notes"
                rows={3}
                value={fieldNotes}
                onChange={(e) => setFieldNotes(e.target.value)}
                placeholder="Misal: Parkir muat 4 mobil, hadap timur, kontrak minimal 2 tahun."
                className="w-full rounded-[10px] border border-line bg-canvas px-3 py-2.5 text-[13px] text-fg placeholder:text-fg-muted focus:border-brand focus:bg-surface focus:outline-hidden"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
              <button
                type="button"
                onClick={() => onJumpToMap(location.h3_id, category)}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-line bg-surface px-3.5 text-[13px] font-semibold text-fg transition hover:bg-elevated"
              >
                <Compass className="h-4 w-4 text-brand" aria-hidden="true" />
                <span>Lihat di Peta</span>
              </button>

              {confirmDelete ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={handleDelete}
                    className="inline-flex min-h-[44px] items-center rounded-[10px] bg-status-danger-soft px-3.5 text-[13px] font-semibold text-status-danger transition hover:opacity-90 disabled:opacity-50"
                  >
                    {deleting ? "Menghapus..." : "Konfirmasi Hapus"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="inline-flex min-h-[44px] items-center rounded-[10px] border border-line bg-surface px-3 text-[13px] font-semibold text-fg-secondary transition hover:bg-elevated"
                  >
                    Batal
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] px-3 text-[13px] font-semibold text-status-danger transition hover:bg-status-danger-soft"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  <span>Hapus Titik</span>
                </button>
              )}
            </div>

            {formError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-[10px] border border-status-danger bg-status-danger-soft px-3.5 py-2.5 text-[13px] text-status-danger"
              >
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
                <span>{formError}</span>
              </div>
            )}
          </div>

          {/* Footer actions */}
          <div className="flex items-center justify-between gap-2 border-t border-line bg-surface px-5 py-3.5">
            <span className="text-xs text-fg-muted tabular-nums">
              {location.unit_economics?.scenarios?.[1]?.payback_months != null &&
              location.asking_rent_idr_year
                ? `Balik modal moderat: ${formatPaybackMonths(location.unit_economics.scenarios[1].payback_months)}`
                : location.opened_at
                  ? `Buka: ${new Date(location.opened_at).toLocaleDateString("id-ID")}`
                  : location.perwali_nsr_jt != null
                    ? `Perwali Rp ${location.perwali_nsr_jt.toFixed(1).replace(".", ",")} jt/m2/thn`
                    : "Kandidat tersimpan"}
            </span>

            <button
              type="submit"
              disabled={saving || (!isDirty && !savedFlag)}
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] px-4 text-[13px] font-semibold transition ${
                isDirty
                  ? "bg-brand text-brand-fg hover:bg-brand-hover"
                  : savedFlag
                  ? "bg-status-safe-soft text-status-safe"
                  : "bg-elevated text-fg-muted"
              }`}
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : savedFlag && !isDirty ? (
                <Check className="h-4 w-4" aria-hidden="true" />
              ) : null}
              <span>
                {savedFlag && !isDirty ? "Tersimpan" : "Simpan Perubahan"}
              </span>
            </button>
          </div>
        </form>
      </aside>
    </div>
  );
}
