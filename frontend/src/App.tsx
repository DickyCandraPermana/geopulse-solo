import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle } from "lucide-react";
import { AuthModal } from "./components/AuthModal";
import { BenchmarkModal } from "./components/BenchmarkModal";
import { CompareModal } from "./components/CompareModal";
import { InspectorDrawer } from "./components/InspectorDrawer";
import { LandingPage } from "./components/LandingPage";
import { ProjectsView } from "./components/ProjectsView";
import { SoloHexMap } from "./components/SoloHexMap";
import { TopControlBar } from "./components/TopControlBar";
import { ToastBanner } from "./components/ui/ToastBanner";
import { CATEGORY_UI } from "./config/brand";
import { ENABLED_CATEGORIES } from "./config/categories";
import {
  fetchBoundary,
  fetchCategories,
  fetchHexgrid,
  fetchOfficialRoads,
  findCounterfactual,
  inspectCell,
} from "./lib/api";
import { logoutSession, refreshSession, verifyMagicLink } from "./lib/auth";
import {
  fetchAlerts,
  fetchMonitorRadar,
  fetchMonitors,
  isMonitoringAbortError,
  markAlertReadInList,
  resolveAlertMapTarget,
} from "./lib/monitors";
import {
  appendLocationToProjectInList,
  fetchProjects,
  saveLocationToCategoryProject,
  upsertProjectInList,
} from "./lib/projects";
import {
  buildWorkspaceUrl,
  parseRouteState,
  type AppView,
} from "./lib/routes";
import type {
  CategoryMetrics,
  CategoryType,
  CounterfactualResponse,
  HexCellSummary,
  InspectResponse,
  MonitorResponse,
  ProjectResponse,
  RadarAlertResponse,
  RiskFilterType,
  SearchResultItem,
  ShiftArrival,
  UserResponse,
} from "./types/geopulse";

const COMPARE_STORAGE_KEY = "lokapas-compare-v1";
const RETURN_TO_STORAGE_KEY = "lokapas-return-to";

function getInitialTheme(): "light" | "dark" {
  try {
    return localStorage.getItem("lokapas-theme") === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

function getInitialSaved(): InspectResponse[] {
  try {
    const raw = localStorage.getItem(COMPARE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 3) : [];
  } catch {
    return [];
  }
}

function saveReturnTo(path: string): void {
  if (!path.startsWith("/") || path.startsWith("/auth/magic-link")) return;
  try {
    sessionStorage.setItem(RETURN_TO_STORAGE_KEY, path);
  } catch {
    /* ignore storage restriction */
  }
}

function consumeReturnTo(): string | null {
  try {
    const value = sessionStorage.getItem(RETURN_TO_STORAGE_KEY);
    sessionStorage.removeItem(RETURN_TO_STORAGE_KEY);
    if (value && value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/auth/magic-link")) {
      return value;
    }
    return null;
  } catch {
    return null;
  }
}

type PendingAuthAction =
  | { type: "open_projects" }
  | { type: "save_project"; item: InspectResponse; targetProjectId?: string }
  | null;

interface ToastState {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function App() {
  const initialRoute = useRef(
    parseRouteState(window.location.pathname, window.location.search)
  );
  const [view, setView] = useState<AppView>(initialRoute.current.view);
  const [theme, setTheme] = useState<"light" | "dark">(getInitialTheme);
  const [categories, setCategories] = useState<CategoryMetrics[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<CategoryType>(
    ENABLED_CATEGORIES.includes(initialRoute.current.category)
      ? initialRoute.current.category
      : ENABLED_CATEGORIES[0]
  );
  const [riskFilter, setRiskFilter] = useState<RiskFilterType>("all");
  const [cells, setCells] = useState<HexCellSummary[]>([]);
  const [totalCellCount, setTotalCellCount] = useState<number>(0);
  const [loadingCells, setLoadingCells] = useState(false);
  const [cellsError, setCellsError] = useState<string | null>(null);
  const [cellsRetryTick, setCellsRetryTick] = useState(0);

  const [boundaryGeoJson, setBoundaryGeoJson] = useState<Record<string, unknown> | null>(null);
  const [roadsGeoJson, setRoadsGeoJson] = useState<Record<string, unknown> | null>(null);

  const [extruded, setExtruded] = useState(true);
  const [showPois, setShowPois] = useState(true);
  const [showBenchmarks, setShowBenchmarks] = useState(false);
  const [showCompare, setShowCompare] = useState(false);

  const [user, setUser] = useState<UserResponse | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authContextMsg, setAuthContextMsg] = useState<string | null>(null);
  const [initialMagicToken, setInitialMagicToken] = useState<string | null>(
    initialRoute.current.magicToken
  );

  const [projects, setProjects] = useState<ProjectResponse[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [savingToProject, setSavingToProject] = useState(false);
  const pendingAuthActionRef = useRef<PendingAuthAction>(null);

  const [monitors, setMonitors] = useState<MonitorResponse[]>([]);
  const [alerts, setAlerts] = useState<RadarAlertResponse[]>([]);
  const [loadingAlerts, setLoadingAlerts] = useState(false);
  const [alertsError, setAlertsError] = useState<string | null>(null);

  const [savedLocations, setSavedLocations] = useState<InspectResponse[]>(getInitialSaved);
  const [selectedCellId, setSelectedCellId] = useState<string | null>(initialRoute.current.h3Id);
  const [pendingSelectId, setPendingSelectId] = useState<string | null>(
    initialRoute.current.h3Id
  );
  const [inspection, setInspection] = useState<InspectResponse | null>(null);
  const [loadingInspect, setLoadingInspect] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);

  const [counterfactual, setCounterfactual] = useState<CounterfactualResponse | null>(null);
  const [loadingCounterfactual, setLoadingCounterfactual] = useState(false);
  const [arrivedFromShift, setArrivedFromShift] = useState<ShiftArrival | null>(null);

  const [focusTarget, setFocusTarget] = useState<{ lat: number; lon: number; ts: number } | null>(
    null
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const inspectAbortRef = useRef<AbortController | null>(null);
  const monitoringAbortRef = useRef<AbortController | null>(null);
  const monitoringSeqRef = useRef(0);
  const sessionEpochRef = useRef(0);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    try {
      localStorage.setItem("lokapas-theme", theme);
    } catch {
      /* ignore storage restriction */
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(COMPARE_STORAGE_KEY, JSON.stringify(savedLocations));
    } catch {
      /* ignore storage restriction */
    }
  }, [savedLocations]);

  const syncWorkspaceUrl = useCallback((cat: CategoryType, h3Id?: string | null) => {
    if (window.location.pathname.startsWith("/cek-lokasi")) {
      window.history.replaceState(null, "", buildWorkspaceUrl(cat, h3Id));
    }
  }, []);

  const resetInspectionState = useCallback(() => {
    inspectAbortRef.current?.abort();
    setSelectedCellId(null);
    setInspection(null);
    setInspectError(null);
    setCounterfactual(null);
    setArrivedFromShift(null);
    syncWorkspaceUrl(selectedCategory, null);
  }, [selectedCategory, syncWorkspaceUrl]);

  useEffect(() => {
    const onPopState = () => {
      const next = parseRouteState(
        window.location.pathname,
        window.location.search
      );
      setView(next.view);
      setSelectedCategory(
        ENABLED_CATEGORIES.includes(next.category)
          ? next.category
          : ENABLED_CATEGORIES[0]
      );
      setPendingSelectId(next.h3Id);
      if (!next.h3Id) {
        inspectAbortRef.current?.abort();
        setSelectedCellId(null);
        setInspection(null);
        setInspectError(null);
        setCounterfactual(null);
        setArrivedFromShift(null);
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    fetchCategories()
      .then((list) =>
        setCategories(
          list.filter((item) => ENABLED_CATEGORIES.includes(item.category))
        )
      )
      .catch((err) => setErrorMsg(String(err)));
    fetchBoundary()
      .then((res) => setBoundaryGeoJson(res.geojson))
      .catch(() => {
        /* non-fatal if boundary outline unavailable */
      });
    fetchOfficialRoads("all")
      .then((res) => setRoadsGeoJson(res.geojson))
      .catch(() => {
        /* non-fatal if road corridors unavailable */
      });
  }, []);

  const refreshProjectsList = useCallback(async (): Promise<ProjectResponse[]> => {
    setLoadingProjects(true);
    setProjectsError(null);
    try {
      const list = await fetchProjects();
      setProjects(list);
      setActiveProjectId((prev) =>
        prev && list.some((p) => p.id === prev) ? prev : list[0]?.id ?? null
      );
      return list;
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Daftar proyek belum berhasil dimuat dari server.";
      setProjectsError(message);
      return [];
    } finally {
      setLoadingProjects(false);
    }
  }, []);

  const refreshMonitoringState = useCallback(async () => {
    monitoringAbortRef.current?.abort();
    const ctrl = new AbortController();
    monitoringAbortRef.current = ctrl;
    const seq = ++monitoringSeqRef.current;

    setLoadingAlerts(true);
    setAlertsError(null);
    try {
      const [monitorList, alertList] = await Promise.all([
        fetchMonitors(true, ctrl.signal),
        fetchAlerts(false, ctrl.signal),
      ]);
      if (ctrl.signal.aborted || seq !== monitoringSeqRef.current) return;
      setMonitors(monitorList);
      setAlerts(alertList);
    } catch (err) {
      if (
        isMonitoringAbortError(err) ||
        ctrl.signal.aborted ||
        seq !== monitoringSeqRef.current
      ) {
        return;
      }
      setAlertsError(err instanceof Error ? err.message : String(err));
    } finally {
      if (
        monitoringAbortRef.current === ctrl &&
        seq === monitoringSeqRef.current
      ) {
        setLoadingAlerts(false);
      }
    }
  }, []);

  useEffect(() => {
    let active = true;
    const magicToken = initialRoute.current.magicToken;

    const bootstrapSession = async () => {
      if (magicToken) {
        try {
          const auth = await verifyMagicLink(magicToken);
          if (!active) return;
          setUser(auth.user);
          setInitialMagicToken(null);
          await Promise.all([refreshProjectsList(), refreshMonitoringState()]);
          const savedPath = consumeReturnTo();
          if (savedPath) {
            const url = new URL(savedPath, window.location.origin);
            const targetRoute = parseRouteState(url.pathname, url.search);
            window.history.replaceState(null, "", `${url.pathname}${url.search}`);
            if (ENABLED_CATEGORIES.includes(targetRoute.category)) {
              setSelectedCategory(targetRoute.category);
            }
            if (targetRoute.h3Id) {
              setPendingSelectId(targetRoute.h3Id);
            }
            setView(targetRoute.view);
          } else {
            window.history.replaceState(null, "", "/proyek");
            setView("projects");
          }
          return;
        } catch {
          if (!active) return;
          setShowAuthModal(true);
          setAuthChecking(false);
          return;
        }
      }

      const session = await refreshSession();
      if (!active) return;
      if (session) {
        setUser(session.user);
        await Promise.all([refreshProjectsList(), refreshMonitoringState()]);
      }
      setAuthChecking(false);
    };

    void bootstrapSession().finally(() => {
      if (active) setAuthChecking(false);
    });

    return () => {
      active = false;
      monitoringAbortRef.current?.abort();
    };
  }, [refreshProjectsList, refreshMonitoringState]);

  useEffect(() => {
    if (view !== "workspace") return;
    const ctrl = new AbortController();
    setLoadingCells(true);
    setCellsError(null);

    fetchHexgrid(selectedCategory, riskFilter, ctrl.signal)
      .then((res) => {
        if (ctrl.signal.aborted) return;
        setCells(res.cells);
        if (riskFilter === "all") {
          setTotalCellCount(res.cells.length);
        }
      })
      .catch((err) => {
        if (!isMonitoringAbortError(err) && !ctrl.signal.aborted) {
          setCellsError(
            err instanceof Error
              ? err.message
              : "Data peta belum berhasil dimuat dari server."
          );
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) {
          setLoadingCells(false);
        }
      });

    return () => ctrl.abort();
  }, [view, selectedCategory, riskFilter, cellsRetryTick]);

  const handleSelectCell = useCallback(
    async (
      h3Id: string,
      shouldFly = false,
      categoryOverride?: CategoryType,
      shiftMeta: ShiftArrival | null = null
    ) => {
      const cat = categoryOverride ?? selectedCategory;
      inspectAbortRef.current?.abort();
      const ctrl = new AbortController();
      inspectAbortRef.current = ctrl;

      setSelectedCellId(h3Id);
      setCounterfactual(null);
      setArrivedFromShift(shiftMeta);
      setLoadingInspect(true);
      setInspectError(null);
      setErrorMsg(null);
      syncWorkspaceUrl(cat, h3Id);
      try {
        const res = await inspectCell(h3Id, cat, ctrl.signal);
        if (ctrl.signal.aborted) return;
        setInspection(res);
        if (shouldFly) {
          setFocusTarget({ lat: res.lat, lon: res.lon, ts: Date.now() });
        }
      } catch (err) {
        if (!isMonitoringAbortError(err) && !ctrl.signal.aborted) {
          setInspectError(
            err instanceof Error
              ? err.message
              : "Detail lokasi belum berhasil dimuat."
          );
        }
      } finally {
        if (inspectAbortRef.current === ctrl) {
          setLoadingInspect(false);
        }
      }
    },
    [selectedCategory, syncWorkspaceUrl]
  );

  const handleRetryInspect = useCallback(() => {
    if (!selectedCellId) return;
    void handleSelectCell(selectedCellId, false, selectedCategory, arrivedFromShift);
  }, [selectedCellId, selectedCategory, arrivedFromShift, handleSelectCell]);

  // Auto-inspect cell when navigated with ?h3=...
  useEffect(() => {
    if (view === "workspace" && pendingSelectId) {
      const targetId = pendingSelectId;
      setPendingSelectId(null);
      void handleSelectCell(targetId, true, selectedCategory);
    }
  }, [view, pendingSelectId, selectedCategory, handleSelectCell]);

  const navigateToWorkspace = useCallback(
    (opts?: { category?: CategoryType; h3Id?: string }) => {
      const nextCat = opts?.category ?? selectedCategory;
      window.history.pushState(null, "", buildWorkspaceUrl(nextCat, opts?.h3Id));
      if (!opts?.h3Id) {
        inspectAbortRef.current?.abort();
        setSelectedCellId(null);
        setInspection(null);
        setInspectError(null);
        setCounterfactual(null);
        setArrivedFromShift(null);
      }
      setSelectedCategory(nextCat);
      setPendingSelectId(opts?.h3Id ?? null);
      setView("workspace");
    },
    [selectedCategory]
  );

  const navigateToLanding = useCallback(() => {
    window.history.pushState(null, "", "/");
    setView("landing");
  }, []);

  const navigateToProjects = useCallback(() => {
    window.history.pushState(null, "", "/proyek");
    setView("projects");
  }, []);

  const openAuthModalWithReturnTo = useCallback(
    (message: string | null, returnToPath?: string) => {
      saveReturnTo(returnToPath ?? `${window.location.pathname}${window.location.search}`);
      setAuthContextMsg(message);
      setShowAuthModal(true);
    },
    []
  );

  const performSaveToProject = useCallback(
    async (
      item: InspectResponse,
      currentProjects: ProjectResponse[],
      targetProjectId?: string
    ) => {
      setSavingToProject(true);
      setErrorMsg(null);
      try {
        const { project, addedLocation } = await saveLocationToCategoryProject({
          item,
          projects: currentProjects,
          activeProjectId,
          targetProjectId,
          defaultProjectName: `Survei ${CATEGORY_UI[item.category].label}`,
          onProjectEnsured: (ensured, wasCreated) => {
            if (wasCreated) {
              setProjects((prev) => upsertProjectInList(prev, ensured));
            }
            setActiveProjectId(ensured.id);
          },
        });
        if (addedLocation) {
          setProjects((prev) =>
            appendLocationToProjectInList(prev, project.id, addedLocation)
          );
          setToast({
            message: `${item.zone_name} disimpan ke proyek "${project.name}".`,
          });
        } else {
          setToast({
            message: `${item.zone_name} sudah ada di proyek "${project.name}".`,
          });
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setSavingToProject(false);
      }
    },
    [activeProjectId]
  );

  const handleSaveToProject = useCallback(
    (item: InspectResponse, targetProjectId?: string) => {
      if (!user) {
        pendingAuthActionRef.current = {
          type: "save_project",
          item,
          targetProjectId,
        };
        openAuthModalWithReturnTo(
          "Masuk terlebih dahulu untuk menyimpan lokasi ini ke proyek surveimu.",
          buildWorkspaceUrl(item.category, item.h3_id)
        );
        return;
      }
      void performSaveToProject(item, projects, targetProjectId);
    },
    [user, projects, performSaveToProject, openAuthModalWithReturnTo]
  );

  const handleOpenProjects = useCallback(() => {
    if (!user) {
      pendingAuthActionRef.current = { type: "open_projects" };
      openAuthModalWithReturnTo(
        "Masuk untuk membuka daftar proyek survei dan catatan harga sewa.",
        "/proyek"
      );
      return;
    }
    navigateToProjects();
  }, [user, navigateToProjects, openAuthModalWithReturnTo]);

  const handleAuthenticated = useCallback(
    async (authedUser: UserResponse) => {
      sessionEpochRef.current += 1;
      const pending = pendingAuthActionRef.current;
      pendingAuthActionRef.current = null;
      consumeReturnTo();
      setUser(authedUser);
      setInitialMagicToken(null);
      const [list] = await Promise.all([
        refreshProjectsList(),
        refreshMonitoringState(),
      ]);
      if (pending?.type === "open_projects") {
        navigateToProjects();
      } else if (pending?.type === "save_project") {
        await performSaveToProject(pending.item, list, pending.targetProjectId);
      }
    },
    [
      refreshProjectsList,
      refreshMonitoringState,
      navigateToProjects,
      performSaveToProject,
    ]
  );

  const handleCloseAuthModal = useCallback(() => {
    pendingAuthActionRef.current = null;
    setShowAuthModal(false);
  }, []);

  const handleLogout = useCallback(async () => {
    sessionEpochRef.current += 1;
    monitoringSeqRef.current += 1;
    monitoringAbortRef.current?.abort();
    monitoringAbortRef.current = null;
    setLoadingAlerts(false);
    await logoutSession();
    setUser(null);
    setProjects([]);
    setProjectsError(null);
    setActiveProjectId(null);
    setMonitors([]);
    setAlerts([]);
    setAlertsError(null);
    setErrorMsg(null);
    setToast({ message: "Kamu telah keluar. Bandingkan Cepat tetap aktif." });
  }, []);

  const handleAlertRead = useCallback((updatedAlert: RadarAlertResponse) => {
    monitoringSeqRef.current += 1;
    monitoringAbortRef.current?.abort();
    monitoringAbortRef.current = null;
    setLoadingAlerts(false);
    setAlerts((prev) => markAlertReadInList(prev, updatedAlert));
  }, []);

  const handleJumpToMonitor = useCallback(
    async (alert: RadarAlertResponse) => {
      const epoch = sessionEpochRef.current;
      setErrorMsg(null);
      let target = resolveAlertMapTarget(alert, monitors);
      if (!target) {
        try {
          const radar = await fetchMonitorRadar(alert.monitored_location_id);
          if (epoch !== sessionEpochRef.current) return;
          target = {
            h3Id: radar.monitor.h3_id,
            category: radar.monitor.category,
          };
          setMonitors((prev) =>
            prev.some((m) => m.id === radar.monitor.id) ? prev : [radar.monitor, ...prev]
          );
        } catch (err) {
          if (isMonitoringAbortError(err) || epoch !== sessionEpochRef.current) return;
          setErrorMsg(err instanceof Error ? err.message : String(err));
          return;
        }
      }
      if (epoch !== sessionEpochRef.current) return;
      setRiskFilter("all");
      navigateToWorkspace({ category: target.category, h3Id: target.h3Id });
    },
    [monitors, navigateToWorkspace]
  );

  const handleMonitorUpdated = useCallback((updated: MonitorResponse) => {
    setMonitors((prev) =>
      prev.some((m) => m.id === updated.id)
        ? prev.map((m) => (m.id === updated.id ? updated : m))
        : [updated, ...prev]
    );
  }, []);

  const handleRunCounterfactual = useCallback(async () => {
    if (!selectedCellId) return;
    setLoadingCounterfactual(true);
    setErrorMsg(null);
    try {
      const cf = await findCounterfactual(selectedCellId, selectedCategory, 1000);
      setCounterfactual(cf);
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setLoadingCounterfactual(false);
    }
  }, [selectedCellId, selectedCategory]);

  const handleDemoHighestRisk = useCallback(async () => {
    if (cells.length === 0) return;
    const saturated = [...cells].sort((a, b) => b.cannibalization_risk - a.cannibalization_risk)[0];
    await handleSelectCell(saturated.h3_id, true);
  }, [cells, handleSelectCell]);

  const handleDemoBestOpportunity = useCallback(async () => {
    if (cells.length === 0) return;
    const comfortable = cells.filter((c) => c.cannibalization_risk < 45);
    const pool = comfortable.length > 0 ? comfortable : cells;
    const best = [...pool].sort((a, b) => b.net_feasibility - a.net_feasibility)[0];
    await handleSelectCell(best.h3_id, true);
  }, [cells, handleSelectCell]);

  const handleToggleSaveCompare = useCallback((item: InspectResponse) => {
    setSavedLocations((prev) => {
      const exists = prev.some(
        (s) => s.h3_id === item.h3_id && s.category === item.category
      );
      if (exists) {
        return prev.filter((s) => !(s.h3_id === item.h3_id && s.category === item.category));
      }
      if (prev.length >= 3) return prev;
      return [...prev, item];
    });
  }, []);

  const handleClearCompareWithUndo = useCallback(() => {
    setSavedLocations((prev) => {
      if (prev.length === 0) return prev;
      const snapshot = [...prev];
      setToast({
        message: `${snapshot.length} kandidat perbandingan dikosongkan.`,
        actionLabel: "Urungkan",
        onAction: () => setSavedLocations(snapshot),
      });
      return [];
    });
  }, []);

  const handleSelectSearchResult = useCallback(
    (item: SearchResultItem) => {
      void handleSelectCell(item.h3_id, true);
    },
    [handleSelectCell]
  );

  const isCurrentSaved = Boolean(
    inspection &&
      savedLocations.some(
        (s) => s.h3_id === inspection.h3_id && s.category === inspection.category
      )
  );

  const fallbackTotalCount =
    totalCellCount > 0
      ? totalCellCount
      : categories.find((c) => c.category === selectedCategory)?.n_cells ?? cells.length;

  return (
    <>
      {view === "landing" ? (
        <LandingPage
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
          categories={categories}
          onOpenWorkspace={navigateToWorkspace}
          onOpenDataModal={() => setShowBenchmarks(true)}
          user={user}
          projectCount={projects.length}
          onOpenProjects={handleOpenProjects}
          onOpenAuth={() => openAuthModalWithReturnTo(null)}
        />
      ) : view === "projects" ? (
        <ProjectsView
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
          user={user}
          authChecking={authChecking}
          projects={projects}
          loadingProjects={loadingProjects}
          projectsError={projectsError}
          monitors={monitors}
          onOpenBenchmarks={() => setShowBenchmarks(true)}
          activeProjectId={activeProjectId}
          onSelectProject={setActiveProjectId}
          onProjectsChange={setProjects}
          onRefreshProjects={async () => {
            await refreshProjectsList();
          }}
          localCompareItems={savedLocations}
          onClearLocalCompare={(remaining) => setSavedLocations(remaining ?? [])}
          onOpenAuth={() => openAuthModalWithReturnTo(null, "/proyek")}
          onLogout={handleLogout}
          onGoHome={navigateToLanding}
          onOpenWorkspace={navigateToWorkspace}
          alerts={alerts}
          loadingAlerts={loadingAlerts}
          alertsError={alertsError}
          onRefreshAlerts={() => {
            void refreshMonitoringState();
          }}
          onAlertRead={handleAlertRead}
          onJumpToMonitor={(alert) => {
            void handleJumpToMonitor(alert);
          }}
          onMonitorUpdated={handleMonitorUpdated}
          jumpError={errorMsg}
          onDismissJumpError={() => setErrorMsg(null)}
        />
      ) : (
        <div className="flex h-dvh w-screen flex-col overflow-hidden bg-canvas text-fg">
          <TopControlBar
            categories={categories}
            selectedCategory={selectedCategory}
            onSelectCategory={(cat) => {
              setPendingSelectId(null);
              inspectAbortRef.current?.abort();
              setSelectedCellId(null);
              setInspection(null);
              setInspectError(null);
              setCounterfactual(null);
              setArrivedFromShift(null);
              setSelectedCategory(cat);
              syncWorkspaceUrl(cat, null);
            }}
            theme={theme}
            onToggleTheme={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
            onOpenBenchmarks={() => setShowBenchmarks(true)}
            onGoHome={navigateToLanding}
            onSelectSearchResult={handleSelectSearchResult}
            cellCount={cells.length}
            totalCellCount={fallbackTotalCount}
            user={user}
            projectCount={projects.length}
            onOpenProjects={handleOpenProjects}
            onOpenAuth={() => openAuthModalWithReturnTo(null)}
            onLogout={handleLogout}
            alerts={alerts}
            loadingAlerts={loadingAlerts}
            alertsError={alertsError}
            onRefreshAlerts={() => {
              void refreshMonitoringState();
            }}
            onAlertRead={handleAlertRead}
            onJumpToMonitor={(alert) => {
              void handleJumpToMonitor(alert);
            }}
          />

          {errorMsg && (
            <div
              role="alert"
              className="z-10 flex items-center justify-between gap-2 border-b border-status-danger/30 bg-status-danger-soft px-4 py-2 text-[13px] text-status-danger"
            >
              <div className="flex min-w-0 items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{errorMsg}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                className="shrink-0 font-semibold underline"
              >
                Tutup
              </button>
            </div>
          )}

          <main className="relative flex min-h-0 flex-1 overflow-hidden">
            <SoloHexMap
              theme={theme}
              cells={cells}
              loadingCells={loadingCells}
              cellsError={cellsError}
              onRetryCells={() => setCellsRetryTick((t) => t + 1)}
              totalCellCount={fallbackTotalCount}
              selectedCellId={selectedCellId}
              onSelectCell={(id) => handleSelectCell(id, false)}
              riskFilter={riskFilter}
              onChangeRiskFilter={(rf) => {
                resetInspectionState();
                setRiskFilter(rf);
              }}
              extruded={extruded}
              onToggleExtruded={() => setExtruded((v) => !v)}
              showPois={showPois}
              onToggleShowPois={() => setShowPois((v) => !v)}
              nearbyPois={inspection?.nearby_pois ?? []}
              counterfactual={counterfactual}
              boundaryGeoJson={boundaryGeoJson}
              roadsGeoJson={roadsGeoJson}
              focusTarget={focusTarget}
              savedCount={savedLocations.length}
              onOpenCompare={() => setShowCompare(true)}
              onClearSaved={handleClearCompareWithUndo}
            />

            <InspectorDrawer
              inspection={inspection}
              loadingInspect={loadingInspect}
              inspectError={inspectError}
              onRetryInspect={handleRetryInspect}
              selectedCategory={selectedCategory}
              counterfactual={counterfactual}
              loadingCounterfactual={loadingCounterfactual}
              arrivedFromShift={arrivedFromShift}
              onRunCounterfactual={handleRunCounterfactual}
              onJumpToCell={(id, shiftMeta) =>
                handleSelectCell(id, true, undefined, shiftMeta ?? null)
              }
              onFocusPoint={(lat, lon) => setFocusTarget({ lat, lon, ts: Date.now() })}
              onDemoHighestRisk={handleDemoHighestRisk}
              onDemoBestOpportunity={handleDemoBestOpportunity}
              isSavedForCompare={isCurrentSaved}
              savedCount={savedLocations.length}
              onToggleSaveCompare={handleToggleSaveCompare}
              onOpenCompare={() => setShowCompare(true)}
              user={user}
              projects={projects}
              activeProjectId={activeProjectId}
              savingToProject={savingToProject}
              onSelectProject={setActiveProjectId}
              onSaveToProject={handleSaveToProject}
              onOpenProjects={handleOpenProjects}
              onClose={resetInspectionState}
            />
          </main>
        </div>
      )}

      <CompareModal
        open={showCompare}
        onClose={() => setShowCompare(false)}
        items={savedLocations}
        onRemove={(h3Id, cat) =>
          setSavedLocations((prev) =>
            prev.filter((s) => !(s.h3_id === h3Id && s.category === cat))
          )
        }
        onClear={handleClearCompareWithUndo}
        onJumpTo={(h3Id, cat) => {
          navigateToWorkspace({ category: cat, h3Id });
        }}
        onOpenProjects={handleOpenProjects}
      />

      <BenchmarkModal
        open={showBenchmarks}
        onClose={() => setShowBenchmarks(false)}
        categories={categories}
        selectedCategory={selectedCategory}
        onSelectCategory={setSelectedCategory}
      />

      <AuthModal
        open={showAuthModal}
        onClose={handleCloseAuthModal}
        onAuthenticated={handleAuthenticated}
        contextMessage={authContextMsg}
        initialMagicToken={initialMagicToken}
      />

      <ToastBanner
        message={toast?.message ?? null}
        actionLabel={toast?.actionLabel}
        onAction={toast?.onAction}
        onDismiss={() => setToast(null)}
      />
    </>
  );
}

export default App;
