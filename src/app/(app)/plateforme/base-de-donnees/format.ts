/** Mises en forme partagées des pages Admin ALTAIR › Base de données. */
export { num } from "../tabs";
export function bytes(n: number): string {
  if (n < 1024) return `${n} o`;
  const units = ["Ko", "Mo", "Go", "To"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toLocaleString("fr-FR", { maximumFractionDigits: v < 10 ? 1 : 0 })} ${units[i]}`;
}
export const READ_ONLY_NOTE =
  "Lecture seule (la base refuse toute écriture depuis ces pages) · données personnelles jamais affichées · chaque fiche ouverte est inscrite au journal.";
/** Canal d'une écriture du journal, en clair (Sources et Qui a fait quoi). */
export const CHANNEL: Record<string, string> = {
  web: "Site (saisie ou clic)",
  systeme: "Automatique (planificateur, synchronisations)",
  planificateur: "Automatique (rappel à heure fixe)",
  assistance: "Assistance ALTAIR",
  tablette: "Tablette",
  api: "API",
  import: "Import",
};
/** Le même canal en un mot, pour les listes serrées (le libellé complet reste sur la page Sources). */
export const CHANNEL_SHORT: Record<string, string> = {
  web: "Site",
  systeme: "Automatique",
  planificateur: "Automatique",
  assistance: "Assistance",
  tablette: "Tablette",
  api: "API",
  import: "Import",
};

const TYPES: Record<string, string> = {
  uuid: "Identifiant",
  text: "Texte",
  "character varying": "Texte",
  integer: "Nombre entier",
  bigint: "Nombre entier",
  smallint: "Nombre entier",
  numeric: "Nombre exact",
  "double precision": "Nombre",
  real: "Nombre",
  boolean: "Oui ou non",
  date: "Date",
  "timestamp with time zone": "Date et heure",
  "timestamp without time zone": "Date et heure",
  "time without time zone": "Heure",
  jsonb: "Données groupées",
  json: "Données groupées",
  ARRAY: "Liste",
  bytea: "Fichier",
  inet: "Adresse réseau",
};
/** Type PostgreSQL d'une colonne, en mots. Un type propre à ALTAIR est une liste de choix fermée. */
export const typeFr = (type: string) => TYPES[type.replace(/\(.*\)$/, "")] ?? "Choix dans une liste";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Un identifiant de 36 caractères n'apprend rien de plus que ses 8 premiers : la valeur entière reste au survol. */
export const shortId = (v: string) => (UUID.test(v) ? v.slice(0, 8) : v);
export const shortCell = (v: string) => (UUID.test(v) ? `${v.slice(0, 8)}…` : v);

/** Aperçu d'une table : colonnes qui disent quelque chose, et celles qui sont vides sur toutes les lignes (nommées sous le tableau). */
export function splitPreview(columns: { name: string }[], preview: string[][]): { shown: number[]; empty: string[] } {
  const filled = (j: number) => preview.some((r) => r[j] !== "—");
  return {
    shown: columns.flatMap((_, j) => (filled(j) ? [j] : [])),
    empty: columns.flatMap((c, j) => (filled(j) ? [] : [c.name])),
  };
}
/** Titre d'une ligne d'aperçu sur téléphone : son nom ou son action, son client, sa date et son identifiant ; à défaut, son rang. */
export function rowTitle(columns: { name: string }[], row: string[], i: number): string {
  const at = (name: string) => {
    const v = row[columns.findIndex((c) => c.name === name)];
    return v && !/^(—|••••|\[.*\])$/.test(v) ? shortCell(v) : null;
  };
  const what = at("name") ?? at("label") ?? at("action") ?? at("status") ?? at("kind") ?? at("type");
  return [what, at("organization_id"), at("created_at"), at("id")].filter(Boolean).join(" · ") || `Ligne ${i + 1}`;
}
