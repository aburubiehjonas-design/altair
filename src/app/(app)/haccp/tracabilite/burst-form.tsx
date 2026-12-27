"use client";
import { Alert } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { useRafale } from "./rafale-photos";
import { PriseDePhotos } from "./rafale-prise";
import { SerieEnCours } from "./rafale-serie";

/**
 * Traçabilité en rafale (v0.159, revue v0.426) : on photographie les étiquettes à la suite, sans choisir le produit.
 * Chaque photo prise s'affiche aussitôt en vignette ; on retire celles qui sont ratées, puis « Enregistrer » crée une
 * étiquette par photo (heure et auteur automatiques). Rien n'est enregistré avant : un enregistrement HACCP ne se supprime
 * plus ensuite, il s'annule seulement. Une étiquette « à identifier » se complète plus tard depuis la liste.
 */
export function BurstForm({
  establishmentId,
  usages,
}: {
  establishmentId: string;
  usages: readonly { code: string; label: string }[];
}) {
  const rafale = useRafale(establishmentId);
  const { usage, shots, saving, saved, error, ecartees, chooseUsage } = rafale;
  return (
    <div className="space-y-4" data-burst>
      <PriseDePhotos rafale={rafale} />

      <fieldset className="min-w-0">
        <legend className="mb-1.5 text-meta font-medium text-fg">Moment</legend>
        <div className="grid grid-cols-2 gap-2">
          {usages.map((u) => (
            <button
              key={u.code}
              type="button"
              aria-pressed={usage === u.code}
              onClick={() => chooseUsage(u.code)}
              disabled={saving}
              className={`min-h-12 rounded-btn border px-2 py-1.5 text-sm font-medium leading-snug text-fg ${usage === u.code ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`}
            >
              {u.label}
            </button>
          ))}
        </div>
      </fieldset>

      {shots.length > 0 && <SerieEnCours rafale={rafale} />}

      <div aria-live="polite">
        {saved > 0 && !shots.length && (
          <Alert tone="success" title={`${saved} étiquette${saved > 1 ? "s" : ""} enregistrée${saved > 1 ? "s" : ""}.`}>
            Avec l&apos;heure de la photo et votre nom. Le produit peut être précisé plus tard depuis la liste
            («&nbsp;Compléter&nbsp;»).
          </Alert>
        )}
        {!shots.length && !saved && (
          <p className="text-xs text-muted">
            Prenez les photos à la suite&nbsp;: elles s&apos;affichent ici, retirez les ratées, puis enregistrez.
          </p>
        )}
        {ecartees && (
          <div data-photo-probleme>
            <Alert tone="warning" title={ecartees} />
          </div>
        )}
        {error && (
          <Alert tone="danger" title={error}>
            {saved > 0
              ? `${pluriel(saved, "enregistrée")} ; les photos restantes sont gardées, réessayez.`
              : "Les photos sont gardées, réessayez."}
          </Alert>
        )}
      </div>
    </div>
  );
}
