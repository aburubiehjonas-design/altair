"use client";
/** Rafale : la série en cours, à enregistrer ou à trier. */
import { Img } from "@/components/ui/img";
import { pluriel } from "@/lib/format/pluriel";
import { heureParis } from "@/lib/format/heure-paris";
import { MAX_BURST, type Rafale } from "./rafale-photos";

export function SerieEnCours({ rafale }: { rafale: Rafale }) {
  const { shots, resumed, preparing, saving, progress, full, remove, clear, save } = rafale;
  return (
    <div className="space-y-3">
      {resumed && (
        <p
          role="status"
          data-burst-reprise
          className="rounded-xl border border-border bg-accent-soft px-4 py-3 text-sm text-fg"
        >
          Série commencée à {heureParis(resumed.at)}&nbsp;: {pluriel(resumed.n, "photo reprise", "photos reprises")},
          pas encore {resumed.n > 1 ? "enregistrées" : "enregistrée"}.
        </p>
      )}
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-fg" aria-live="polite">
          {shots.length} photo{shots.length > 1 ? "s" : ""} à enregistrer
        </p>
        <button
          type="button"
          onClick={clear}
          disabled={saving}
          className="min-h-11 px-2 text-sm text-muted underline hover:text-danger"
        >
          Tout retirer
        </button>
      </div>
      <button
        type="button"
        onClick={() => void save()}
        disabled={saving || preparing}
        className="flex min-h-12 w-full items-center justify-center rounded-xl bg-accent px-4 text-base font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-60 touch-manipulation"
        data-burst-save
      >
        {saving
          ? `Enregistrement…${progress && progress.total > 1 ? ` ${progress.n} sur ${progress.total}` : ""}`
          : `Enregistrer ${shots.length > 1 ? `les ${shots.length} étiquettes` : "l'étiquette"}`}
      </button>
      <ul className="flex flex-wrap gap-3" data-burst-strip>
        {shots.map((s, i) => (
          <li key={s.url} className="relative">
            <a href={s.url} target="_blank" rel="noopener">
              <Img
                src={s.url}
                alt={`Photo ${i + 1}`}
                className="h-24 w-24 rounded-xl border border-border object-cover"
              />
            </a>
            <button
              type="button"
              onClick={() => remove(s)}
              disabled={saving}
              aria-label={`Retirer la photo ${i + 1}`}
              className="absolute -right-3 -top-3 grid h-11 w-11 place-items-center touch-manipulation disabled:opacity-50"
              data-burst-remove
            >
              <span
                className="grid h-8 w-8 place-items-center rounded-full border border-border bg-surface text-lg leading-none text-danger shadow-xs"
                aria-hidden
              >
                ×
              </span>
            </button>
          </li>
        ))}
      </ul>
      {full && (
        <p className="text-xs text-muted">
          {MAX_BURST} photos au plus par série&nbsp;: enregistrez-les, puis continuez.
        </p>
      )}
    </div>
  );
}
