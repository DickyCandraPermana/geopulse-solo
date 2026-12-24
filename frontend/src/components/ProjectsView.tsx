import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ChevronDown,
  Info,
  Loader2,
  LogOut,
  Moon,
  Plus,
  RefreshCw,
  Sun,
  Trash2,
} from "lucide-react";
import { BRAND, CATEGORY_UI } from "../config/brand";
import { ENABLED_CATEGORIES } from "../config/categories";
import { countUnreadAlerts } from "../lib/monitors";
import {
  createProject,
  deleteProject,
  groupLocalCompareByCategory,
  importLocalCompareGroups,
  MAX_PROJECT_LOCATIONS,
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
import { CandidateEditorSheet } from "./projects/CandidateEditorSheet";
import { CandidateTable } from "./projects/CandidateTable";
import { LocalCompareImportBanner } from "./projects/LocalCompareImportBanner";
import { ProjectSidebarList } from "./projects/ProjectSidebarList";
import { ProjectsAuthGate } from "./projects/ProjectsAuthGate";
import { buildBranchSummaries, RadarPortfolioTab } from "./projects/RadarPortfolioTab";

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
  projectsError?: string | null;
  monitors?: MonitorResponse[];
  onOpenBenchmarks?: () => void;
}

type DashboardTab = "survey" | "radar";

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
  projectsError = null,
  monitors = [],
  onOpenBenchmarks,
}: Props) {
  const [activeTab, setActiveTab] = useState<DashboardTab>("survey");
  const [statusFilter, setStatusFilter] = useState<LocationStatus | "all">("all");
  const [editingLocId, setEditingLocId] = useState<string | null>(null);
  const [selectedMonitorId, setSelectedMonitorId] = useState<string | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const accountRef = useRef<HTMLDivElement | null>(null);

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

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (accountRef.current && !accountRef.current.contains(e.target as Node)) setAccountOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAccountOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const activeProject = useMemo(
    () => (projects.length === 0 ? null : projects.find((p) => p.id === activeProjectId) ?? projects[0]),
    [projects, activeProjectId]
  );

  const editingLocation = useMemo(
    () => (activeProject && editingLocId ? activeProject.locations.find((l) => l.id === editingLocId) ?? null : null),
    [activeProject, editingLocId]
  );

  const branches = useMemo(() => buildBranchSummaries(projects, monitors, alerts), [projects, monitors, alerts]);
  const totalCandidates = useMemo(() => projects.reduce((sum, p) => sum + p.location_count, 0), [projects]);
  const unreadAlerts = countUnreadAlerts(alerts);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    setActionError(null);
    try {
      const created = await createProject({ name: newName.trim(), category: newCategory, notes: newNotes.trim() });
      onProjectsChange([created, ...projects]);
      onSelectProject(created.id);
      setNewName("");
      setNewNotes("");
      setShowNewForm(false);
      setActiveTab("survey");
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
      setEditingLocId(null);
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
      if (result.lastImportedProjectId) onSelectProject(result.lastImportedProjectId);
      onClearLocalCompare(result.remainingItems);
      if (result.importedCount > 0) {
        setImportSuccessMsg(`Berhasil mengimpor ${result.importedCount} lokasi tersimpan dari browser ke proyek akunmu.`);
      } else if (!result.hitCap) {
        setImportSuccessMsg("Semua lokasi perbandingan sudah tersimpan di proyek akunmu.");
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

  const handleLocationUpdated = (projectId: string, updatedLoc: ProjectLocationResponse) => {
    onProjectsChange(
      projects.map((p) =>
        p.id === projectId ? { ...p, locations: p.locations.map((l) => (l.id === updatedLoc.id ? updatedLoc : l)) } : p
      )
    );
  };

  const handleLocationDeleted = (projectId: string, locId: string) => {
    onProjectsChange(
      projects.map((p) => {
        if (p.id !== projectId) return p;
        const nextLocs = p.locations.filter((l) => l.id !== locId);
        return { ...p, location_count: nextLocs.length, locations: nextLocs };
      })
    );
  };

  const userInitial = (user?.full_name || user?.email || "A").slice(0, 1).toUpperCase();

  return (
    <div className="min-h-dvh bg-canvas text-fg">
      <header className="sticky top-0 z-30 border-b border-line bg-surface">
        <div className="flex h-14 items-center justify-between gap-2 px-4 lg:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <button type="button" onClick={onGoHome} className="inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap text-left transition hover:opacity-85">
              <svg viewBox="0 0 24 24" className="h-[22px] w-[22px] shrink-0" aria-hidden="true">
                <polygon points="12,1.5 21.5,7 21.5,17 12,22.5 2.5,17 2.5,7" className="fill-brand" />
                <polygon points="12,6.5 17,9.4 17,14.6 12,17.5 7,14.6 7,9.4" className="fill-surface" opacity="0.92" />
                <circle cx="12" cy="12" r="2.2" className="fill-accent" />
              </svg>
              <span className="font-display text-lg font-extrabold tracking-tight text-fg">{BRAND.name}</span>
              <span className="hidden h-3.5 w-px bg-line sm:inline-block" aria-hidden="true" />
              <span className="hidden text-xs font-medium text-fg-muted sm:inline">{BRAND.city}</span>
            </button>

            <nav aria-label="Navigasi ruang kerja" className="ml-1 hidden items-center gap-1 md:flex">
              <button type="button" onClick={() => onOpenWorkspace()} className="inline-flex min-h-[44px] items-center rounded-[10px] px-2.5 text-[13px] font-semibold text-fg-secondary whitespace-nowrap transition hover:bg-elevated hover:text-fg">
                Peta Lokasi
              </button>
              <button type="button" aria-current="page" className="relative inline-flex min-h-[44px] items-center gap-1.5 px-2.5 text-[13px] font-semibold text-brand whitespace-nowrap">
                <span>Proyek &amp; Radar</span>
                {user && unreadAlerts > 0 && (
                  <span className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-status-danger-soft px-1.5 py-0.5 text-xs font-bold leading-none text-status-danger tabular-nums">
                    {unreadAlerts > 99 ? "99+" : unreadAlerts}
                  </span>
                )}
                <span aria-hidden="true" className="absolute bottom-0 left-2.5 right-2.5 h-[2px] bg-brand" />
              </button>
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {onOpenBenchmarks && (
              <button type="button" onClick={onOpenBenchmarks} aria-label="Sumber Data" className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-[10px] px-2 text-[13px] font-semibold text-fg-secondary transition hover:bg-elevated hover:text-fg lg:px-2.5">
                <Info className="h-4 w-4 text-brand" aria-hidden="true" />
                <span className="hidden lg:inline">Sumber Data</span>
              </button>
            )}
            {user && onAlertRead && onJumpToMonitor && (
              <AlertsBell alerts={alerts} loading={loadingAlerts} error={alertsError} onRefresh={onRefreshAlerts} onAlertRead={onAlertRead} onJumpToMonitor={onJumpToMonitor} />
            )}
            <button type="button" onClick={onToggleTheme} aria-label="Ganti tema tampilan" title={theme === "light" ? "Aktifkan mode gelap" : "Aktifkan mode terang"} className="inline-flex h-11 w-11 items-center justify-center rounded-[10px] border border-line bg-surface text-fg-secondary transition hover:bg-elevated hover:text-fg">
              {theme === "light" ? <Moon className="h-4 w-4" aria-hidden="true" /> : <Sun className="h-4 w-4" aria-hidden="true" />}
            </button>
            {user ? (
              <div ref={accountRef} className="relative">
                <button type="button" onClick={() => setAccountOpen((o) => !o)} aria-expanded={accountOpen} aria-haspopup="menu" className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] border border-line bg-surface px-2.5 text-[13px] font-semibold text-fg transition hover:bg-elevated">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-soft text-xs font-bold text-brand">{userInitial}</span>
                  <span className="hidden max-w-[112px] truncate sm:inline">{user.full_name || "Akun"}</span>
                  <ChevronDown className="h-3.5 w-3.5 text-fg-muted" aria-hidden="true" />
                </button>
                {accountOpen && (
                  <div role="menu" className="absolute right-0 z-50 mt-1.5 w-56 overflow-hidden rounded-[12px] border border-line bg-surface shadow-lg">
                    <div className="border-b border-line px-3.5 py-2.5">
                      <div className="truncate text-[13px] font-semibold text-fg">{user.full_name || "Pengguna LokaPas"}</div>
                      <div className="truncate text-xs text-fg-muted">{user.email}</div>
                    </div>
                    <button type="button" role="menuitem" onClick={() => { setAccountOpen(false); onLogout(); }} className="flex min-h-[44px] w-full items-center gap-2 px-3.5 text-[13px] font-semibold text-status-danger transition hover:bg-status-danger-soft">
                      <LogOut className="h-4 w-4" aria-hidden="true" />
                      <span>Keluar dari Akun</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button type="button" onClick={onOpenAuth} className="inline-flex min-h-[44px] items-center rounded-[10px] bg-brand px-3.5 text-[13px] font-semibold text-brand-fg transition hover:bg-brand-hover sm:px-4">
                Masuk
              </button>
            )}
          </div>
        </div>

        {/* Mobile/compact navigation bar to prevent header overflow at 375px */}
        <nav aria-label="Navigasi ruang kerja mobile" className="grid grid-cols-2 border-t border-line md:hidden">
          <button type="button" onClick={() => onOpenWorkspace()} className="inline-flex min-h-[44px] items-center justify-center text-[13px] font-semibold text-fg-secondary transition hover:bg-elevated hover:text-fg">
            Peta Lokasi
          </button>
          <button type="button" aria-current="page" className="relative inline-flex min-h-[44px] items-center justify-center gap-1.5 text-[13px] font-semibold text-brand">
            <span>Proyek &amp; Radar</span>
            {user && unreadAlerts > 0 && (
              <span className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-status-danger-soft px-1.5 py-0.5 text-xs font-bold leading-none text-status-danger tabular-nums">
                {unreadAlerts > 99 ? "99+" : unreadAlerts}
              </span>
            )}
            <span aria-hidden="true" className="absolute bottom-0 left-4 right-4 h-[2px] bg-brand" />
          </button>
        </nav>
      </header>

      <main className="mx-auto max-w-[1180px] space-y-5 px-4 py-6 lg:px-6 lg:py-7">
        {jumpError && (
          <div role="alert" className="flex items-center justify-between gap-2 rounded-[12px] border border-status-danger bg-status-danger-soft px-4 py-3 text-[13px] text-status-danger">
            <div className="flex min-w-0 items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="break-words">{jumpError}</span>
            </div>
            {onDismissJumpError && (
              <button type="button" onClick={onDismissJumpError} className="inline-flex min-h-[44px] shrink-0 items-center px-2 font-semibold underline">
                Tutup
              </button>
            )}
          </div>
        )}

        {authChecking ? (
          <div className="flex items-center justify-center gap-2 py-20 text-[13px] text-fg-secondary">
            <Loader2 className="h-4 w-4 animate-spin text-brand" aria-hidden="true" />
            <span>Memeriksa sesi akun...</span>
          </div>
        ) : !user ? (
          <ProjectsAuthGate onOpenAuth={onOpenAuth} onExploreMap={() => onOpenWorkspace()} />
        ) : (
          <>
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 className="font-display text-2xl font-extrabold tracking-tight text-fg sm:text-[28px]">
                  Proyek Survei &amp; Radar Cabang
                </h1>
                <p className="mt-1 text-[13px] text-fg-secondary">
                  Kelola kandidat sewa di {BRAND.city} dan pantau pergerakan kompetitor baru di sekitar cabang aktif.
                </p>
              </div>
              <button type="button" onClick={() => { setActiveTab("survey"); setShowNewForm((v) => !v); }} className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] bg-brand px-4 text-[13px] font-semibold text-brand-fg transition hover:bg-brand-hover">
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Proyek Baru</span>
              </button>
            </div>

            {projectsError && (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-status-danger bg-status-danger-soft px-4 py-3 text-[13px] text-status-danger">
                <div className="flex min-w-0 items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Gagal memuat proyek: {projectsError}</span>
                </div>
                <button type="button" onClick={() => void onRefreshProjects()} className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[10px] border border-status-danger bg-surface px-3.5 text-xs font-semibold text-status-danger transition hover:bg-elevated">
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Coba Lagi</span>
                </button>
              </div>
            )}

            <div role="tablist" aria-label="Bagian Proyek dan Radar" className="flex gap-5 border-b border-line">
              <button type="button" role="tab" aria-selected={activeTab === "survey"} onClick={() => setActiveTab("survey")} className={`relative inline-flex min-h-[44px] items-center gap-1.5 pb-2 text-[13px] font-semibold whitespace-nowrap transition ${activeTab === "survey" ? "text-brand" : "text-fg-secondary hover:text-fg"}`}>
                <span>Survei Pra-Sewa ({totalCandidates})</span>
                {activeTab === "survey" && <span aria-hidden="true" className="absolute bottom-0 left-0 right-0 h-[2px] bg-brand" />}
              </button>
              <button type="button" role="tab" aria-selected={activeTab === "radar"} onClick={() => setActiveTab("radar")} className={`relative inline-flex min-h-[44px] items-center gap-1.5 pb-2 text-[13px] font-semibold whitespace-nowrap transition ${activeTab === "radar" ? "text-brand" : "text-fg-secondary hover:text-fg"}`}>
                <span>Radar Cabang ({branches.length})</span>
                {activeTab === "radar" && <span aria-hidden="true" className="absolute bottom-0 left-0 right-0 h-[2px] bg-brand" />}
              </button>
            </div>

            {activeTab === "survey" ? (
              <div className="grid items-start gap-6 lg:grid-cols-[260px_1fr]">
                <ProjectSidebarList
                  projects={projects}
                  activeProjectId={activeProject?.id ?? null}
                  loading={loadingProjects}
                  hasError={Boolean(projectsError)}
                  showNewForm={showNewForm}
                  newName={newName}
                  newCategory={newCategory}
                  newNotes={newNotes}
                  creating={creating}
                  onSelectProject={(id) => { onSelectProject(id); setStatusFilter("all"); setEditingLocId(null); }}
                  onNewNameChange={setNewName}
                  onNewCategoryChange={setNewCategory}
                  onNewNotesChange={setNewNotes}
                  onCreateSubmit={handleCreateProject}
                  onCancelNewForm={() => setShowNewForm(false)}
                />

                <section className="min-w-0 space-y-4">
                  {!importDismissed && (
                    <LocalCompareImportBanner items={localCompareItems} importing={importingLocal} onImport={() => void handleImportLocal()} onDismiss={() => setImportDismissed(true)} />
                  )}
                  {importSuccessMsg && (
                    <div role="status" className="flex items-center justify-between gap-2 rounded-[12px] border border-line bg-status-safe-soft px-4 py-3 text-[13px] text-status-safe">
                      <span>{importSuccessMsg}</span>
                      <button type="button" onClick={() => setImportSuccessMsg(null)} className="inline-flex min-h-[44px] items-center font-semibold underline">Tutup</button>
                    </div>
                  )}
                  {actionError && (
                    <div role="alert" className="flex items-center gap-2 rounded-[12px] border border-status-danger bg-status-danger-soft px-4 py-3 text-[13px] text-status-danger">
                      <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{actionError}</span>
                    </div>
                  )}

                  {activeProject ? (
                    <>
                      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h2 className="font-display text-xl font-bold text-fg">{activeProject.name}</h2>
                            <span className="rounded-full bg-brand-soft px-2.5 py-0.5 text-xs font-semibold text-brand">{CATEGORY_UI[activeProject.category].label}</span>
                          </div>
                          <p className="text-[13px] text-fg-secondary">
                            {activeProject.notes || "Klik baris kandidat untuk mengubah harga sewa, status survei, atau catatan lapangan."}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button type="button" onClick={() => onOpenWorkspace({ category: activeProject.category })} className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-line bg-surface px-3.5 text-[13px] font-semibold text-fg transition hover:bg-elevated">
                            <Plus className="h-4 w-4 text-brand" aria-hidden="true" />
                            <span>Tambah dari Peta</span>
                          </button>
                          {confirmDeleteProjId === activeProject.id ? (
                            <div className="flex items-center gap-1.5">
                              <button type="button" disabled={deletingProject} onClick={() => void handleDeleteProject(activeProject.id)} className="inline-flex min-h-[44px] items-center rounded-[10px] bg-status-danger-soft px-3.5 text-[13px] font-semibold text-status-danger disabled:opacity-50">
                                {deletingProject ? "Menghapus..." : "Konfirmasi Hapus"}
                              </button>
                              <button type="button" onClick={() => setConfirmDeleteProjId(null)} className="inline-flex min-h-[44px] items-center rounded-[10px] border border-line bg-surface px-3 text-[13px] font-semibold text-fg-secondary">
                                Batal
                              </button>
                            </div>
                          ) : (
                            <button type="button" onClick={() => setConfirmDeleteProjId(activeProject.id)} className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] px-3 text-[13px] font-semibold text-status-danger transition hover:bg-status-danger-soft">
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                              <span>Hapus</span>
                            </button>
                          )}
                        </div>
                      </div>

                      <CandidateTable
                        locations={activeProject.locations}
                        statusFilter={statusFilter}
                        onStatusFilterChange={setStatusFilter}
                        onSelectLocation={(loc) => setEditingLocId(loc.id)}
                        onAddFromMap={() => onOpenWorkspace({ category: activeProject.category })}
                      />
                    </>
                  ) : projectsError ? null : (
                    <div className="rounded-[14px] border border-dashed border-line bg-surface px-6 py-10 text-center">
                      <p className="text-[13px] text-fg-secondary">
                        Belum ada proyek survei. Buat proyek pertamamu untuk mulai mencatat kandidat sewa di {BRAND.city}.
                      </p>
                      <button type="button" onClick={() => setShowNewForm(true)} className="mt-4 inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] bg-brand px-4 text-[13px] font-semibold text-brand-fg transition hover:bg-brand-hover">
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        <span>Buat Proyek Pertama</span>
                      </button>
                    </div>
                  )}
                </section>
              </div>
            ) : (
              <RadarPortfolioTab
                projects={projects}
                monitors={monitors}
                alerts={alerts}
                selectedMonitorId={selectedMonitorId}
                onSelectMonitorId={setSelectedMonitorId}
                onJumpToMap={(h3Id, cat) => onOpenWorkspace({ category: cat, h3Id })}
                onMonitorUpdated={onMonitorUpdated}
                onGoToSurveyTab={() => setActiveTab("survey")}
              />
            )}
          </>
        )}
      </main>

      {activeProject && editingLocation && (
        <CandidateEditorSheet
          projectId={activeProject.id}
          category={activeProject.category}
          location={editingLocation}
          onClose={() => setEditingLocId(null)}
          onUpdated={(updated) => handleLocationUpdated(activeProject.id, updated)}
          onDeleted={(locId) => handleLocationDeleted(activeProject.id, locId)}
          onJumpToMap={(h3Id, cat) => onOpenWorkspace({ category: cat, h3Id })}
          onOpenRadar={(monitorId) => { setEditingLocId(null); setSelectedMonitorId(monitorId); setActiveTab("radar"); }}
        />
      )}
    </div>
  );
}
