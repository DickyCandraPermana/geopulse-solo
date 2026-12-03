import { useCallback, useEffect, useState } from "react";
import { AlertCircle } from "lucide-react";
import { InspectorDrawer } from "./components/InspectorDrawer";
import { SoloHexMap } from "./components/SoloHexMap";
import { TopControlBar } from "./components/TopControlBar";
import {
  fetchCategories,
  fetchHexgrid,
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
} from "./types/geopulse";

export function App() {
  const [categories, setCategories] = useState<CategoryMetrics[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<CategoryType>("coffee_shop");
  const [riskFilter, setRiskFilter] = useState<RiskFilterType>("all");
  const [cells, setCells] = useState<HexCellSummary[]>([]);

  const [extruded, setExtruded] = useState(true);
  const [showPois, setShowPois] = useState(true);

  const [selectedCellId, setSelectedCellId] = useState<string | null>(null);
  const [inspection, setInspection] = useState<InspectResponse | null>(null);
  const [loadingInspect, setLoadingInspect] = useState(false);

  const [counterfactual, setCounterfactual] = useState<CounterfactualResponse | null>(null);
  const [loadingCounterfactual, setLoadingCounterfactual] = useState(false);

  const [focusTarget, setFocusTarget] = useState<{ lat: number; lon: number; ts: number } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    fetchCategories()
      .then(setCategories)
      .catch((err) => setErrorMsg(String(err)));
  }, []);

  useEffect(() => {
    setErrorMsg(null);
    setCounterfactual(null);
    setInspection(null);
    setSelectedCellId(null);
    fetchHexgrid(selectedCategory, riskFilter)
      .then((res) => setCells(res.cells))
      .catch((err) => setErrorMsg(String(err)));
  }, [selectedCategory, riskFilter]);

  const handleSelectCell = useCallback(
    async (h3Id: string, shouldFly = false) => {
      setSelectedCellId(h3Id);
      setCounterfactual(null);
      setLoadingInspect(true);
      setErrorMsg(null);
      try {
        const res = await inspectCell(h3Id, selectedCategory);
        setInspection(res);
        if (shouldFly) {
          setFocusTarget({ lat: res.lat, lon: res.lon, ts: Date.now() });
        }
      } catch (err) {
        setErrorMsg(String(err));
      } finally {
        setLoadingInspect(false);
      }
    },
    [selectedCategory]
  );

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

  return (
    <div className="flex h-screen w-screen flex-col bg-slate-950 text-slate-100">
      <TopControlBar
        categories={categories}
        selectedCategory={selectedCategory}
        onSelectCategory={setSelectedCategory}
        riskFilter={riskFilter}
        onChangeRiskFilter={setRiskFilter}
        extruded={extruded}
        onToggleExtruded={() => setExtruded((v) => !v)}
        showPois={showPois}
        onToggleShowPois={() => setShowPois((v) => !v)}
        onDemoHighestRisk={handleDemoHighestRisk}
        cellCount={cells.length}
      />

      {errorMsg && (
        <div className="z-30 flex items-center gap-2 bg-rose-950/90 px-4 py-2 text-xs text-rose-200 border-b border-rose-800">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
          <span className="truncate">{errorMsg}</span>
        </div>
      )}

      <main className="relative flex flex-1 min-h-0 overflow-hidden">
        <SoloHexMap
          cells={cells}
          selectedCellId={selectedCellId}
          onSelectCell={(id) => handleSelectCell(id, false)}
          extruded={extruded}
          showPois={showPois}
          nearbyPois={inspection?.nearby_pois ?? []}
          counterfactual={counterfactual}
          focusTarget={focusTarget}
        />

        <InspectorDrawer
          inspection={inspection}
          loadingInspect={loadingInspect}
          counterfactual={counterfactual}
          loadingCounterfactual={loadingCounterfactual}
          onRunCounterfactual={handleRunCounterfactual}
          onJumpToCell={(id) => handleSelectCell(id, true)}
          onClose={() => {
            setSelectedCellId(null);
            setInspection(null);
            setCounterfactual(null);
          }}
        />
      </main>
    </div>
  );
}

export default App;
