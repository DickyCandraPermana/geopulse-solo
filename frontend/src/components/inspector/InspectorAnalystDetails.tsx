import { ChevronDown, Download, ExternalLink } from "lucide-react";
import { buildPropertyLookupUrls } from "../../config/brand";
import { downloadHexKml } from "../../lib/kml";
import type { CounterfactualResponse, InspectResponse } from "../../types/geopulse";

interface Props {
  inspection: InspectResponse;
  counterfactual: CounterfactualResponse | null;
}

export function InspectorAnalystDetails({ inspection, counterfactual }: Props) {
  const propUrls = buildPropertyLookupUrls(inspection);
  const nightLevel =
    inspection.viirs_ntl_2025 >= 28
      ? "Ramai"
      : inspection.viirs_ntl_2025 >= 18
      ? "Sedang"
      : "Tenang";

  return (
    <details className="group border-t border-b border-line">
      <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 py-2.5 text-[13px] font-semibold text-fg hover:text-brand">
        <span>Rincian Teknis, Regulasi &amp; Sumber</span>
        <ChevronDown
          className="h-4 w-4 shrink-0 text-fg-muted transition-transform group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>

      <div className="space-y-4 pb-4 pt-1 text-xs text-fg-secondary">
        <dl className="divide-y divide-line border-t border-b border-line tabular-nums">
          <TechRow
            label="WorldPop 2025"
            value={`${Math.round(inspection.wp_pop_2025).toLocaleString("id-ID")} jiwa`}
          />
          <TechRow
            label="Usia muda 15-34 th"
            value={`${Math.round(inspection.wp_youth_15_34).toLocaleString("id-ID")} (${Math.round(
              inspection.wp_youth_share * 100
            )}%)`}
          />
          <TechRow
            label="Cahaya malam (VIIRS)"
            value={`${inspection.viirs_ntl_2025.toFixed(1).replace(".", ",")} nW · ${nightLevel}`}
          />
          <TechRow
            label="RDTR Komersial"
            value={`${Math.round(inspection.rdtr_comm_share * 100)}%`}
          />
          <TechRow
            label="NSR Perwali 24/2024"
            value={`Rp ${inspection.perwali_nsr_jt.toFixed(1).replace(".", ",")} jt/m²/thn`}
          />
          <TechRow
            label="Koordinat"
            value={`${inspection.lat.toFixed(5)}, ${inspection.lon.toFixed(5)}`}
            mono
          />
          <TechRow label="ID H3" value={inspection.h3_id} mono />
        </dl>

        <div className="space-y-2">
          <div className="font-semibold text-fg">Tautan Verifikasi &amp; Ekspor</div>
          <div className="flex flex-wrap gap-2">
            <a
              href={propUrls.rentSearchUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[34px] items-center gap-1 rounded-[8px] border border-line bg-surface px-2.5 font-semibold text-brand hover:bg-elevated"
            >
              <span>Cari Ruko Sewa</span>
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
            <a
              href={propUrls.landSaleSearchUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[34px] items-center gap-1 rounded-[8px] border border-line bg-surface px-2.5 font-semibold text-brand hover:bg-elevated"
            >
              <span>Cari Tanah Dijual</span>
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
            <a
              href={propUrls.bhumiZntUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[34px] items-center gap-1 rounded-[8px] border border-line bg-surface px-2.5 font-semibold text-fg hover:bg-elevated"
            >
              <span>Cek ZNT (BHUMI)</span>
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
            <button
              type="button"
              onClick={() => downloadHexKml(inspection, counterfactual)}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-[8px] border border-line bg-surface px-2.5 font-semibold text-fg hover:bg-elevated"
            >
              <Download className="h-3 w-3" aria-hidden="true" />
              <span>Unduh Batas (.KML)</span>
            </button>
          </div>
          <p className="leading-relaxed text-fg-muted">
            Aktifkan mode Satelit dan opasitas 0% untuk melihat batas area langsung di atas atap bangunan, atau impor .KML ke Google My Maps.
          </p>
        </div>
      </div>
    </details>
  );
}

function TechRow({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-2 py-2">
      <dt className="text-fg-muted">{label}</dt>
      <dd
        className={`truncate text-right font-medium text-fg ${
          mono ? "font-mono text-xs" : ""
        }`}
        title={value}
      >
        {value}
      </dd>
    </div>
  );
}
