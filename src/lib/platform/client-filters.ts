/**
 * Filtres de la liste des clients de l'administration ALTAIR (refonte v0.660) : des pastilles avec leur nombre au-dessus de
 * la liste, combinées à la recherche. Fonctions pures, testées sans base.
 */
export const CLIENT_FILTERS = [
  { key: "tous", label: "Tous" },
  { key: "actifs", label: "Actifs" },
  { key: "nouveaux", label: "Nouveaux (7 jours)" },
  { key: "suspendus", label: "Suspendus" },
  { key: "suppression", label: "Suppression prévue" },
] as const;
export type ClientFilter = (typeof CLIENT_FILTERS)[number]["key"];

type Org = { createdAt: Date; suspendedAt: Date | null; closureRequestedAt: Date | null };

const WEEK_MS = 7 * 24 * 3600 * 1000;

export function parseClientFilter(v: string | undefined): ClientFilter {
  return CLIENT_FILTERS.some((f) => f.key === v) ? (v as ClientFilter) : "tous";
}

export function matchesClientFilter(o: Org, f: ClientFilter, now: Date = new Date()): boolean {
  switch (f) {
    case "actifs":
      return !o.suspendedAt;
    case "nouveaux":
      return now.getTime() - o.createdAt.getTime() < WEEK_MS;
    case "suspendus":
      return !!o.suspendedAt && !o.closureRequestedAt;
    case "suppression":
      return !!o.closureRequestedAt;
    default:
      return true;
  }
}

/** Nombre de clients par filtre (après la recherche), pour les pastilles. */
export function countClientFilters(orgs: readonly Org[], now: Date = new Date()): Record<ClientFilter, number> {
  const out = {} as Record<ClientFilter, number>;
  for (const f of CLIENT_FILTERS) out[f.key] = orgs.filter((o) => matchesClientFilter(o, f.key, now)).length;
  return out;
}
