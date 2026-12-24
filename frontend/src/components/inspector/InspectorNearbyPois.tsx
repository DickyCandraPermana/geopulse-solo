import { useState } from "react";
import {
  AtSign,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Globe,
  MapPin,
  Phone,
  ShieldAlert,
} from "lucide-react";
import {
  buildGoogleMapsPoiUrl,
  buildGoogleMapsSearchUrl,
  formatPoiSource,
} from "../../config/brand";
import type { InspectResponse } from "../../types/geopulse";

interface Props {
  inspection: InspectResponse;
  onFocusPoint: (lat: number, lon: number) => void;
  onSnapToPeek?: () => void;
}

function formatHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function formatSocialLabel(url: string): string {
  const lower = url.toLowerCase();
  if (lower.includes("instagram.com")) return "Profil Instagram";
  if (lower.includes("facebook.com")) return "Halaman Facebook";
  return formatHostname(url);
}

export function InspectorNearbyPois({
  inspection,
  onFocusPoint,
  onSnapToPeek,
}: Props) {
  const [poiFilter, setPoiFilter] = useState<"ALL" | "COMPETITOR" | "DEMAND">("ALL");
  const [expandedPoiId, setExpandedPoiId] = useState<string | null>(null);

  const filteredPois = inspection.nearby_pois.filter(
    (p) => poiFilter === "ALL" || p.role === poiFilter
  );

  return (
    <section aria-labelledby="nearby-pois-heading" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id="nearby-pois-heading" className="text-[13px] font-bold text-fg">
          Tempat Sekitar ({inspection.nearby_pois.length})
        </h3>
        <a
          href={buildGoogleMapsSearchUrl(
            inspection.category,
            inspection.lat,
            inspection.lon
          )}
          target="_blank"
          rel="noopener noreferrer"
          className="no-print inline-flex items-center gap-1 text-xs font-semibold text-brand hover:underline"
        >
          <span>Google Maps</span>
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
      </div>

      {inspection.nearby_pois.length > 0 && (
        <div
          className="no-print flex items-center gap-1.5"
          role="group"
          aria-label="Filter tempat sekitar"
        >
          {(
            [
              { id: "ALL", label: "Semua" },
              { id: "COMPETITOR", label: "Saingan" },
              { id: "DEMAND", label: "Pendukung" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setPoiFilter(opt.id)}
              aria-pressed={poiFilter === opt.id}
              className={`min-h-[32px] rounded-[8px] px-2.5 text-xs font-semibold transition ${
                poiFilter === opt.id
                  ? "bg-brand text-brand-fg"
                  : "bg-elevated text-fg-secondary hover:text-fg"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}

      {filteredPois.length === 0 ? (
        <p className="py-2 text-[13px] text-fg-muted">
          {inspection.nearby_pois.length === 0
            ? "Belum ada tempat tercatat di sekitar titik ini."
            : "Tidak ada titik pada filter ini."}
        </p>
      ) : (
        <div className="divide-y divide-line border-t border-b border-line">
          {filteredPois.map((poi) => {
            const isExpanded = expandedPoiId === poi.poi_id;
            return (
              <div key={poi.poi_id}>
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  onClick={() => setExpandedPoiId(isExpanded ? null : poi.poi_id)}
                  className="flex w-full items-center justify-between gap-2 py-2.5 text-left transition hover:bg-elevated/60"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      {poi.role === "COMPETITOR" ? (
                        <ShieldAlert
                          className="h-3.5 w-3.5 shrink-0 text-status-danger"
                          aria-hidden="true"
                        />
                      ) : (
                        <span
                          className="h-2 w-2 shrink-0 rounded-full bg-brand"
                          aria-hidden="true"
                        />
                      )}
                      <span className="truncate text-[13px] font-semibold text-fg">
                        {poi.name}
                      </span>
                    </div>
                    <span className="block truncate text-xs text-fg-muted">
                      {poi.role === "COMPETITOR" ? "Saingan sejenis" : "Pendukung ramai"} ·{" "}
                      {poi.sub_category}
                    </span>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 font-mono text-xs text-fg-muted tabular-nums">
                    {poi.distance_m.toFixed(0)} m
                    {isExpanded ? (
                      <ChevronUp className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </span>
                </button>

                {isExpanded && (
                  <div className="space-y-2 pb-3 pt-1 pl-5 text-xs text-fg-secondary">
                    <div className="flex items-start gap-2">
                      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand" aria-hidden="true" />
                      <span>
                        {poi.address || `Koordinat ${poi.lat.toFixed(5)}, ${poi.lon.toFixed(5)}`}
                      </span>
                    </div>

                    {poi.phone && (
                      <div className="flex items-center gap-2">
                        <Phone className="h-3.5 w-3.5 shrink-0 text-brand" aria-hidden="true" />
                        <a href={`tel:${poi.phone}`} className="font-medium text-fg hover:underline">
                          {poi.phone}
                        </a>
                      </div>
                    )}

                    {poi.website && (
                      <div className="flex items-center gap-2">
                        <Globe className="h-3.5 w-3.5 shrink-0 text-brand" aria-hidden="true" />
                        <a
                          href={poi.website}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="truncate font-medium text-brand hover:underline"
                        >
                          {formatHostname(poi.website)}
                        </a>
                      </div>
                    )}

                    {poi.social && (
                      <div className="flex items-center gap-2">
                        <AtSign className="h-3.5 w-3.5 shrink-0 text-brand" aria-hidden="true" />
                        <a
                          href={poi.social}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="truncate font-medium text-brand hover:underline"
                        >
                          {formatSocialLabel(poi.social)}
                        </a>
                      </div>
                    )}

                    <div className="text-xs text-fg-muted">
                      Sumber: {formatPoiSource(poi.source)}
                      {poi.updated_at ? ` · Diperbarui ${poi.updated_at}` : ""}
                    </div>

                    <div className="no-print flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          onFocusPoint(poi.lat, poi.lon);
                          // Snap mobile bottom sheet to peek so the focused pin & arc stay visible.
                          onSnapToPeek?.();
                        }}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] bg-brand px-3 text-xs font-semibold text-brand-fg hover:bg-brand-hover"
                      >
                        <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                        Fokus di Peta
                      </button>
                      <a
                        href={buildGoogleMapsPoiUrl(poi.name, poi.lat, poi.lon)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] border border-line bg-surface px-3 text-xs font-semibold text-fg hover:bg-elevated"
                      >
                        <span>Buka Maps</span>
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
