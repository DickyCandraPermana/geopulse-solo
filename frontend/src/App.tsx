import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle } from "lucide-react";
import { BenchmarkModal } from "./components/BenchmarkModal";
import { CompareModal } from "./components/CompareModal";
import { InspectorDrawer } from "./components/InspectorDrawer";
import { LandingPage } from "./components/LandingPage";
import { SoloHexMap } from "./components/SoloHexMap";
import { TopControlBar } from "./components/TopControlBar";
import {
  fetchBoundary,
  fetchCategories,
  fetchHexgrid,
  fetchOfficialRoads,
  findCounterfactual,
  inspectCell,
} from "./lib/api";
import type {
  CategoryMetrics,
  CategoryType,
  CounterfactualResponse,
  HexCellSummary,
  InspectResponse,
  RiskFilterType,
  SearchResultItem,
  ShiftArrival,
} from "./types/geopulse";

const COMPARE_STORAGE_KEY = "lokapas-compare-v1";

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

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

function parseRouteState(): {
  view: "landing" | "workspace";
  category: CategoryType;
  h3Id: string | null;
} {
  const path = window.location.pathname;
  const params = new URLSearchParams(window.location.search);
  const catParam = params.get("kategori");
  const validCat: CategoryType =
    catParam === "laundry" || catParam === "minimarket" ? catParam : "coffee_shop";
  const h3Id = params.get("h3");
  const view = path.startsWith("/cek-lokasi") || Boolean(h3Id) ? "workspace" : "landing";
  return { view, category: validCat, h3Id };
}

export function App() {
  const initialRoute = useRef(parseRouteState());
  const [view, setView] = useState<"landing" | "workspace">(initialRoute.current.view);
  const [theme, setTheme] = useState<"light" | "dark">(getInitialTheme);
  const [categories, setCategories] = useState<CategoryMetrics[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<CategoryType>(
    initialRoute.current.category
  );
  const [riskFilter, setRiskFilter] = useState<RiskFilterType>("all");
  const [cells, setCells] = useState<HexCellSummary[]>([]);
  const [boundaryGeoJson, setBoundaryGeoJson] = useState<Record<string, unknown> | null>(null);
  const [roadsGeoJson, setRoadsGeoJson] = useState<Record<string, unknown> | null>(null);

  const [extruded, setExtruded] = useState(true);
  const [showPois, setShowPois] = useState(true);
  const [showBenchmarks, setShowBenchmarks] = useState(false);
  const [showCompare, setShowCompare] = useState(false);

  const [savedLocations, setSavedLocations] = useState<InspectResponse[]>(getInitialSaved);
  const [selectedCellId, setSelectedCellId] = useState<string | null>(initialRoute.current.h3Id);
  const [pendingSelectId, setPendingSelectId] = useState<string | null>(
    initialRoute.current.h3Id
  );
  const [inspection, setInspection] = useState<InspectResponse | null>(null);
  const [loadingInspect, setLoadingInspect] = useState(false);

  const [counterfactual, setCounterfactual] = useState<CounterfactualResponse | null>(null);
  const [loadingCounterfactual, setLoadingCounterfactual] = useState(false);
  const [arrivedFromShift, setArrivedFromShift] = useState<ShiftArrival | null>(null);

  const [focusTarget, setFocusTarget] = useState<{ lat: number; lon: number; ts: number } | null>(
    null
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const inspectAbortRef = useRef<AbortController | null>(null);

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

  useEffect(() => {
    const onPopState = () => {
      const next = parseRouteState();
      setView(next.view);
      setSelectedCategory(next.category);
      setPendingSelectId(next.h3Id);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    fetchCategories()
      .then(setCategories)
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

  useEffect(() => {
    if (view !== "workspace") return;
    const ctrl = new AbortController();
    inspectAbortRef.current?.abort();
    setErrorMsg(null);
    setCounterfactual(null);
    setArrivedFromShift(null);
    if (!pendingSelectId) {
      setInspection(null);
      setSelectedCellId(null);
    }

    fetchHexgrid(selectedCategory, riskFilter, ctrl.signal)
      .then((res) => setCells(res.cells))
      .catch((err) => {
        if (!isAbortError(err)) setErrorMsg(String(err));
      });

    return () => ctrl.abort();
  }, [view, selectedCategory, riskFilter, pendingSelectId]);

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
      setErrorMsg(null);
      try {
        const res = await inspectCell(h3Id, cat, ctrl.signal);
        setInspection(res);
        if (shouldFly) {
          setFocusTarget({ lat: res.lat, lon: res.lon, ts: Date.now() });
        }
      } catch (err) {
        if (!isAbortError(err)) setErrorMsg(String(err));
      } finally {
        if (inspectAbortRef.current === ctrl) {
          setLoadingInspect(false);
        }
      }
    },
    [selectedCategory]
  );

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
      const params = new URLSearchParams({ kategori: nextCat });
      if (opts?.h3Id) params.set("h3", opts.h3Id);
      window.history.pushState(null, "", `/cek-lokasi?${params.toString()}`);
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

  return (
    <>
      {view === "landing" ? (
        <LandingPage
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
          categories={categories}
          onOpenWorkspace={navigateToWorkspace}
          onOpenDataModal={() => setShowBenchmarks(true)}
        />
      ) : (
        <div className="flex h-screen w-screen flex-col overflow-hidden bg-stone-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
          <TopControlBar
            categories={categories}
            selectedCategory={selectedCategory}
            onSelectCategory={(cat) => {
              setPendingSelectId(null);
              setArrivedFromShift(null);
              setSelectedCategory(cat);
            }}
            theme={theme}
            onToggleTheme={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
            onOpenBenchmarks={() => setShowBenchmarks(true)}
            onGoHome={navigateToLanding}
            onSelectSearchResult={handleSelectSearchResult}
            cellCount={cells.length}
          />

          {errorMsg && (
            <div className="z-30 flex items-center gap-2 border-b border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-700 dark:border-rose-800 dark:bg-rose-950/90 dark:text-rose-200">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-500 dark:text-rose-400" />
              <span className="truncate">{errorMsg}</span>
            </div>
          )}

          <main className="relative flex flex-1 min-h-0 overflow-hidden">
            <SoloHexMap
              theme={theme}
              cells={cells}
              selectedCellId={selectedCellId}
              onSelectCell={(id) => handleSelectCell(id, false)}
              riskFilter={riskFilter}
              onChangeRiskFilter={(rf) => {
                setArrivedFromShift(null);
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
              onClearSaved={() => setSavedLocations([])}
            />

            <InspectorDrawer
              inspection={inspection}
              loadingInspect={loadingInspect}
              counterfactual={counterfactual}
              loadingCounterfactual={loadingCounterfactual}
              arrivedFromShift={arrivedFromShift}
              onRunCounterfactual={handleRunCounterfactual}
              onJumpToCell={(id, shiftMeta) => handleSelectCell(id, true, undefined, shiftMeta ?? null)}
              onFocusPoint={(lat, lon) => setFocusTarget({ lat, lon, ts: Date.now() })}
              onDemoHighestRisk={handleDemoHighestRisk}
              onDemoBestOpportunity={handleDemoBestOpportunity}
              isSavedForCompare={isCurrentSaved}
              savedCount={savedLocations.length}
              onToggleSaveCompare={handleToggleSaveCompare}
              onOpenCompare={() => setShowCompare(true)}
              onClose={() => {
                inspectAbortRef.current?.abort();
                setSelectedCellId(null);
                setInspection(null);
                setCounterfactual(null);
                setArrivedFromShift(null);
              }}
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
        onClear={() => setSavedLocations([])}
        onJumpTo={(h3Id, cat) => {
          setSelectedCategory(cat);
          setPendingSelectId(h3Id);
          setView("workspace");
        }}
      />

      <BenchmarkModal
        open={showBenchmarks}
        onClose={() => setShowBenchmarks(false)}
        categories={categories}
        selectedCategory={selectedCategory}
        onSelectCategory={setSelectedCategory}
      />
    </>
  );
}

export default App;
