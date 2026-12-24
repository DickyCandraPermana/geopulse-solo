import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Compass,
  FolderKanban,
  Loader2,
  LogOut,
  MapPin,
  Moon,
  Plus,
  Radar,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
} from "lucide-react";
import { BRAND, CATEGORY_UI } from "../config/brand";
import {
  ENABLED_CATEGORIES,
  isSingleCategoryMode,
} from "../config/categories";
import {
  createProject,
  deleteProject,
  deleteProjectLocation,
  formatRentComparisonHint,
  groupLocalCompareByCategory,
  importLocalCompareGroups,
  LOCATION_STATUS_META,
  MAX_PROJECT_LOCATIONS,
  parseAreaInput,
  parseRentInput,
  updateProjectLocation,
} from "../lib/projects";
import type {
  CategoryType,
  InspectResponse,
  LocationStatus,
  MonitorResponse,
  ProjectLocationResponse,
  ProjectResponse,
  RadarAlertResponse,
  UserResponse,
} from "../types/geopulse";
import { AlertsBell } from "./AlertsBell";
import { RadarPanel } from "./RadarPanel";

interface Props {
  theme: "light" | "dark";
  onToggleTheme: () => void;
  user: UserResponse | null;
  authChecking: boolean;
  projects: ProjectResponse[];
  loadingProjects: boolean;
  activeProjectId: string | null;
  onSelectProject: (projectId: string | null) => void;
  onProjectsChange: (next: ProjectResponse[]) => void;
  onRefreshProjects: () => Promise<void>;
  localCompareItems: InspectResponse[];
  onClearLocalCompare: (remainingItems?: InspectResponse[]) => void;
  onOpenAuth: () => void;
  onLogout: () => void;
  onGoHome: () => void;
  onOpenWorkspace: (opts?: { category?: CategoryType; h3Id?: string }) => void;
  alerts?: RadarAlertResponse[];
  loadingAlerts?: boolean;
  alertsError?: string | null;
  onRefreshAlerts?: () => void;
  onAlertRead?: (updated: RadarAlertResponse) => void;
  onJumpToMonitor?: (alert: RadarAlertResponse) => void;
  onMonitorUpdated?: (monitor: MonitorResponse) => void;
  jumpError?: string | null;
  onDismissJumpError?: () => void;
}

const STATUS_BADGE_CLASSES: Record<
  "slate" | "teal" | "amber" | "rose" | "emerald",
  string
> = {
  slate:
    "bg-slate-100 text-slate-700 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700",
  teal: "bg-teal-50 text-teal-700 ring-teal-200 dark:bg-teal-500/15 dark:text-teal-300 dark:ring-teal-500/30",
  amber:
    "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-500/30",
  rose: "bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30",
  emerald:
    "bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30",
};

const HINT_TONE_CLASSES: Record<
  "slate" | "emerald" | "amber" | "rose",
  string
> = {
  slate:
    "border-slate-200 bg-stone-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-300",
  emerald:
    "border-emerald-200 bg-emerald-50/70 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-950/30 dark:text-emerald-200",
  amber:
    "border-amber-200 bg-amber-50/70 text-amber-800 dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-200",
  rose: "border-rose-200 bg-rose-50/70 text-rose-800 dark:border-rose-500/30 dark:bg-rose-950/30 dark:text-rose-200",
};

const ALL_STATUSES: LocationStatus[] = [
  "incaran",
  "survei",
  "negosiasi",
  "ditolak",
  "sudah_buka",
];

interface CandidateCardProps {
  projectId: string;
  category: CategoryType;
  location: ProjectLocationResponse;
  onUpdated: (updated: ProjectLocationResponse) => void;
  onDeleted: (locId: string) => void;
  onJumpToMap: (h3Id: string, category: CategoryType) => void;
  onMonitorUpdated?: (monitor: MonitorResponse) => void;
}

function CandidateLocationCard({
  projectId,
  category,
  location,
  onUpdated,
  onDeleted,
  onJumpToMap,
  onMonitorUpdated,
}: CandidateCardProps) {
  const [label, setLabel] = useState(location.label);
  const [status, setStatus] = useState<LocationStatus>(location.status);
  const [rentInput, setRentInput] = useState(
    location.asking_rent_idr_year != null ? String(location.asking_rent_idr_year) : ""
  );
  const [areaInput, setAreaInput] = useState(
    location.area_sqm != null ? String(location.area_sqm) : ""
  );
  const [fieldNotes, setFieldNotes] = useState(location.field_notes);

  const [saving, setSaving] = useState(false);
  const [savedFlag, setSavedFlag] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [cardError, setCardError] = useState<string | null>(null);
  const [radarOpen, setRadarOpen] = useState(false);

  useEffect(() => {
    if (location.status !== "sudah_buka" || !location.monitored_location_id) {
      setRadarOpen(false);
    }
  }, [location.status, location.monitored_location_id]);

  useEffect(() => {
    setLabel(location.label);
    setStatus(location.status);
    setRentInput(
      location.asking_rent_idr_year != null ? String(location.asking_rent_idr_year) : ""
    );
    setAreaInput(location.area_sqm != null ? String(location.area_sqm) : "");
    setFieldNotes(location.field_notes);
  }, [
    location.id,
    location.label,
    location.status,
    location.asking_rent_idr_year,
    location.area_sqm,
    location.field_notes,
  ]);

  const rentParsed = parseRentInput(rentInput);
  const areaParsed = parseAreaInput(areaInput);
  const parsedRent = rentParsed.value;
  const parsedArea = areaParsed.value;

  const isDirty =
    label.trim() !== location.label ||
    status !== location.status ||
    !rentParsed.valid ||
    parsedRent !== location.asking_rent_idr_year ||
    !areaParsed.valid ||
    parsedArea !== location.area_sqm ||
    fieldNotes.trim() !== location.field_notes;

  const rentHint = formatRentComparisonHint(
    parsedRent,
    parsedArea,
    location.perwali_nsr_jt
  );
  const statusMeta = LOCATION_STATUS_META[status];

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim()) {
      setCardError("Nama titik lokasi wajib diisi.");
      return;
    }
    if (!rentParsed.valid) {
      setCardError("Harga sewa tahunan harus berupa angka non-negatif yang valid.");
      return;
    }
    if (!areaParsed.valid) {
      setCardError("Luas bangunan harus lebih dari 0 m2.");
      return;
    }
    setSaving(true);
    setCardError(null);
    try {
      const updated = await updateProjectLocation(projectId, location.id, {
        label: label.trim(),
        status,
        asking_rent_idr_year: parsedRent,
        area_sqm: parsedArea,
        field_notes: fieldNotes.trim(),
      });
      onUpdated(updated);
      setSavedFlag(true);
      window.setTimeout(() => setSavedFlag(false), 2000);
    } catch (err) {
      setCardError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    setCardError(null);
    try {
      await deleteProjectLocation(projectId, location.id);
      onDeleted(location.id);
    } catch (err) {
      setCardError(err instanceof Error ? err.message : String(err));
      setDeleting(false);
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3.5 dark:border-slate-800 dark:bg-slate-900/80">
      <form onSubmit={handleSave} className="space-y-3.5">
      {/* Top Row: Name, Code, Status & Dipantau Badge */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-sm font-bold text-slate-900 dark:text-white">
              {location.label}
            </h4>
            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              #{location.h3_id.slice(-6)}
            </span>
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold ring-1 ${STATUS_BADGE_CLASSES[statusMeta.tone]}`}
            >
              {statusMeta.label}
            </span>
            {location.is_monitored && (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-bold text-white shadow-2xs dark:bg-emerald-500/20 dark:text-emerald-300 dark:ring-1 dark:ring-emerald-500/40"
                title="Cabang aktif dipantau perubahan kompetitor dan kondisi sekitar"
              >
                <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                Dipantau
              </span>
            )}
          </div>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            Koordinat {location.lat.toFixed(4)}, {location.lon.toFixed(4)}
            {location.perwali_nsr_jt != null
              ? ` · Perwali NSR Rp ${location.perwali_nsr_jt.toFixed(1).replace(".", ",")} jt/m2/thn`
              : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {location.status === "sudah_buka" && location.monitored_location_id && (
            <button
              type="button"
              aria-expanded={radarOpen}
              onClick={() => setRadarOpen((open) => !open)}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-bold transition ${
                radarOpen
                  ? "border-teal-700 bg-teal-700 text-white hover:bg-teal-800"
                  : "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-200 dark:hover:bg-emerald-500/25"
              }`}
            >
              <Radar className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{radarOpen ? "Tutup Radar Area" : "Buka Radar Area"}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onJumpToMap(location.h3_id, category)}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-teal-200 bg-teal-50 px-2.5 py-1.5 text-xs font-semibold text-teal-700 hover:bg-teal-100 dark:border-teal-500/30 dark:bg-teal-500/15 dark:text-teal-300 dark:hover:bg-teal-500/25 transition"
          >
            <Compass className="h-3.5 w-3.5" aria-hidden="true" />
            Lihat di Peta
          </button>

          {confirmDelete ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={deleting}
                onClick={handleDelete}
                className="inline-flex min-h-[36px] items-center rounded-xl bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
              >
                {deleting ? "Menghapus..." : "Hapus"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="inline-flex min-h-[36px] items-center rounded-xl border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                Batal
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              aria-label={`Hapus ${location.label}`}
              className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-rose-500/40 dark:hover:bg-rose-950/40 dark:hover:text-rose-300 transition"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Form Fields */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            Nama Titik Ruko
          </label>
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={255}
            className="min-h-[38px] w-full rounded-xl border border-slate-200 bg-stone-50/80 px-3 text-xs text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-hidden dark:border-slate-700 dark:bg-slate-950 dark:text-white"
          />
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            Status Survei
          </label>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as LocationStatus)}
            className="min-h-[38px] w-full rounded-xl border border-slate-200 bg-stone-50/80 px-2.5 text-xs font-medium text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-hidden dark:border-slate-700 dark:bg-slate-950 dark:text-white"
          >
            {ALL_STATUSES.map((st) => (
              <option key={st} value={st}>
                {LOCATION_STATUS_META[st].label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            Sewa Diminta (Rp/tahun)
          </label>
          <input
            type="number"
            min={0}
            step={500000}
            value={rentInput}
            onChange={(e) => setRentInput(e.target.value)}
            placeholder="48000000"
            className="min-h-[38px] w-full rounded-xl border border-slate-200 bg-stone-50/80 px-3 text-xs tabular-nums text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-hidden dark:border-slate-700 dark:bg-slate-950 dark:text-white"
          />
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            Luas Tempat (m2)
          </label>
          <input
            type="number"
            min={1}
            step={0.5}
            value={areaInput}
            onChange={(e) => setAreaInput(e.target.value)}
            placeholder="60"
            className="min-h-[38px] w-full rounded-xl border border-slate-200 bg-stone-50/80 px-3 text-xs tabular-nums text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-hidden dark:border-slate-700 dark:bg-slate-950 dark:text-white"
          />
        </div>
      </div>

      {/* Live Rent Comparison Hint */}
      <div
        className={`rounded-xl border px-3 py-2 text-xs tabular-nums ${HINT_TONE_CLASSES[rentHint.tone]}`}
      >
        <span className="font-semibold">Hitungan Sewa: </span>
        <span>{rentHint.label}</span>
      </div>

      {/* Field Notes */}
      <div>
        <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
          Catatan Lapangan (parkir, lebar muka, pemilik)
        </label>
        <textarea
          rows={2}
          value={fieldNotes}
          onChange={(e) => setFieldNotes(e.target.value)}
          placeholder="Misal: Parkir muat 4 mobil, hadap timur, kontrak minimal 2 tahun."
          className="w-full rounded-xl border border-slate-200 bg-stone-50/80 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-hidden dark:border-slate-700 dark:bg-slate-950 dark:text-white"
        />
      </div>

      {status === "sudah_buka" && !location.is_monitored && (
        <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
          Klik Simpan Perubahan untuk menandai lokasi ini aktif beroperasi dan mulai
          dipantau.
        </p>
      )}

      {cardError && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/40 dark:text-rose-200">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{cardError}</span>
        </div>
      )}

      <div className="flex items-center justify-between gap-2 pt-0.5">
        <span className="text-[11px] text-slate-400 dark:text-slate-500">
          {location.opened_at
            ? `Mulai beroperasi: ${new Date(location.opened_at).toLocaleDateString("id-ID")}`
            : LOCATION_STATUS_META[status].description}
        </span>
        <button
          type="submit"
          disabled={saving || (!isDirty && !savedFlag)}
          className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
            isDirty
              ? "bg-teal-600 text-white shadow-xs hover:bg-teal-500"
              : savedFlag
              ? "bg-emerald-600 text-white"
              : "bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500"
          }`}
        >
          {saving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : savedFlag ? (
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
          ) : null}
          <span>{savedFlag && !isDirty ? "Tersimpan" : "Simpan Perubahan"}</span>
        </button>
      </div>
      </form>

      {radarOpen && location.status === "sudah_buka" && location.monitored_location_id && (
        <div className="pt-1">
          <RadarPanel
            monitorId={location.monitored_location_id}
            locationLabel={location.label}
            onJumpToMap={onJumpToMap}
            onMonitorUpdated={onMonitorUpdated}
          />
        </div>
      )}
    </div>
  );
}

export function ProjectsView({
  theme,
  onToggleTheme,
  user,
  authChecking,
  projects,
  loadingProjects,
  activeProjectId,
  onSelectProject,
  onProjectsChange,
  onRefreshProjects,
  localCompareItems,
  onClearLocalCompare,
  onOpenAuth,
  onLogout,
  onGoHome,
  onOpenWorkspace,
  alerts = [],
  loadingAlerts = false,
  alertsError = null,
  onRefreshAlerts,
  onAlertRead,
  onJumpToMonitor,
  onMonitorUpdated,
  jumpError = null,
  onDismissJumpError,
}: Props) {
  const [showNewForm, setShowNewForm] = useState(false);
  const [newName, setNewName] = useState("");
  const [newCategory, setNewCategory] = useState<CategoryType>(ENABLED_CATEGORIES[0]);
  const [newNotes, setNewNotes] = useState("");
  const [creating, setCreating] = useState(false);

  const [importingLocal, setImportingLocal] = useState(false);
  const [importDismissed, setImportDismissed] = useState(false);
  const [importSuccessMsg, setImportSuccessMsg] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [confirmDeleteProjId, setConfirmDeleteProjId] = useState<string | null>(null);
  const [deletingProject, setDeletingProject] = useState(false);

  const activeProject = useMemo(() => {
    if (projects.length === 0) return null;
    return projects.find((p) => p.id === activeProjectId) ?? projects[0];
  }, [projects, activeProjectId]);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    setActionError(null);
    try {
      const created = await createProject({
        name: newName.trim(),
        category: newCategory,
        notes: newNotes.trim(),
      });
      onProjectsChange([created, ...projects]);
      onSelectProject(created.id);
      setNewName("");
      setNewNotes("");
      setShowNewForm(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteProject = async (projectId: string) => {
    setDeletingProject(true);
    setActionError(null);
    try {
      await deleteProject(projectId);
      const remaining = projects.filter((p) => p.id !== projectId);
      onProjectsChange(remaining);
      onSelectProject(remaining[0]?.id ?? null);
      setConfirmDeleteProjId(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeletingProject(false);
    }
  };

  const handleImportLocal = async () => {
    if (groupLocalCompareByCategory(localCompareItems).length === 0) {
      onClearLocalCompare();
      return;
    }
    setImportingLocal(true);
    setActionError(null);
    setImportSuccessMsg(null);
    try {
      const result = await importLocalCompareGroups(localCompareItems, projects);
      await onRefreshProjects();
      if (result.lastImportedProjectId) {
        onSelectProject(result.lastImportedProjectId);
      }
      onClearLocalCompare(result.remainingItems);
      if (result.importedCount > 0) {
        setImportSuccessMsg(
          `Berhasil mengimpor ${result.importedCount} lokasi tersimpan dari browser ke proyek akunmu.`
        );
      } else if (!result.hitCap) {
        setImportSuccessMsg(
          "Semua lokasi perbandingan sudah tersimpan di proyek akunmu."
        );
      }
      if (result.hitCap) {
        setActionError(
          result.importedCount > 0
            ? `Sebagian lokasi belum terimpor karena proyek sudah mencapai batas maksimal ${MAX_PROJECT_LOCATIONS} kandidat.`
            : `Proyek tujuan sudah penuh (maksimal ${MAX_PROJECT_LOCATIONS} lokasi). Lokasi browser belum dihapus agar bisa dipindahkan ke proyek baru.`
        );
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setImportingLocal(false);
    }
  };

  const handleLocationUpdated = (
    projectId: string,
    updatedLoc: ProjectLocationResponse
  ) => {
    const next = projects.map((proj) => {
      if (proj.id !== projectId) return proj;
      return {
        ...proj,
        locations: proj.locations.map((loc) =>
          loc.id === updatedLoc.id ? updatedLoc : loc
        ),
      };
    });
    onProjectsChange(next);
  };

  const handleLocationDeleted = (projectId: string, locId: string) => {
    const next = projects.map((proj) => {
      if (proj.id !== projectId) return proj;
      const nextLocs = proj.locations.filter((loc) => loc.id !== locId);
      return {
        ...proj,
        location_count: nextLocs.length,
        locations: nextLocs,
      };
    });
    onProjectsChange(next);
  };

  return (
    <div className="min-h-screen bg-stone-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white/95 px-4 py-2.5 shadow-2xs dark:border-slate-800/90 dark:bg-slate-900/95">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onGoHome}
            className="flex items-center gap-2.5 rounded-xl pr-2 text-left hover:opacity-90 transition"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-600 text-white shadow-sm">
              <MapPin className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-base font-extrabold tracking-tight text-slate-900 dark:text-white">
                  {BRAND.name}
                </span>
                <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-700 ring-1 ring-teal-200 dark:bg-teal-500/15 dark:text-teal-300 dark:ring-teal-500/30">
                  Proyek Survei
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Catatan lokasi incaran dan cabang aktif di {BRAND.city}
              </p>
            </div>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenWorkspace()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-bold text-teal-800 hover:bg-teal-100 dark:border-teal-500/30 dark:bg-teal-500/15 dark:text-teal-300 dark:hover:bg-teal-500/25 transition"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Buka Peta Solo</span>
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-xl bg-white text-slate-600 ring-1 ring-slate-200 hover:text-slate-900 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-800 dark:hover:text-white transition"
            title={theme === "light" ? "Aktifkan mode gelap" : "Aktifkan mode terang"}
            aria-label="Ganti tema tampilan"
          >
            {theme === "light" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
          </button>

          {user ? (
            <div className="flex items-center gap-1.5">
              {onAlertRead && onJumpToMonitor && (
                <AlertsBell
                  alerts={alerts}
                  loading={loadingAlerts}
                  error={alertsError}
                  onRefresh={onRefreshAlerts}
                  onAlertRead={onAlertRead}
                  onJumpToMonitor={onJumpToMonitor}
                />
              )}
              <span className="hidden sm:inline-block max-w-[160px] truncate rounded-xl bg-stone-100 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                {user.full_name || user.email}
              </span>
              <button
                type="button"
                onClick={onLogout}
                title="Keluar dari akun"
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 ring-1 ring-slate-200 hover:bg-rose-50 hover:text-rose-700 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-800 dark:hover:bg-rose-950/40 dark:hover:text-rose-300 transition"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Keluar</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-teal-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-teal-500 transition"
            >
              Masuk
            </button>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 space-y-5">
        {jumpError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/40 dark:text-rose-200"
          >
            <div className="flex min-w-0 items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-500" aria-hidden="true" />
              <span className="break-words">{jumpError}</span>
            </div>
            {onDismissJumpError && (
              <button
                type="button"
                onClick={onDismissJumpError}
                className="inline-flex min-h-[44px] sm:min-h-0 shrink-0 items-center px-1.5 font-semibold underline"
              >
                Tutup
              </button>
            )}
          </div>
        )}

        {authChecking ? (
          <div className="flex items-center justify-center gap-2 py-20 text-xs text-slate-500 dark:text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-teal-600" />
            Memeriksa sesi akun...
          </div>
        ) : !user ? (
          <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-2xs space-y-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-50 text-teal-700 ring-1 ring-teal-200 dark:bg-teal-500/15 dark:text-teal-300 dark:ring-teal-500/30">
              <FolderKanban className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold text-slate-900 dark:text-white">
                Kelola Proyek Survei Ruko Kamu
              </h1>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Masuk untuk menyimpan daftar kandidat lokasi dari peta Solo, mencatat
                harga sewa per tahun, membandingkan indeks Perwali, serta memantau lokasi
                yang sudah buka.
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={onOpenAuth}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-teal-600 px-5 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-teal-500 transition"
              >
                Masuk atau Daftar Gratis
              </button>
              <button
                type="button"
                onClick={() => onOpenWorkspace()}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 transition"
              >
                Lanjut Jelajahi Peta Tanpa Akun
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* LocalStorage Import Banner */}
            {localCompareItems.length > 0 && !importDismissed && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-teal-200 bg-teal-50/80 p-4 dark:border-teal-500/30 dark:bg-teal-950/30">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs font-bold text-teal-900 dark:text-teal-200">
                    <Upload className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                    <span>
                      Ada {localCompareItems.length} lokasi perbandingan tersimpan di browser
                    </span>
                  </div>
                  <p className="text-xs text-teal-800/90 dark:text-teal-300/90">
                    {localCompareItems.map((item) => item.zone_name).join(", ")}. Impor ke
                    proyek akun supaya tidak hilang dan bisa dicatat harga sewanya.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={importingLocal}
                    onClick={handleImportLocal}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-teal-500 disabled:opacity-60 transition"
                  >
                    {importingLocal ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    Impor ke Proyek
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportDismissed(true)}
                    className="inline-flex min-h-[40px] items-center rounded-xl border border-teal-200 bg-white px-3 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100/60 dark:border-teal-500/30 dark:bg-slate-900 dark:text-teal-200 transition"
                  >
                    Nanti Saja
                  </button>
                </div>
              </div>
            )}

            {importSuccessMsg && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-950/30 dark:text-emerald-200">
                <span>{importSuccessMsg}</span>
                <button
                  type="button"
                  onClick={() => setImportSuccessMsg(null)}
                  className="font-semibold underline"
                >
                  Tutup
                </button>
              </div>
            )}

            {actionError && (
              <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/40 dark:text-rose-200">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-500" aria-hidden="true" />
                <span>{actionError}</span>
              </div>
            )}

            <div className="grid gap-5 lg:grid-cols-[300px_1fr]">
              {/* Left Sidebar: Projects List + Create */}
              <aside className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    Daftar Proyek ({projects.length})
                  </h2>
                  <button
                    type="button"
                    onClick={() => setShowNewForm((v) => !v)}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-xl bg-teal-600 px-3 py-1.5 text-xs font-bold text-white shadow-2xs hover:bg-teal-500 transition"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Proyek Baru
                  </button>
                </div>

                {showNewForm && (
                  <form
                    onSubmit={handleCreateProject}
                    className="rounded-2xl border border-teal-200 bg-white p-3.5 shadow-2xs space-y-2.5 dark:border-teal-500/30 dark:bg-slate-900"
                  >
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Nama Proyek
                      </label>
                      <input
                        type="text"
                        required
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        placeholder="Misal: Ekspansi Kedai Kopi Q1"
                        className="min-h-[38px] w-full rounded-xl border border-slate-200 bg-stone-50/80 px-3 text-xs text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-hidden dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Kategori Usaha
                      </label>
                      {isSingleCategoryMode(ENABLED_CATEGORIES) ? (
                        <div className="inline-flex min-h-[38px] w-full items-center rounded-xl border border-teal-200 bg-teal-50 px-3 text-xs font-semibold text-teal-800 dark:border-teal-500/30 dark:bg-teal-500/15 dark:text-teal-200">
                          {CATEGORY_UI[ENABLED_CATEGORIES[0]].label}
                        </div>
                      ) : (
                        <select
                          value={newCategory}
                          onChange={(e) => setNewCategory(e.target.value as CategoryType)}
                          className="min-h-[38px] w-full rounded-xl border border-slate-200 bg-stone-50/80 px-2.5 text-xs text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-hidden dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                        >
                          {ENABLED_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {CATEGORY_UI[cat].label}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Catatan Proyek (opsional)
                      </label>
                      <input
                        type="text"
                        value={newNotes}
                        onChange={(e) => setNewNotes(e.target.value)}
                        placeholder="Target radius dekat kampus atau perumahan"
                        className="min-h-[38px] w-full rounded-xl border border-slate-200 bg-stone-50/80 px-3 text-xs text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-hidden dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </div>
                    <div className="flex justify-end gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => setShowNewForm(false)}
                        className="min-h-[34px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      >
                        Batal
                      </button>
                      <button
                        type="submit"
                        disabled={creating}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-xl bg-teal-600 px-3 text-xs font-bold text-white hover:bg-teal-500 disabled:opacity-60"
                      >
                        {creating && <Loader2 className="h-3 w-3 animate-spin" />}
                        Buat Proyek
                      </button>
                    </div>
                  </form>
                )}

                {loadingProjects ? (
                  <div className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                    <Loader2 className="h-4 w-4 animate-spin text-teal-600" />
                    Memuat daftar proyek...
                  </div>
                ) : projects.length === 0 ? (
                  <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                    Belum ada proyek survei. Buat proyek baru atau simpan lokasi langsung dari
                    peta Solo.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {projects.map((proj) => {
                      const active = activeProject?.id === proj.id;
                      const monitoredCount = proj.locations.filter(
                        (loc) => loc.is_monitored
                      ).length;
                      return (
                        <button
                          key={proj.id}
                          type="button"
                          onClick={() => onSelectProject(proj.id)}
                          className={`w-full rounded-2xl border p-3.5 text-left transition ${
                            active
                              ? "border-teal-500 bg-teal-50/70 ring-1 ring-teal-500/30 dark:border-teal-500/60 dark:bg-teal-950/30"
                              : "border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-xs font-bold text-slate-900 dark:text-white">
                              {proj.name}
                            </span>
                            <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                              {CATEGORY_UI[proj.category].label}
                            </span>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            <span>{proj.location_count} kandidat</span>
                            {monitoredCount > 0 && (
                              <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-300">
                                <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                                {monitoredCount} dipantau
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </aside>

              {/* Right Main Panel: Active Project Candidates */}
              <section className="space-y-4">
                {activeProject ? (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h1 className="text-base font-extrabold text-slate-900 dark:text-white">
                            {activeProject.name}
                          </h1>
                          <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-bold text-teal-700 ring-1 ring-teal-200 dark:bg-teal-500/15 dark:text-teal-300 dark:ring-teal-500/30">
                            {CATEGORY_UI[activeProject.category].label}
                          </span>
                        </div>
                        {activeProject.notes && (
                          <p className="text-xs text-slate-600 dark:text-slate-400">
                            {activeProject.notes}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            onOpenWorkspace({ category: activeProject.category })
                          }
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-teal-600 px-3.5 py-2 text-xs font-bold text-white shadow-2xs hover:bg-teal-500 transition"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          Tambah dari Peta
                        </button>

                        {confirmDeleteProjId === activeProject.id ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={deletingProject}
                              onClick={() => handleDeleteProject(activeProject.id)}
                              className="inline-flex min-h-[38px] items-center rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-500 disabled:opacity-50"
                            >
                              {deletingProject ? "Menghapus..." : "Konfirmasi Hapus"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteProjId(null)}
                              className="inline-flex min-h-[38px] items-center rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                            >
                              Batal
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteProjId(activeProject.id)}
                            className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:border-rose-500/40 dark:hover:text-rose-300 transition"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Hapus Proyek
                          </button>
                        )}
                      </div>
                    </div>

                    {activeProject.locations.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center space-y-3 dark:border-slate-700 dark:bg-slate-900/60">
                        <p className="text-xs text-slate-600 dark:text-slate-400">
                          Belum ada lokasi kandidat di proyek ini. Pilih titik area di peta
                          Solo lalu klik tombol Simpan ke Proyek.
                        </p>
                        <button
                          type="button"
                          onClick={() =>
                            onOpenWorkspace({ category: activeProject.category })
                          }
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-xs font-bold text-white hover:bg-teal-500 transition"
                        >
                          <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                          Pilih Area di Peta Solo
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-3.5">
                        {activeProject.locations.map((loc) => (
                          <CandidateLocationCard
                            key={loc.id}
                            projectId={activeProject.id}
                            category={activeProject.category}
                            location={loc}
                            onUpdated={(updated) =>
                              handleLocationUpdated(activeProject.id, updated)
                            }
                            onDeleted={(locId) =>
                              handleLocationDeleted(activeProject.id, locId)
                            }
                            onJumpToMap={(h3Id, cat) =>
                              onOpenWorkspace({ category: cat, h3Id })
                            }
                            onMonitorUpdated={onMonitorUpdated}
                          />
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center space-y-3 dark:border-slate-800 dark:bg-slate-900">
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      Buat proyek survei pertamamu di sebelah kiri, atau buka Peta Solo
                      untuk langsung menyimpan area incaran.
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowNewForm(true)}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-xs font-bold text-white hover:bg-teal-500 transition"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      Buat Proyek Pertama
                    </button>
                  </div>
                )}
              </section>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
