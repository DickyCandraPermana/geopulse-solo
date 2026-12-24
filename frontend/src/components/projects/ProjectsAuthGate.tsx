import { FolderKanban } from "lucide-react";

interface ProjectsAuthGateProps {
  onOpenAuth: () => void;
  onExploreMap: () => void;
}

export function ProjectsAuthGate({
  onOpenAuth,
  onExploreMap,
}: ProjectsAuthGateProps) {
  return (
    <section className="mx-auto max-w-lg rounded-[14px] border border-line bg-surface px-6 py-8 text-center sm:px-8 sm:py-10">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[12px] bg-brand-soft text-brand">
        <FolderKanban className="h-6 w-6" aria-hidden="true" />
      </div>

      <h1 className="mt-5 font-display text-2xl font-extrabold tracking-tight text-fg">
        Proyek Survei &amp; Radar Cabang
      </h1>
      <p className="mt-2.5 text-[13px] leading-relaxed text-fg-secondary">
        Masuk untuk menyimpan daftar kandidat lokasi dari peta Solo, mencatat
        harga sewa tahunan dibanding indeks Perwali, serta memantau perubahan
        kompetitor baru pada cabang yang sudah buka.
      </p>

      <div className="mt-6 flex flex-col justify-center gap-2.5 sm:flex-row">
        <button
          type="button"
          onClick={onOpenAuth}
          className="inline-flex min-h-[44px] items-center justify-center rounded-[10px] bg-brand px-5 py-2.5 text-[13px] font-semibold text-brand-fg transition hover:bg-brand-hover"
        >
          Masuk atau Daftar Gratis
        </button>
        <button
          type="button"
          onClick={onExploreMap}
          className="inline-flex min-h-[44px] items-center justify-center rounded-[10px] border border-line bg-surface px-4 py-2.5 text-[13px] font-semibold text-fg transition hover:bg-elevated"
        >
          Jelajahi Peta Tanpa Akun
        </button>
      </div>
    </section>
  );
}
