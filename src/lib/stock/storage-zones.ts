/**
 * Zones de stockage de l'inventaire (v0.393, lot 4 Achats) : l'équipe compte zone par zone (chambre froide, réserve, bar,
 * cave…) et la valeur du stock se lit par zone. La zone vient de la fiche produit (texte libre, modifiable) ; ces zones
 * sont proposées d'office, le restaurant peut en ajouter d'autres.
 */
import { Money } from "@/lib/finance";

export const DEFAULT_STORAGE_ZONES = ["Chambre froide", "Congélateur", "Réserve", "Bar", "Cave"] as const;
export const NO_ZONE = "Sans zone";

/** Zone affichée d'un produit : texte nettoyé, « Sans zone » si vide. */
export function zoneOf(zone: string | null | undefined): string {
  const z = (zone ?? "").trim().replace(/\s+/g, " ");
  return z || NO_ZONE;
}

/** Ordre d'affichage : zones proposées d'abord (dans leur ordre), puis les autres par ordre alphabétique, « Sans zone » à la fin. */
export function compareZones(a: string, b: string): number {
  if (a === b) return 0;
  if (a === NO_ZONE) return 1;
  if (b === NO_ZONE) return -1;
  const ia = DEFAULT_STORAGE_ZONES.findIndex((z) => z.toLowerCase() === a.toLowerCase());
  const ib = DEFAULT_STORAGE_ZONES.findIndex((z) => z.toLowerCase() === b.toLowerCase());
  if (ia >= 0 && ib >= 0) return ia - ib;
  if (ia >= 0) return -1;
  if (ib >= 0) return 1;
  return a.localeCompare(b, "fr");
}

/** Zones à proposer dans un champ : zones par défaut + zones déjà utilisées par le restaurant, sans doublon (casse ignorée). */
export function zoneOptions(used: readonly (string | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const z of [...DEFAULT_STORAGE_ZONES, ...used]) {
    const v = zoneOf(z);
    if (v === NO_ZONE || out.some((x) => x.toLowerCase() === v.toLowerCase())) continue;
    out.push(v);
  }
  return out.sort(compareZones);
}

export interface ZoneTotal {
  zone: string;
  value: Money | null;
  lines: number;
  missing: number;
}

/**
 * Valeur du stock par zone. Une ligne sans valeur n'entre pas dans le total et est comptée dans `missing` ; une zone dont
 * aucune ligne n'est valorisée vaut null (« Donnée manquante »), jamais 0.
 */
export function totalsByZone(lines: readonly { zone: string | null | undefined; value: string | null }[]): ZoneTotal[] {
  const by = new Map<string, { value: Money; lines: number; missing: number }>();
  for (const l of lines) {
    const z = zoneOf(l.zone);
    const key = [...by.keys()].find((k) => k.toLowerCase() === z.toLowerCase()) ?? z;
    const cur = by.get(key) ?? { value: Money.zero(), lines: 0, missing: 0 };
    cur.lines += 1;
    if (l.value === null) cur.missing += 1;
    else cur.value = cur.value.add(Money.of(l.value));
    by.set(key, cur);
  }
  return [...by.entries()]
    .map(([zone, v]) => ({ zone, value: v.lines > v.missing ? v.value : null, lines: v.lines, missing: v.missing }))
    .sort((a, b) => compareZones(a.zone, b.zone));
}
