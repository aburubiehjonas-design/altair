import type { Figure } from "@/lib/finance";

type Mois = { month: string; newClients: Figure; returningClients: Figure };
/** Teintes vérifiées pour les daltoniens, posées sur fond blanc. */
const COULEUR = { retour: "#2f5fa8", nouveau: "#c8871a" };
const n = (f: Figure) => (f.value === null ? 0 : Number(f.value));
const libelle = (m: string, month: "long" | "short" | "narrow", year = false) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", month, ...(year ? { year: "numeric" as const } : {}) }).format(
    new Date(`${m}-15T12:00:00Z`),
  );

/** Haut de l'échelle : multiple rond au-dessus du plus grand mois, avec un milieu entier. */
export function hautEchelle(max: number): number {
  for (let p = 1; ; p *= 10) for (const k of [2, 4, 6, 10]) if (k * p >= max) return k * p;
}

/**
 * Clients de chaque mois, en colonnes : déjà venus en bas, nouveaux au-dessus (tour 34). Les nombres ne servent qu'au dessin :
 * le tableau placé dessous porte les valeurs, avec leur source. Un mois sans donnée n'a pas de colonne, jamais un zéro inventé.
 */
export function MoisChart({ mois }: { mois: Mois[] }) {
  const max = Math.max(0, ...mois.map((m) => n(m.newClients) + n(m.returningClients)));
  if (max === 0) return null;
  const haut = hautEchelle(max);
  const h = (v: number) => `${(v / haut) * 100}%`;
  return (
    <figure className="mb-4" data-mois-chart>
      <figcaption className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {(
          [
            ["De retour", COULEUR.retour],
            ["Nouveaux", COULEUR.nouveau],
          ] as const
        ).map(([nom, c]) => (
          <span key={nom} className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: c }} aria-hidden />
            {nom}
          </span>
        ))}
      </figcaption>
      <div
        className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2"
        role="img"
        aria-label="Clients de retour et nouveaux clients, mois par mois. Les valeurs sont dans le tableau qui suit."
      >
        <div className="num flex h-40 flex-col justify-between text-right text-xs leading-none text-muted">
          <span className="-translate-y-1/2">{haut}</span>
          <span>{haut / 2}</span>
          <span className="translate-y-1/2">0</span>
        </div>
        <div className="relative h-40">
          <div className="absolute inset-0 flex flex-col justify-between" aria-hidden>
            <span className="border-t border-border/70" />
            <span className="border-t border-border/70" />
            <span className="border-t border-border-strong" />
          </div>
          <div className="relative flex h-full">
            {mois.map((m, i) => (
              <div
                key={m.month}
                className="group relative flex h-full flex-1 flex-col items-center justify-end gap-0.5"
              >
                {n(m.newClients) > 0 && (
                  <span
                    className="w-3/5 max-w-6 rounded-t"
                    style={{ height: h(n(m.newClients)), backgroundColor: COULEUR.nouveau }}
                  />
                )}
                {n(m.returningClients) > 0 && (
                  <span
                    className={`w-3/5 max-w-6 ${n(m.newClients) > 0 ? "" : "rounded-t"}`}
                    style={{ height: h(n(m.returningClients)), backgroundColor: COULEUR.retour }}
                  />
                )}
                <span
                  className={`pointer-events-none absolute top-0 z-10 hidden whitespace-nowrap rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs text-fg shadow-md group-hover:block ${i < mois.length / 2 ? "left-1/2" : "right-1/2"}`}
                >
                  <b className="first-letter:uppercase">{libelle(m.month, "long", true)}</b>
                  <br />
                  De retour : {m.returningClients.value ?? "Donnée manquante"}
                  <br />
                  Nouveaux : {m.newClients.value ?? "Donnée manquante"}
                </span>
              </div>
            ))}
          </div>
        </div>
        <span />
        <div className="mt-1.5 flex text-xs text-muted">
          {mois.map((m) => (
            <span key={m.month} className="flex-1 text-center">
              <span className="sm:hidden">{libelle(m.month, "narrow")}</span>
              <span className="max-sm:hidden">{libelle(m.month, "short")}</span>
            </span>
          ))}
        </div>
      </div>
    </figure>
  );
}
