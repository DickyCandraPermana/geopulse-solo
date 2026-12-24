import { useEffect, useMemo, useState } from "react";
import { Bell, Compass, Radar, ShieldCheck } from "lucide-react";
import { CATEGORY_UI } from "../../config/brand";
import type {
  CategoryType,
  MonitorResponse,
  ProjectResponse,
  RadarAlertResponse,
} from "../../types/geopulse";
import { RadarPanel } from "../RadarPanel";

export interface BranchSummaryItem {
  monitorId: string;
  label: string;
  category: CategoryType;
  h3Id: string;
  projectName?: string;
  alertEnabled?: boolean;
  lastSnapshotId?: string | null;
  unreadCount: number;
  newCompetitorsCount: number;
}

interface RadarPortfolioTabProps {
  projects: ProjectResponse[];
  monitors?: MonitorResponse[];
  alerts: RadarAlertResponse[];
  selectedMonitorId: string | null;
  onSelectMonitorId: (monitorId: string) => void;
  onJumpToMap: (h3Id: string, category: CategoryType) => void;
  onMonitorUpdated?: (monitor: MonitorResponse) => void;
  onGoToSurveyTab: () => void;
}

export function buildBranchSummaries(
  projects: ProjectResponse[],
  monitors: MonitorResponse[],
  alerts: RadarAlertResponse[]
): BranchSummaryItem[] {
  const byId = new Map<string, BranchSummaryItem>();

  const unreadByMonitor = new Map<string, number>();
  const newCompByMonitor = new Map<string, number>();
  for (const alert of alerts) {
    if (alert.read_at === null) {
      unreadByMonitor.set(
        alert.monitored_location_id,
        (unreadByMonitor.get(alert.monitored_location_id) ?? 0) + 1
      );
      newCompByMonitor.set(
        alert.monitored_location_id,
        (newCompByMonitor.get(alert.monitored_location_id) ?? 0) +
          Math.max(0, alert.new_competitors_count)
      );
    }
  }

  for (const mon of monitors) {
    byId.set(mon.id, {
      monitorId: mon.id,
      label: mon.label,
      category: mon.category,
      h3Id: mon.h3_id,
      alertEnabled: mon.alert_enabled,
      lastSnapshotId: mon.last_checked_snapshot_id ?? mon.baseline_snapshot_id,
      unreadCount: unreadByMonitor.get(mon.id) ?? 0,
      newCompetitorsCount: newCompByMonitor.get(mon.id) ?? 0,
    });
  }

  for (const proj of projects) {
    for (const loc of proj.locations) {
      if (loc.status !== "sudah_buka" || !loc.monitored_location_id) continue;
      const existing = byId.get(loc.monitored_location_id);
      if (existing) {
        existing.label = loc.label || existing.label;
        existing.projectName = proj.name;
      } else {
        byId.set(loc.monitored_location_id, {
          monitorId: loc.monitored_location_id,
          label: loc.label,
          category: proj.category,
          h3Id: loc.h3_id,
          projectName: proj.name,
          lastSnapshotId: loc.baseline_snapshot_id,
          unreadCount: unreadByMonitor.get(loc.monitored_location_id) ?? 0,
          newCompetitorsCount:
            newCompByMonitor.get(loc.monitored_location_id) ?? 0,
        });
      }
    }
  }

  return Array.from(byId.values());
}

export function RadarPortfolioTab({
  projects,
  monitors = [],
  alerts,
  selectedMonitorId,
  onSelectMonitorId,
  onJumpToMap,
  onMonitorUpdated,
  onGoToSurveyTab,
}: RadarPortfolioTabProps) {
  const branches = useMemo(
    () => buildBranchSummaries(projects, monitors, alerts),
    [projects, monitors, alerts]
  );

  const [localSelectedId, setLocalSelectedId] = useState<string | null>(null);

  const activeBranch = useMemo(() => {
    if (branches.length === 0) return null;
    return (
      branches.find((b) => b.monitorId === (selectedMonitorId ?? localSelectedId)) ??
      branches[0]
    );
  }, [branches, selectedMonitorId, localSelectedId]);

  useEffect(() => {
    if (activeBranch && localSelectedId !== activeBranch.monitorId) {
      setLocalSelectedId(activeBranch.monitorId);
    }
  }, [activeBranch, localSelectedId]);

  const totalUnread = useMemo(
    () => branches.reduce((acc, b) => acc + b.unreadCount, 0),
    [branches]
  );
  const totalNewCompetitors = useMemo(
    () => branches.reduce((acc, b) => acc + b.newCompetitorsCount, 0),
    [branches]
  );
  const activeAlertsCount = useMemo(
    () => branches.filter((b) => b.alertEnabled !== false).length,
    [branches]
  );

  if (branches.length === 0) {
    return (
      <section className="rounded-[14px] border border-dashed border-line bg-surface px-6 py-12 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[12px] bg-brand-soft text-brand">
          <Radar className="h-6 w-6" aria-hidden="true" />
        </div>
        <h2 className="mt-4 font-display text-lg font-bold text-fg">
          Belum ada cabang yang dipantau
        </h2>
        <p className="mx-auto mt-1.5 max-w-md text-[13px] leading-relaxed text-fg-secondary">
          Ubah status salah satu lokasi kandidat menjadi Sudah Buka pada tab
          Survei Pra-Sewa untuk mengaktifkan Radar kompetitor baru secara
          otomatis.
        </p>
        <button
          type="button"
          onClick={onGoToSurveyTab}
          className="mt-5 inline-flex min-h-[44px] items-center rounded-[10px] bg-brand px-4 text-[13px] font-semibold text-brand-fg transition hover:bg-brand-hover"
        >
          Buka Survei Pra-Sewa
        </button>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      {/* Flat KPI Ledger Strip */}
      <div className="grid grid-cols-2 overflow-hidden rounded-[14px] border border-line bg-surface lg:grid-cols-4">
        <div className="border-b border-line px-4 py-4 lg:border-b-0">
          <div className="text-xs font-medium text-fg-muted">
            Cabang Dipantau
          </div>
          <div className="mt-1.5 font-display text-2xl font-extrabold text-fg tabular-nums">
            {branches.length}
          </div>
          <div className="mt-0.5 text-xs text-fg-secondary">
            Gerai aktif beroperasi
          </div>
        </div>

        <div className="border-b border-l border-line px-4 py-4 lg:border-b-0">
          <div className="text-xs font-medium text-fg-muted">
            Notifikasi Belum Dibaca
          </div>
          <div
            className={`mt-1.5 font-display text-2xl font-extrabold tabular-nums ${
              totalUnread > 0 ? "text-status-danger" : "text-fg"
            }`}
          >
            {totalUnread}
          </div>
          <div className="mt-0.5 text-xs text-fg-secondary">
            Perlu verifikasi lapangan
          </div>
        </div>

        <div className="px-4 py-4 lg:border-l lg:border-line">
          <div className="text-xs font-medium text-fg-muted">
            Kompetitor Baru
          </div>
          <div className="mt-1.5 font-display text-2xl font-extrabold text-fg tabular-nums">
            {totalNewCompetitors}
          </div>
          <div className="mt-0.5 text-xs text-fg-secondary">
            Dari alert belum dibaca
          </div>
        </div>

        <div className="border-l border-line px-4 py-4">
          <div className="text-xs font-medium text-fg-muted">
            Pengingat Aktif
          </div>
          <div className="mt-1.5 font-display text-2xl font-extrabold text-status-safe tabular-nums">
            {activeAlertsCount}
          </div>
          <div className="mt-0.5 text-xs text-fg-secondary">
            Siap kirim pembaruan
          </div>
        </div>
      </div>

      {/* Portfolio list + spacious RadarPanel host */}
      <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
        <aside
          aria-label="Daftar cabang aktif"
          className="overflow-hidden rounded-[14px] border border-line bg-surface lg:self-start"
        >
          <div className="border-b border-line px-4 py-3 text-xs font-semibold uppercase tracking-wide text-fg-muted">
            Cabang Aktif ({branches.length})
          </div>
          <ul className="divide-y divide-line">
            {branches.map((branch) => {
              const active = activeBranch?.monitorId === branch.monitorId;
              return (
                <li key={branch.monitorId}>
                  <button
                    type="button"
                    onClick={() => {
                      setLocalSelectedId(branch.monitorId);
                      onSelectMonitorId(branch.monitorId);
                    }}
                    aria-current={active ? "true" : undefined}
                    className={`relative flex min-h-[44px] w-full flex-col gap-1 px-4 py-3.5 text-left transition ${
                      active ? "bg-elevated" : "bg-surface hover:bg-elevated"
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
                        {branch.label}
                      </span>
                      {branch.unreadCount > 0 && (
                        <span className="shrink-0 rounded-full bg-status-danger-soft px-2 py-0.5 text-xs font-semibold text-status-danger tabular-nums">
                          {branch.unreadCount}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
                      <span>{CATEGORY_UI[branch.category].label}</span>
                      {branch.alertEnabled !== false && (
                        <span className="inline-flex items-center gap-1 text-status-safe">
                          <Bell className="h-3 w-3" aria-hidden="true" />
                          Aktif
                        </span>
                      )}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>

        {activeBranch && (
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
              <div className="flex flex-wrap items-center gap-2 text-xs text-fg-secondary">
                <ShieldCheck
                  className="h-4 w-4 text-status-safe"
                  aria-hidden="true"
                />
                <span>
                  {activeBranch.projectName
                    ? `Proyek: ${activeBranch.projectName}`
                    : "Lokasi pantauan aktif"}
                </span>
                {activeBranch.lastSnapshotId && (
                  <span className="font-mono text-fg-muted">
                    | Snapshot {activeBranch.lastSnapshotId}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() =>
                  onJumpToMap(activeBranch.h3Id, activeBranch.category)
                }
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-line bg-surface px-3.5 text-xs font-semibold text-fg transition hover:bg-elevated"
              >
                <Compass className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
                <span>Lihat di Peta</span>
              </button>
            </div>

            <RadarPanel
              monitorId={activeBranch.monitorId}
              locationLabel={activeBranch.label}
              onJumpToMap={onJumpToMap}
              onMonitorUpdated={onMonitorUpdated}
            />
          </div>
        )}
      </div>
    </div>
  );
}
