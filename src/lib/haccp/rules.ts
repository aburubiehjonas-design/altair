/**
 * Règles HACCP (lot 5) : plages de température par type d'équipement, seuils à réception, fraîcheur des enregistrements.
 * Fonctions pures, sans base de données. Températures en Decimal (jamais de flottant) au dixième de degré.
 * Références : arrêté du 21 décembre 2009 (températures de conservation), guide de bonnes pratiques d'hygiène restauration.
 * Les valeurs proposées sont des valeurs par défaut modifiables équipement par équipement.
 */
import { D } from "@/lib/finance";

export type EquipmentKind = "refrigerateur" | "chambre_positive" | "congelateur" | "chambre_negative" | "vitrine" | "saladette" | "cellule" | "maintien_chaud" | "autre";

export const EQUIPMENT_KINDS: readonly { code: EquipmentKind; label: string; min: string | null; max: string | null }[] = [
  { code: "refrigerateur", label: "Réfrigérateur", min: "0", max: "4" },
  { code: "chambre_positive", label: "Chambre froide positive", min: "0", max: "3" },
  { code: "congelateur", label: "Congélateur", min: null, max: "-18" },
  { code: "chambre_negative", label: "Chambre froide négative", min: null, max: "-18" },
  { code: "vitrine", label: "Vitrine réfrigérée", min: "0", max: "4" },
  { code: "saladette", label: "Saladette / table réfrigérée", min: "0", max: "4" },
  { code: "cellule", label: "Cellule de refroidissement", min: null, max: "3" },
  { code: "maintien_chaud", label: "Maintien au chaud (bain-marie, étuve)", min: "63", max: null },
  { code: "autre", label: "Autre", min: null, max: null },
];
export const equipmentKindLabel = (c: string) => EQUIPMENT_KINDS.find((k) => k.code === c)?.label ?? c;

/** Catégories de produits contrôlés à réception, avec la température maximale réglementaire (°C). */
export type ReceptionCategory = "viande_hachee" | "poisson" | "viande" | "volaille" | "frais" | "laitier" | "surgele" | "glace" | "ambiant";
export const RECEPTION_CATEGORIES: readonly { code: ReceptionCategory; label: string; max: string | null }[] = [
  { code: "viande_hachee", label: "Viande hachée, préparations de viande", max: "2" },
  { code: "poisson", label: "Poissons, crustacés, coquillages frais", max: "2" },
  { code: "viande", label: "Viandes fraîches, abats", max: "4" },
  { code: "volaille", label: "Volailles, lapins", max: "4" },
  { code: "frais", label: "Produits frais (plats cuisinés, ovoproduits, 4e/5e gamme)", max: "4" },
  { code: "laitier", label: "Produits laitiers frais, fromages à la coupe", max: "8" },
  { code: "surgele", label: "Surgelés", max: "-18" },
  { code: "glace", label: "Glaces, crèmes glacées", max: "-18" },
  { code: "ambiant", label: "Épicerie, sec, ambiant (pas de température)", max: null },
];
export const receptionCategoryLabel = (c: string) => RECEPTION_CATEGORIES.find((k) => k.code === c)?.label ?? c;

export class TemperatureInputError extends Error {}

/** Lit une température saisie (« -18 », « −18,5 », « 3.2 », « +4 ») et la normalise au dixième : « -18.5 ». */
export function parseTemperature(raw: string): string {
  const v = raw.trim().replace(/\s/g, "").replace(/[−–]/g, "-").replace(",", ".").replace(/°C?$/i, "");
  if (!/^[+-]?\d{1,3}(\.\d{1,2})?$/.test(v)) throw new TemperatureInputError(`Température illisible : « ${raw} »`);
  const d = new D(v);
  if (d.lt(-60) || d.gt(300)) throw new TemperatureInputError(`Température hors limites (−60 à 300 °C) : « ${raw} »`);
  return d.toDecimalPlaces(1).toFixed(1);
}

/** Conforme si min ≤ t ≤ max (bornes absentes = pas de limite). */
export function isConform(temperature: string, min: string | null | undefined, max: string | null | undefined): boolean {
  const t = new D(temperature);
  if (min != null && t.lt(min)) return false;
  if (max != null && t.gt(max)) return false;
  return true;
}

/** Plage lisible : « 0 à 4 °C », « ≤ −18 °C », « ≥ 63 °C », « sans limite ». */
export function formatRange(min: string | null | undefined, max: string | null | undefined): string {
  const f = (v: string) => formatTemperature(v, false);
  if (min != null && max != null) return `${f(min)} à ${f(max)} °C`;
  if (max != null) return `≤ ${f(max)} °C`;
  if (min != null) return `≥ ${f(min)} °C`;
  return "sans limite";
}

/** « -18.5 » → « −18,5 °C » (signe moins typographique, virgule décimale). */
export function formatTemperature(v: string, unit = true): string {
  const d = new D(v);
  const s = d.abs().toDecimalPlaces(1).toString().replace(".", ",");
  return `${d.lt(0) ? "−" : ""}${s}${unit ? " °C" : ""}`;
}

/** Fraîcheur du dernier enregistrement : vert < 2 jours, orange < 4 jours, rouge au-delà, manquant si aucun. */
export type Freshness = "ok" | "late" | "overdue" | "missing";
export function freshness(last: Date | null, now: Date = new Date()): Freshness {
  if (!last) return "missing";
  const days = (now.getTime() - last.getTime()) / 86_400_000;
  return days < 2 ? "ok" : days < 4 ? "late" : "overdue";
}
export const FRESHNESS_LABEL: Record<Freshness, string> = { ok: "À jour", late: "En retard", overdue: "Très en retard", missing: "Donnée manquante" };

/** Une date de livraison est conforme si la DLC n'est pas dépassée à la réception. */
export const dlcExpired = (dlc: string, onDate: string) => dlc < onDate;
