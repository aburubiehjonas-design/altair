import Link from "next/link";
import { Fold } from "./fold";

/**
 * Les colonnes difficiles d'un tableau, expliquées juste en dessous (audit 360° Aide, tour 21). Sur téléphone, les
 * tableaux deviennent des cartes sans en-tête : une bulle dans le titre de la colonne ne se verrait pas, d'où la liste.
 * Chaque mot reprend le titre exact de la colonne (test `mots-du-tableau.test.ts`).
 */
export function MotsDuTableau({ mots, lexique = true }: { mots: Record<string, string>; lexique?: boolean }) {
  return (
    <div className="mt-3 border-t border-border print:hidden" data-mots-du-tableau>
      <Fold title="Comprendre ce tableau">
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          {Object.entries(mots).map(([mot, sens]) => (
            <div key={mot}>
              <dt className="font-semibold">{mot}</dt>
              <dd className="text-muted">{sens}</dd>
            </div>
          ))}
        </dl>
        {/* L'aide ne s'ouvre pas sur un appareil partagé : le lien ramenait à l'accueil du module (CMD-381). */}
        {lexique && (
          <p className="mt-3 text-sm [[data-tablet]_&]:hidden">
            <Link href="/aide/lexique" className="inline-flex min-h-11 items-center text-accent hover:underline">
              Voir tous les mots du lexique
            </Link>
          </p>
        )}
      </Fold>
    </div>
  );
}
