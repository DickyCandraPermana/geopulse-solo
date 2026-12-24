import { Loader2, ShieldCheck } from "lucide-react";
import { CATEGORY_UI } from "../../config/brand";
import {
  ENABLED_CATEGORIES,
  isSingleCategoryMode,
} from "../../config/categories";
import type { CategoryType, ProjectResponse } from "../../types/geopulse";

interface ProjectSidebarListProps {
  projects: ProjectResponse[];
  activeProjectId: string | null;
  loading: boolean;
  hasError: boolean;
  showNewForm: boolean;
  newName: string;
  newCategory: CategoryType;
  newNotes: string;
  creating: boolean;
  onSelectProject: (projectId: string) => void;
  onNewNameChange: (value: string) => void;
  onNewCategoryChange: (value: CategoryType) => void;
  onNewNotesChange: (value: string) => void;
  onCreateSubmit: (e: React.FormEvent) => void;
  onCancelNewForm: () => void;
}

export function ProjectSidebarList({
  projects,
  activeProjectId,
  loading,
  hasError,
  showNewForm,
  newName,
  newCategory,
  newNotes,
  creating,
  onSelectProject,
  onNewNameChange,
  onNewCategoryChange,
  onNewNotesChange,
  onCreateSubmit,
  onCancelNewForm,
}: ProjectSidebarListProps) {
  const singleCategory = isSingleCategoryMode(ENABLED_CATEGORIES);

  return (
    <aside aria-label="Daftar proyek survei" className="space-y-4">
      {showNewForm && (
        <form
          onSubmit={onCreateSubmit}
          className="space-y-3 rounded-[14px] border border-brand bg-surface p-4"
        >
          <h2 className="font-display text-[15px] font-bold text-fg">
            Buat Proyek Baru
          </h2>

          <div>
            <label
              htmlFor="new-project-name"
              className="mb-1 block text-xs font-semibold text-fg-secondary"
            >
              Nama Proyek
            </label>
            <input
              id="new-project-name"
              type="text"
              required
              value={newName}
              onChange={(e) => onNewNameChange(e.target.value)}
              placeholder="Misal: Ekspansi Kedai Kopi Q1"
              className="min-h-[44px] w-full rounded-[10px] border border-line bg-canvas px-3 text-[13px] text-fg placeholder:text-fg-muted focus:border-brand focus:bg-surface focus:outline-hidden"
            />
          </div>

          <div>
            <label
              htmlFor="new-project-category"
              className="mb-1 block text-xs font-semibold text-fg-secondary"
            >
              Kategori Usaha
            </label>
            {singleCategory ? (
              <div
                id="new-project-category"
                className="flex min-h-[44px] w-full items-center rounded-[10px] border border-line bg-elevated px-3 text-[13px] font-semibold text-fg"
              >
                {CATEGORY_UI[ENABLED_CATEGORIES[0]].label}
              </div>
            ) : (
              <select
                id="new-project-category"
                value={newCategory}
                onChange={(e) =>
                  onNewCategoryChange(e.target.value as CategoryType)
                }
                className="min-h-[44px] w-full rounded-[10px] border border-line bg-canvas px-3 text-[13px] text-fg focus:border-brand focus:bg-surface focus:outline-hidden"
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
            <label
              htmlFor="new-project-notes"
              className="mb-1 block text-xs font-semibold text-fg-secondary"
            >
              Catatan Proyek (opsional)
            </label>
            <input
              id="new-project-notes"
              type="text"
              value={newNotes}
              onChange={(e) => onNewNotesChange(e.target.value)}
              placeholder="Target radius dekat kampus atau perumahan"
              className="min-h-[44px] w-full rounded-[10px] border border-line bg-canvas px-3 text-[13px] text-fg placeholder:text-fg-muted focus:border-brand focus:bg-surface focus:outline-hidden"
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onCancelNewForm}
              className="inline-flex min-h-[44px] items-center rounded-[10px] border border-line bg-surface px-3.5 text-[13px] font-semibold text-fg-secondary transition hover:bg-elevated hover:text-fg"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={creating}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] bg-brand px-4 text-[13px] font-semibold text-brand-fg transition hover:bg-brand-hover disabled:opacity-60"
            >
              {creating && (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              )}
              <span>Simpan</span>
            </button>
          </div>
        </form>
      )}

      <div className="overflow-hidden rounded-[14px] border border-line bg-surface">
        <div className="border-b border-line px-4 py-3 text-xs font-semibold uppercase tracking-wide text-fg-muted tabular-nums">
          Daftar Proyek ({projects.length})
        </div>

        {loading ? (
          <div className="flex items-center gap-2 px-4 py-5 text-[13px] text-fg-secondary">
            <Loader2
              className="h-4 w-4 animate-spin text-brand"
              aria-hidden="true"
            />
            <span>Memuat daftar proyek...</span>
          </div>
        ) : hasError && projects.length === 0 ? (
          <div className="px-4 py-5 text-[13px] text-fg-secondary">
            Daftar proyek belum tersedia karena gagal memuat data.
          </div>
        ) : projects.length === 0 ? (
          <div className="px-4 py-5 text-[13px] leading-relaxed text-fg-secondary">
            Belum ada proyek survei. Klik Proyek Baru atau simpan lokasi dari
            peta Solo.
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {projects.map((proj) => {
              const active = activeProjectId === proj.id;
              const monitoredCount = proj.locations.filter(
                (loc) => loc.is_monitored || loc.status === "sudah_buka"
              ).length;
              return (
                <li key={proj.id}>
                  <button
                    type="button"
                    onClick={() => onSelectProject(proj.id)}
                    aria-current={active ? "true" : undefined}
                    className={`relative flex min-h-[44px] w-full flex-col gap-1 px-4 py-3.5 text-left transition ${
                      active
                        ? "bg-elevated"
                        : "bg-surface hover:bg-elevated"
                    }`}
                  >
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute bottom-2 left-0 top-2 w-[3px] rounded-r bg-brand"
                      />
                    )}
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-[13px] font-bold text-fg">
                        {proj.name}
                      </span>
                      <span className="shrink-0 rounded-full bg-canvas px-2 py-0.5 text-xs font-medium text-fg-secondary">
                        {CATEGORY_UI[proj.category].label}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted tabular-nums">
                      <span>{proj.location_count} kandidat</span>
                      {monitoredCount > 0 && (
                        <span className="inline-flex items-center gap-1 font-semibold text-status-safe">
                          <ShieldCheck
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                          {monitoredCount} buka
                        </span>
                      )}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );
}
