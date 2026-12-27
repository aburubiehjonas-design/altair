import { chiffresTelephone } from "@/lib/format/sans-accent";

/**
 * Filtres de la liste des clients de l'administration ALTAIR (refonte v0.660) : des pastilles avec leur nombre au-dessus de
 * la liste, combinées à la recherche. Fonctions pures, testées sans base.
 */
/** Nom donné à une inscription jamais confirmée puis effacée : ce n'est plus un client (audit 360°, C14-004). */
export const PURGED_SIGNUP_NAME = "Inscription non confirmée (effacée)";

export const CLIENT_FILTERS = [
  { key: "tous", label: "Tous" },
  { key: "actifs", label: "Ouverts" },
  { key: "nouveaux", label: "Nouveaux (7 jours)" },
  { key: "a-confirmer", label: "Adresse non confirmée" },
  { key: "inactifs", label: "Sans action (30 jours)" },
  { key: "suspendus", label: "Suspendus" },
  { key: "suppression", label: "Suppression prévue" },
  { key: "internes", label: "ALTAIR et démo" },
] as const;
export type ClientFilter = (typeof CLIENT_FILTERS)[number]["key"];

export const CLIENT_SORTS = [
  { key: "recents", label: "Plus récents" },
  { key: "connexion", label: "Dernière connexion" },
  { key: "nom", label: "Nom" },
  { key: "anciens", label: "Plus anciens" },
] as const;
export type ClientSort = (typeof CLIENT_SORTS)[number]["key"];

export function parseClientSort(v: string | undefined): ClientSort {
  return CLIENT_SORTS.some((s) => s.key === v) ? (v as ClientSort) : "recents";
}

/** Ordre de la liste : les nouveaux restaurants d'abord par défaut ; jamais connecté = en dernier. */
export function sortClients<T extends { name: string; createdAt: Date; lastLoginAt: Date | null }>(
  orgs: readonly T[],
  sort: ClientSort,
): T[] {
  const by: Record<ClientSort, (a: T, b: T) => number> = {
    recents: (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    anciens: (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
    connexion: (a, b) => (b.lastLoginAt?.getTime() ?? 0) - (a.lastLoginAt?.getTime() ?? 0),
    nom: (a, b) => a.name.localeCompare(b.name, "fr", { sensitivity: "base", numeric: true }),
  };
  return [...orgs].sort((a, b) => by[sort](a, b) || a.name.localeCompare(b.name, "fr"));
}

type Org = {
  kind: "demo" | "test" | "production";
  createdAt: Date;
  suspendedAt: Date | null;
  closureRequestedAt: Date | null;
  /** Au moins une action en 30 jours ; absent : non mesuré, donc jamais dit inactif. */
  active30?: boolean;
  /** Inscription dont le propriétaire n'a pas ouvert son lien de confirmation : il ne peut pas se connecter. */
  ownerUnconfirmed?: boolean;
};

const WEEK_MS = 7 * 24 * 3600 * 1000;

export function parseClientFilter(v: string | undefined): ClientFilter {
  return CLIENT_FILTERS.some((f) => f.key === v) ? (v as ClientFilter) : "tous";
}

export function matchesClientFilter(o: Org, f: ClientFilter, now: Date = new Date()): boolean {
  // Les pastilles comptent les vrais restaurants, comme les chiffres du haut (C14-005) ; « Tous » montre toute la liste.
  if (f === "internes") return o.kind !== "production";
  if (f !== "tous" && o.kind !== "production") return false;
  switch (f) {
    case "actifs":
      return !o.suspendedAt;
    case "nouveaux":
      return now.getTime() - o.createdAt.getTime() < WEEK_MS;
    // Client ouvert à rappeler avant qu'il parte. Inscrit depuis moins de 30 jours : trop tôt pour le dire.
    case "inactifs":
      return (
        o.active30 === false &&
        !o.suspendedAt &&
        !o.closureRequestedAt &&
        now.getTime() - o.createdAt.getTime() >= 30 * 24 * 3600 * 1000
      );
    // Bloqué à l'inscription, effacé au bout de 7 jours : à rappeler tout de suite (C14-265).
    case "a-confirmer":
      return !!o.ownerUnconfirmed && !o.suspendedAt;
    case "suspendus":
      return !!o.suspendedAt && !o.closureRequestedAt;
    case "suppression":
      return !!o.closureRequestedAt;
    default:
      return true;
  }
}

const digits = (v: string) => v.replace(/\D/g, "");
/** Recherche tapée en chiffres : le téléphone de celui qui appelle, un SIREN ou un SIRET (quatre chiffres au moins). */
export function matchesNumber(q: string, phones: readonly string[], numbers: readonly string[]): boolean {
  const phone = chiffresTelephone(q);
  if (!phone || digits(q).length < 4) return false;
  return phones.some((p) => chiffresTelephone(p).includes(phone)) || numbers.some((n) => digits(n).includes(digits(q)));
}

/** Nombre de clients par filtre (après la recherche), pour les pastilles. */
export function countClientFilters(orgs: readonly Org[], now: Date = new Date()): Record<ClientFilter, number> {
  const out = {} as Record<ClientFilter, number>;
  for (const f of CLIENT_FILTERS) out[f.key] = orgs.filter((o) => matchesClientFilter(o, f.key, now)).length;
  return out;
}
