import type {
  CategoryType,
  MonitorCreatePayload,
  MonitorRadarResponse,
  MonitorResponse,
  MonitorUpdatePayload,
  PoiOverridePayload,
  PoiOverrideResponse,
  RadarAlertResponse,
} from "../types/geopulse";
import { authorizedFetch } from "./auth";

function isValidCategory(value: unknown): value is CategoryType {
  return value === "coffee_shop" || value === "laundry" || value === "minimarket";
}

export function fetchMonitors(
  includeInactive = false,
  signal?: AbortSignal
): Promise<MonitorResponse[]> {
  const qs = includeInactive ? "?include_inactive=true" : "";
  return authorizedFetch<MonitorResponse[]>(`/api/v1/monitors${qs}`, { signal });
}

export function createMonitor(payload: MonitorCreatePayload): Promise<MonitorResponse> {
  return authorizedFetch<MonitorResponse>("/api/v1/monitors", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateMonitor(
  monitorId: string,
  payload: MonitorUpdatePayload
): Promise<MonitorResponse> {
  return authorizedFetch<MonitorResponse>(
    `/api/v1/monitors/${encodeURIComponent(monitorId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function fetchMonitorRadar(
  monitorId: string,
  signal?: AbortSignal
): Promise<MonitorRadarResponse> {
  return authorizedFetch<MonitorRadarResponse>(
    `/api/v1/monitors/${encodeURIComponent(monitorId)}/radar`,
    { signal }
  );
}

export function upsertMonitorPoiOverride(
  monitorId: string,
  payload: PoiOverridePayload
): Promise<PoiOverrideResponse> {
  return authorizedFetch<PoiOverrideResponse>(
    `/api/v1/monitors/${encodeURIComponent(monitorId)}/overrides`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export function fetchAlerts(
  unreadOnly = false,
  signal?: AbortSignal
): Promise<RadarAlertResponse[]> {
  const qs = unreadOnly ? "?unread_only=true" : "";
  return authorizedFetch<RadarAlertResponse[]>(`/api/v1/alerts${qs}`, { signal });
}

export function markAlertRead(alertId: string): Promise<RadarAlertResponse> {
  return authorizedFetch<RadarAlertResponse>(
    `/api/v1/alerts/${encodeURIComponent(alertId)}/read`,
    {
      method: "PATCH",
    }
  );
}

export function formatShareDeltaText(
  shareDeltaPct: number | null,
  newCompetitorsCount: number
): string {
  const safeNewCount =
    Number.isFinite(newCompetitorsCount) && newCompetitorsCount > 0
      ? Math.round(newCompetitorsCount)
      : 0;
  const compText =
    safeNewCount > 0 ? `${safeNewCount} kompetitor baru` : "Tidak ada kompetitor baru";

  if (shareDeltaPct === null || !Number.isFinite(shareDeltaPct)) {
    return safeNewCount > 0
      ? `${compText} (menunggu pembanding data)`
      : "Menunggu pembanding data periode berikutnya";
  }

  const rounded = Math.round(shareDeltaPct * 10) / 10;
  let signedPct = "0,0%";
  if (rounded > 0) {
    signedPct = `+${rounded.toFixed(1).replace(".", ",")}%`;
  } else if (rounded < 0) {
    signedPct = `-${Math.abs(rounded).toFixed(1).replace(".", ",")}%`;
  }

  return `${compText}, perubahan porsi pasar ${signedPct}`;
}

export function isMonitoringAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException || err instanceof Error) &&
    err.name === "AbortError"
  );
}

export function resolveRadarHeadingLabel(
  locationLabel: string | undefined,
  monitorLabel: string
): string {
  const cleaned = locationLabel?.trim();
  return cleaned ? cleaned : monitorLabel;
}

export function mergeRefreshedRadarState(
  prev: MonitorRadarResponse | null,
  latest: MonitorRadarResponse,
  alertSeqAtStart: number,
  currentAlertSeq: number
): MonitorRadarResponse {
  if (prev && currentAlertSeq > alertSeqAtStart) {
    return {
      ...latest,
      monitor: {
        ...latest.monitor,
        alert_enabled: prev.monitor.alert_enabled,
      },
    };
  }
  return latest;
}

export function markAlertReadInList(
  alerts: RadarAlertResponse[],
  updatedAlert: RadarAlertResponse
): RadarAlertResponse[] {
  return alerts.map((item) => (item.id === updatedAlert.id ? updatedAlert : item));
}

export function addPendingPoiId(
  pending: Record<string, boolean>,
  poiId: string
): Record<string, boolean> {
  if (pending[poiId]) return pending;
  return { ...pending, [poiId]: true };
}

export function removePendingPoiId(
  pending: Record<string, boolean>,
  poiId: string
): Record<string, boolean> {
  if (!pending[poiId]) return pending;
  const next = { ...pending };
  delete next[poiId];
  return next;
}

export function countUnreadAlerts(alerts: RadarAlertResponse[]): number {
  return alerts.filter((alert) => alert.read_at === null).length;
}

export function resolveAlertMapTarget(
  alert: RadarAlertResponse,
  monitors: MonitorResponse[]
): { h3Id: string; category: CategoryType } | null {
  const matchedMonitor = monitors.find((m) => m.id === alert.monitored_location_id);
  if (matchedMonitor) {
    return {
      h3Id: matchedMonitor.h3_id,
      category: matchedMonitor.category,
    };
  }

  const rawH3 = alert.payload?.h3_id;
  const rawCat = alert.payload?.category;
  if (typeof rawH3 === "string" && rawH3.trim() && isValidCategory(rawCat)) {
    return {
      h3Id: rawH3.trim(),
      category: rawCat,
    };
  }

  return null;
}

export interface AlertPopoverLayout {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
}

export function computeAlertPopoverLayout(
  triggerRect: { left: number; right: number; bottom: number },
  viewportWidth: number,
  viewportHeight: number,
  options?: {
    preferredWidth?: number;
    preferredMaxHeight?: number;
    edgeMargin?: number;
    gap?: number;
  }
): AlertPopoverLayout {
  const preferredWidth = options?.preferredWidth ?? 352;
  const preferredMaxHeight = options?.preferredMaxHeight ?? 420;
  const edgeMargin = options?.edgeMargin ?? 12;
  const gap = options?.gap ?? 8;

  const availableWidth = Math.max(0, viewportWidth - edgeMargin * 2);
  const width = Math.min(preferredWidth, availableWidth);
  const maxLeft = Math.max(edgeMargin, viewportWidth - width - edgeMargin);
  const left = Math.min(maxLeft, Math.max(edgeMargin, triggerRect.right - width));

  const top = Math.max(edgeMargin, Math.round(triggerRect.bottom + gap));
  const availableHeight = Math.max(160, Math.round(viewportHeight - top - edgeMargin));
  const maxHeight = Math.min(preferredMaxHeight, availableHeight);

  return {
    top,
    left: Math.round(left),
    width: Math.round(width),
    maxHeight,
  };
}

