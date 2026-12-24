import { useEffect, useState } from "react";
import { AlertCircle, Compass, FolderKanban, Loader2, RefreshCw } from "lucide-react";
import type {
  CategoryType,
  CounterfactualResponse,
  InspectResponse,
  ProjectResponse,
  ShiftArrival,
  UserResponse,
} from "../types/geopulse";
import { CounterfactualCard } from "./CounterfactualCard";
import { ForecastPanel } from "./ForecastPanel";
import { InspectorAnalystDetails } from "./inspector/InspectorAnalystDetails";
import { InspectorEmptyState } from "./inspector/InspectorEmptyState";
import { InspectorHeader } from "./inspector/InspectorHeader";
import { InspectorPrimaryAction } from "./inspector/InspectorPrimaryAction";
import { InspectorSummaryTab } from "./inspector/InspectorSummaryTab";
import { DETENT_HEIGHT_CLASS, useInspectorSheet } from "./inspector/useInspectorSheet";
import { ShapWaterfallChart } from "./ShapWaterfallChart";

type InspectorTab = "ringkas" | "faktor" | "tren";

interface Props {
  inspection: InspectResponse | null;
  loadingInspect: boolean;
  counterfactual: CounterfactualResponse | null;
  loadingCounterfactual: boolean;
  arrivedFromShift: ShiftArrival | null;
  onRunCounterfactual: () => void;
  onJumpToCell: (h3Id: string, shiftMeta?: ShiftArrival | null) => void;
  onFocusPoint: (lat: number, lon: number) => void;
  onDemoHighestRisk: () => void;
  onDemoBestOpportunity: () => void;
  isSavedForCompare: boolean;
  savedCount: number;
  onToggleSaveCompare: (item: InspectResponse) => void;
  onOpenCompare: () => void;
  onClose: () => void;
  user: UserResponse | null;
  projects: ProjectResponse[];
  activeProjectId: string | null;
  savingToProject: boolean;
  onSelectProject: (projectId: string) => void;
  onSaveToProject: (item: InspectResponse, targetProjectId?: string) => void;
  onOpenProjects: () => void;
  inspectError?: string | null;
  onRetryInspect?: () => void;
  selectedCategory?: CategoryType;
}

export function InspectorDrawer({
  inspection,
  loadingInspect,
  counterfactual,
  loadingCounterfactual,
  arrivedFromShift,
  onRunCounterfactual,
  onJumpToCell,
  onFocusPoint,
  onDemoHighestRisk,
  onDemoBestOpportunity,
  isSavedForCompare,
  savedCount,
  onToggleSaveCompare,
  onOpenCompare,
  onClose,
  user,
  projects,
  activeProjectId,
  savingToProject,
  onSelectProject,
  onSaveToProject,
  onOpenProjects,
  inspectError = null,
  onRetryInspect,
  selectedCategory,
}: Props) {
  const [activeTab, setActiveTab] = useState<InspectorTab>("ringkas");
  const isOpen = Boolean(inspection || loadingInspect || inspectError);

  const sheet = useInspectorSheet({ isOpen, onClose, initialDetent: "half" });

  useEffect(() => {
    setActiveTab("ringkas");
  }, [inspection?.h3_id]);

  // Switch cleanly to Faktor & Geser when user triggers counterfactual and results arrive.
  const handleRunOrViewCounterfactual = () => {
    if (counterfactual) {
      setActiveTab("faktor");
      if (sheet.detent === "peek") sheet.snapToHalf();
      return;
    }
    onRunCounterfactual();
  };

  useEffect(() => {
    if (counterfactual && !loadingCounterfactual) {
      setActiveTab("faktor");
    }
  }, [counterfactual, loadingCounterfactual]);

  if (!isOpen) {
    return (
      <InspectorEmptyState
        onDemoBestOpportunity={onDemoBestOpportunity}
        onDemoHighestRisk={onDemoHighestRisk}
      />
    );
  }

  const isMonitoredInProjects = Boolean(
    user &&
      inspection &&
      projects.some((p) =>
        p.locations.some(
          (loc) =>
            loc.h3_id === inspection.h3_id &&
            (loc.status === "sudah_buka" || loc.is_monitored)
        )
      )
  );

  const effectiveCategory = inspection?.category ?? selectedCategory ?? "coffee_shop";
  const isPeek = sheet.detent === "peek";

  return (
    <aside
      aria-label="Detail lokasi terpilih"
      className={[
        "fixed inset-x-0 bottom-0 z-40 flex flex-col rounded-t-[18px] border-t border-line bg-surface shadow-2xl md:static md:inset-auto md:z-auto md:h-full md:w-[380px] md:shrink-0 md:rounded-none md:border-t-0 md:border-l md:shadow-none",
        DETENT_HEIGHT_CLASS[sheet.detent],
        sheet.isDragging ? "" : "transition-[height,transform] duration-250 ease-out",
      ].join(" ")}
      style={
        sheet.dragOffsetPx !== 0
          ? { transform: `translateY(${sheet.dragOffsetPx}px)` }
          : undefined
      }
    >
      {/* Mobile 3-stop bottom-sheet drag handle */}
      <div
        {...sheet.dragHandlers}
        onClick={(e) => e.stopPropagation()}
        role="button"
        tabIndex={0}
        aria-label={`Ubah tinggi panel detail (saat ini: ${
          sheet.detent === "peek" ? "ringkas" : sheet.detent === "half" ? "setengah" : "penuh"
        })`}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            sheet.cycleDetent();
          }
        }}
        className="no-print flex touch-none select-none justify-center py-2.5 md:hidden cursor-grab active:cursor-grabbing"
      >
        <span className="h-1.5 w-10 rounded-full bg-line" aria-hidden="true" />
      </div>

      {/* Loading / Error states */}
      {loadingInspect ? (
        <div className="flex flex-1 items-center justify-center gap-2 p-6 text-[13px] text-fg-secondary">
          <Loader2 className="h-4 w-4 animate-spin text-brand" aria-hidden="true" />
          <span>Memuat data area dan saingan...</span>
        </div>
      ) : inspectError || !inspection ? (
        <div role="alert" className="flex flex-1 flex-col items-center justify-center p-6 text-center">
          <AlertCircle className="h-6 w-6 text-status-danger" aria-hidden="true" />
          <p className="mt-2 text-[13px] font-semibold text-fg">
            Gagal memuat detail area ini
          </p>
          <p className="mt-1 text-xs text-fg-secondary">
            {inspectError || "Periksa koneksi lalu coba lagi."}
          </p>
          <div className="mt-4 flex items-center gap-2">
            {onRetryInspect && (
              <button
                type="button"
                onClick={onRetryInspect}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[10px] bg-brand px-4 text-xs font-semibold text-brand-fg hover:bg-brand-hover"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Coba Lagi
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] rounded-[10px] border border-line bg-surface px-4 text-xs font-semibold text-fg hover:bg-elevated"
            >
              Tutup
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Level 1 Header (compact on mobile peek) */}
          <InspectorHeader
            inspection={inspection}
            onClose={onClose}
            compact={isPeek}
          />

          {/* Hide body while mobile is snapped to peek */}
          <div className={`flex flex-1 min-h-0 flex-col ${isPeek ? "hidden md:flex" : "flex"}`}>
            <InspectorPrimaryAction
              inspection={inspection}
              counterfactual={counterfactual}
              loadingCounterfactual={loadingCounterfactual}
              arrivedFromShift={arrivedFromShift}
              onRunCounterfactual={handleRunOrViewCounterfactual}
              onJumpToCell={onJumpToCell}
              isSavedForCompare={isSavedForCompare}
              savedCount={savedCount}
              onToggleSaveCompare={onToggleSaveCompare}
              onOpenCompare={onOpenCompare}
              user={user}
              projects={projects}
              activeProjectId={activeProjectId}
              savingToProject={savingToProject}
              onSelectProject={onSelectProject}
              onSaveToProject={onSaveToProject}
              onOpenProjects={onOpenProjects}
            />

            {/* 3 Progressive-Disclosure Tabs */}
            <div
              className="no-print grid grid-cols-3 border-b border-line px-4"
              role="tablist"
              aria-label="Tingkat detail lokasi"
            >
              {(
                [
                  { id: "ringkas", label: "Ringkas" },
                  { id: "faktor", label: "Faktor & Geser" },
                  { id: "tren", label: "Tren & Sewa" },
                ] as const
              ).map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveTab(tab.id)}
                    className={`min-h-[44px] border-b-2 px-1 text-xs font-semibold transition ${
                      active
                        ? "border-brand text-brand"
                        : "border-transparent text-fg-secondary hover:text-fg"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Scrollable Tab Content */}
            <div className="flex-1 overflow-y-auto px-4 py-4">
              {/* Level 2: Ringkas */}
              <div className={activeTab === "ringkas" ? "block" : "hidden print:block"}>
                <InspectorSummaryTab
                  inspection={inspection}
                  onFocusPoint={onFocusPoint}
                  onSnapToPeek={sheet.snapToPeek}
                />
              </div>

              {/* Level 3: Faktor & Geser */}
              <div className={`space-y-4 ${activeTab === "faktor" ? "block" : "hidden print:block"}`}>
                {counterfactual ? (
                  <CounterfactualCard
                    data={counterfactual}
                    onJumpToRecommended={(id, meta) => onJumpToCell(id, meta)}
                    isSaved={isSavedForCompare}
                    savedCount={savedCount}
                    onSaveCurrent={() => onToggleSaveCompare(inspection)}
                    onOpenCompare={onOpenCompare}
                  />
                ) : (
                  <div className="no-print flex items-center justify-between gap-3 border-b border-line pb-3">
                    <p className="text-xs text-fg-secondary">
                      Cari titik alternatif dalam radius 1 km dengan saingan lebih lega.
                    </p>
                    <button
                      type="button"
                      onClick={onRunCounterfactual}
                      disabled={loadingCounterfactual}
                      className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-[8px] border border-line bg-surface px-3 text-xs font-semibold text-fg hover:bg-elevated disabled:opacity-60"
                    >
                      {loadingCounterfactual ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Compass className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
                      )}
                      Cek Geser
                    </button>
                  </div>
                )}

                <ShapWaterfallChart
                  items={inspection.shap_contributions}
                  baseValue={inspection.shap_base_value}
                />
              </div>

              {/* Level 4: Tren & Sewa + collapsed Analyst Details */}
              <div className={`space-y-4 ${activeTab === "tren" ? "block" : "hidden print:block"}`}>
                {isMonitoredInProjects && (
                  <div className="no-print flex items-center justify-between gap-2 rounded-[10px] bg-brand-soft px-3 py-2.5 text-xs">
                    <span className="font-medium text-fg">
                      Area ini terdaftar sebagai gerai aktif.
                    </span>
                    <button
                      type="button"
                      onClick={onOpenProjects}
                      className="inline-flex shrink-0 items-center gap-1 font-semibold text-brand hover:underline"
                    >
                      <FolderKanban className="h-3.5 w-3.5" aria-hidden="true" />
                      Buka Radar
                    </button>
                  </div>
                )}

                <ForecastPanel
                  h3Id={inspection.h3_id}
                  category={effectiveCategory}
                />

                <InspectorAnalystDetails
                  inspection={inspection}
                  counterfactual={counterfactual}
                />
              </div>
            </div>
          </div>
        </>
      )}
    </aside>
  );
}
