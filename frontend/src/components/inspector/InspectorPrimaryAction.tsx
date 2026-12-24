import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Bookmark,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  Download,
  FolderKanban,
  FolderPlus,
  Loader2,
  MoreHorizontal,
  Printer,
  Scale,
} from "lucide-react";
import { buildSingleWhatsappSummary } from "../../config/brand";
import { downloadHexKml } from "../../lib/kml";
import type {
  CounterfactualResponse,
  InspectResponse,
  ProjectResponse,
  ShiftArrival,
  UserResponse,
} from "../../types/geopulse";

interface Props {
  inspection: InspectResponse;
  counterfactual: CounterfactualResponse | null;
  loadingCounterfactual: boolean;
  arrivedFromShift: ShiftArrival | null;
  onRunCounterfactual: () => void;
  onJumpToCell: (h3Id: string, shiftMeta?: ShiftArrival | null) => void;
  isSavedForCompare: boolean;
  savedCount: number;
  onToggleSaveCompare: (item: InspectResponse) => void;
  onOpenCompare: () => void;
  user: UserResponse | null;
  projects: ProjectResponse[];
  activeProjectId: string | null;
  savingToProject: boolean;
  onSelectProject: (projectId: string) => void;
  onSaveToProject: (item: InspectResponse, targetProjectId?: string) => void;
  onOpenProjects: () => void;
}

export function InspectorPrimaryAction({
  inspection,
  counterfactual,
  loadingCounterfactual,
  arrivedFromShift,
  onRunCounterfactual,
  onJumpToCell,
  isSavedForCompare,
  savedCount,
  onToggleSaveCompare,
  onOpenCompare,
  user,
  projects,
  activeProjectId,
  savingToProject,
  onSelectProject,
  onSaveToProject,
  onOpenProjects,
}: Props) {
  const [copiedWa, setCopiedWa] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener("keydown", handleKey);
    window.addEventListener("mousedown", handleClick);
    return () => {
      window.removeEventListener("keydown", handleKey);
      window.removeEventListener("mousedown", handleClick);
    };
  }, [menuOpen]);

  const handleCopyWa = async () => {
    try {
      await navigator.clipboard.writeText(buildSingleWhatsappSummary(inspection, counterfactual));
      setCopiedWa(true);
      window.setTimeout(() => setCopiedWa(false), 2000);
    } catch {
      /* ignore clipboard denial */
    }
  };

  const isArrivedShift = Boolean(
    arrivedFromShift && arrivedFromShift.targetH3Id === inspection.h3_id
  );
  const isHighOrModerateRisk = inspection.cannibalization_risk >= 35;

  const matchingProjects = projects.filter((p) => p.category === inspection.category);
  const selectedProject =
    matchingProjects.find((p) => p.id === activeProjectId) ?? matchingProjects[0] ?? null;
  const savedInProject = Boolean(
    selectedProject?.locations.some((loc) => loc.h3_id === inspection.h3_id)
  );

  // Exactly 1 contextual Primary CTA:
  // If risk >= 35% and not arrived from shift -> find less crowded spot (< 1 km).
  // Otherwise -> save to project (logged in) or save to compare shortlist (anonymous).
  const primaryIsFindBetter = isHighOrModerateRisk && !isArrivedShift;

  return (
    <div className="no-print border-b border-line px-4 py-3 space-y-2.5">
      {isArrivedShift && arrivedFromShift && (
        <div className="flex items-center justify-between gap-2 rounded-[10px] bg-status-safe-soft px-3 py-2 text-xs text-status-safe">
          <div className="flex min-w-0 items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate font-medium">
              Geser {arrivedFromShift.distanceM.toFixed(0)} m dari {arrivedFromShift.originZone}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onJumpToCell(arrivedFromShift.originH3Id, null)}
            className="inline-flex shrink-0 items-center gap-1 font-semibold underline"
          >
            <ArrowLeft className="h-3 w-3" aria-hidden="true" />
            Awal
          </button>
        </div>
      )}

      {user && matchingProjects.length > 1 && selectedProject && !primaryIsFindBetter && (
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="inspector-project-select" className="text-xs font-medium text-fg-secondary">
            Proyek target
          </label>
          <select
            id="inspector-project-select"
            value={selectedProject.id}
            onChange={(e) => onSelectProject(e.target.value)}
            className="max-w-[200px] rounded-[8px] border border-line bg-elevated px-2.5 py-1.5 text-xs font-semibold text-fg"
          >
            {matchingProjects.map((proj) => (
              <option key={proj.id} value={proj.id}>
                {proj.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* 1 Contextual Primary CTA */}
      {primaryIsFindBetter ? (
        <button
          type="button"
          onClick={onRunCounterfactual}
          disabled={loadingCounterfactual}
          className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[10px] bg-brand px-4 text-[13px] font-semibold text-brand-fg shadow-xs transition hover:bg-brand-hover disabled:opacity-60 active:scale-[0.98]"
        >
          {loadingCounterfactual ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Compass className="h-4 w-4" aria-hidden="true" />
          )}
          <span>
            {counterfactual
              ? "Lihat Saran Geser (< 1 km)"
              : "Carikan Lokasi Lebih Lega (< 1 km)"}
          </span>
        </button>
      ) : user ? (
        savedInProject ? (
          <button
            type="button"
            onClick={onOpenProjects}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[10px] bg-brand px-4 text-[13px] font-semibold text-brand-fg shadow-xs transition hover:bg-brand-hover active:scale-[0.98]"
          >
            <FolderKanban className="h-4 w-4" aria-hidden="true" />
            <span>Buka di {selectedProject?.name ?? "Proyek"}</span>
          </button>
        ) : (
          <button
            type="button"
            disabled={savingToProject}
            onClick={() => onSaveToProject(inspection, selectedProject?.id)}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[10px] bg-brand px-4 text-[13px] font-semibold text-brand-fg shadow-xs transition hover:bg-brand-hover disabled:opacity-60 active:scale-[0.98]"
          >
            {savingToProject ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <FolderPlus className="h-4 w-4" aria-hidden="true" />
            )}
            <span>Simpan ke Proyek</span>
          </button>
        )
      ) : isSavedForCompare ? (
        <button
          type="button"
          onClick={onOpenCompare}
          className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[10px] bg-brand px-4 text-[13px] font-semibold text-brand-fg shadow-xs transition hover:bg-brand-hover active:scale-[0.98]"
        >
          <Scale className="h-4 w-4" aria-hidden="true" />
          <span className="tabular-nums">Buka Bandingkan ({savedCount}/3)</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => onToggleSaveCompare(inspection)}
          disabled={savedCount >= 3}
          className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[10px] bg-brand px-4 text-[13px] font-semibold text-brand-fg shadow-xs transition hover:bg-brand-hover disabled:opacity-50 active:scale-[0.98]"
        >
          <Bookmark className="h-4 w-4" aria-hidden="true" />
          <span className="tabular-nums">Simpan Bandingkan ({savedCount}/3)</span>
        </button>
      )}

      {/* Compact Secondary Actions + Overflow menu (.KML hidden neatly inside) */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={handleCopyWa}
          className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-[10px] border border-line bg-surface px-3 text-xs font-semibold text-fg transition hover:bg-elevated"
        >
          {copiedWa ? (
            <Check className="h-3.5 w-3.5 text-status-safe" aria-hidden="true" />
          ) : (
            <Copy className="h-3.5 w-3.5 text-fg-muted" aria-hidden="true" />
          )}
          <span>{copiedWa ? "Tersalin" : "Salin WA"}</span>
        </button>

        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-[10px] border border-line bg-surface px-3 text-xs font-semibold text-fg transition hover:bg-elevated"
        >
          <Printer className="h-3.5 w-3.5 text-fg-muted" aria-hidden="true" />
          <span>Cetak</span>
        </button>

        <div ref={menuRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            aria-label="Aksi lainnya"
            className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-[10px] border border-line bg-surface text-fg transition hover:bg-elevated"
          >
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          </button>

          {menuOpen && (
            <div
              role="menu"
              className="absolute right-0 mt-1.5 w-52 origin-top-right rounded-[12px] border border-line bg-surface p-1 shadow-xl z-30"
            >
              {primaryIsFindBetter && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    if (user) {
                      onSaveToProject(inspection, selectedProject?.id);
                    } else {
                      onToggleSaveCompare(inspection);
                    }
                  }}
                  disabled={!user && !isSavedForCompare && savedCount >= 3}
                  className="flex w-full items-center gap-2 rounded-[8px] px-3 py-2 text-left text-xs font-semibold text-fg hover:bg-elevated disabled:opacity-50"
                >
                  {user ? (
                    <FolderPlus className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
                  ) : (
                    <Bookmark className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
                  )}
                  <span>
                    {user
                      ? savedInProject
                        ? "Sudah di Proyek"
                        : "Simpan ke Proyek"
                      : isSavedForCompare
                      ? "Hapus dari Bandingkan"
                      : "Simpan Bandingkan"}
                  </span>
                </button>
              )}

              {!primaryIsFindBetter && user && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onToggleSaveCompare(inspection);
                  }}
                  disabled={!isSavedForCompare && savedCount >= 3}
                  className="flex w-full items-center gap-2 rounded-[8px] px-3 py-2 text-left text-xs font-semibold text-fg hover:bg-elevated disabled:opacity-50"
                >
                  <Bookmark className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
                  <span>{isSavedForCompare ? "Hapus Bandingkan" : "Bandingkan Cepat"}</span>
                </button>
              )}

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  downloadHexKml(inspection, counterfactual);
                }}
                className="flex w-full items-center gap-2 rounded-[8px] px-3 py-2 text-left text-xs font-semibold text-fg hover:bg-elevated"
              >
                <Download className="h-3.5 w-3.5 text-fg-muted" aria-hidden="true" />
                <span>Unduh Batas (.KML)</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
