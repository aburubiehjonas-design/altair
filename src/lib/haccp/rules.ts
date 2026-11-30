/**
 * Règles HACCP (lot 5) : plages de température par type d'équipement, seuils à réception, fraîcheur des enregistrements.
 * Fonctions pures, sans base de données. Températures en Decimal (jamais de flottant) au dixième de degré.
 * Références : arrêté du 21 décembre 2009 (températures de conservation), guide de bonnes pratiques d'hygiène restauration.
 * Les valeurs proposées sont des valeurs par défaut modifiables équipement par équipement.
 */
import { D } from "@/lib/finance";

export type EquipmentKind = "refrigerateur" | "chambre_positive" | "congelateur" | "chambre_negative" | "vitrine" | "saladette" | "cellule" | "maintien_chaud" | "friteuse"
  | "four" | "cuisson" | "lave_vaisselle" | "hotte" | "machine_cafe" | "machine_glacons" | "climatisation" | "securite" | "autre";

export const EQUIPMENT_KINDS: readonly { code: EquipmentKind; label: string; min: string | null; max: string | null }[] = [
  { code: "refrigerateur", label: "Réfrigérateur", min: "0", max: "4" },
  { code: "chambre_positive", label: "Chambre froide positive", min: "0", max: "3" },
  { code: "congelateur", label: "Congélateur", min: null, max: "-18" },
  { code: "chambre_negative", label: "Chambre froide négative", min: null, max: "-18" },
  { code: "vitrine", label: "Vitrine réfrigérée", min: "0", max: "4" },
  { code: "saladette", label: "Saladette / table réfrigérée", min: "0", max: "4" },
  { code: "cellule", label: "Cellule de refroidissement", min: null, max: "3" },
  { code: "maintien_chaud", label: "Maintien au chaud (bain-marie, étuve)", min: "63", max: null },
  { code: "friteuse", label: "Friteuse (bac à huile)", min: null, max: null },
  { code: "four", label: "Four (mixte, à convection…)", min: null, max: null },
  { code: "cuisson", label: "Piano, plaques, grill, salamandre", min: null, max: null },
  { code: "lave_vaisselle", label: "Lave-vaisselle, lave-verres", min: null, max: null },
  { code: "hotte", label: "Hotte, extraction", min: null, max: null },
  { code: "machine_cafe", label: "Machine à café", min: null, max: null },
  { code: "machine_glacons", label: "Machine à glaçons", min: null, max: null },
  { code: "climatisation", label: "Climatisation, chauffage", min: null, max: null },
  { code: "securite", label: "Sécurité (extincteurs, alarme, désenfumage)", min: null, max: null },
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

/* ──────────────── Nettoyage, check-lists, huiles (étape 2) ──────────────── */

export type CleaningFrequency = "service" | "jour" | "semaine" | "mois";
export const CLEANING_FREQUENCIES: readonly { code: CleaningFrequency; label: string; days: number }[] = [
  { code: "service", label: "Après chaque service", days: 1 },
  { code: "jour", label: "Chaque jour", days: 1 },
  { code: "semaine", label: "Chaque semaine", days: 7 },
  { code: "mois", label: "Chaque mois", days: 30 },
];
export const cleaningFrequencyLabel = (c: string) => CLEANING_FREQUENCIES.find((f) => f.code === c)?.label ?? c;

/** Une tâche de nettoyage est à faire si elle n'a jamais été faite, ou si son dernier passage date d'au moins sa période (jours civils à Paris). */
export function cleaningDue(frequency: string, lastDay: string | null, today: string): boolean {
  if (!lastDay) return true;
  const days = CLEANING_FREQUENCIES.find((f) => f.code === frequency)?.days ?? 1;
  const diff = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${lastDay}T00:00:00Z`)) / 86_400_000);
  return diff >= days;
}

/** Huile de friture : composés polaires ≤ 25 % (décret n° 2008-184), température de friture ≤ 180 °C. */
export const OIL_POLAR_MAX = "25";
export const OIL_TEMP_MAX = "180";
export type OilCheckKind = "controle" | "filtrage" | "changement";
export const OIL_CHECK_KINDS: readonly { code: OilCheckKind; label: string }[] = [
  { code: "controle", label: "Contrôle (température, composés polaires)" },
  { code: "filtrage", label: "Filtrage de l'huile" },
  { code: "changement", label: "Changement d'huile" },
];
export const oilCheckKindLabel = (c: string) => OIL_CHECK_KINDS.find((k) => k.code === c)?.label ?? c;

/** Lit un pourcentage de composés polaires (0 à 100, une décimale). */
export function parsePercent(raw: string): string {
  const v = raw.trim().replace(/\s|%/g, "").replace(",", ".");
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(v)) throw new TemperatureInputError(`Pourcentage illisible : « ${raw} »`);
  const d = new D(v);
  if (d.gt(100)) throw new TemperatureInputError(`Pourcentage supérieur à 100 : « ${raw} »`);
  return d.toDecimalPlaces(1).toFixed(1);
}

export function oilConform(temperature: string | null, polarPct: string | null): { conform: boolean; problems: string[] } {
  const problems: string[] = [];
  if (temperature !== null && new D(temperature).gt(OIL_TEMP_MAX)) problems.push(`température au-dessus de ${OIL_TEMP_MAX} °C`);
  if (polarPct !== null && new D(polarPct).gt(OIL_POLAR_MAX)) problems.push(`composés polaires au-dessus de ${OIL_POLAR_MAX} %`);
  return { conform: problems.length === 0, problems };
}

/** Check-lists types (v0.120 : moment du service et équipe du planning pour l'attribution automatique, points avec photo de preuve). */
export const CHECKLIST_PRESETS: readonly { name: string; moment: "ouverture" | "service" | "fermeture"; team: string; dueBy?: string; photoItems?: readonly number[]; items: readonly string[] }[] = [
  { name: "Ouverture", moment: "ouverture", team: "Cuisine", items: [
    "Tenue propre complète, cheveux attachés, mains lavées",
    "Températures des frigos et congélateurs relevées",
    "Lave-mains approvisionnés (savon, essuie-mains jetables)",
    "Plans de travail nettoyés et désinfectés",
    "DLC des produits entamés vérifiées, produits périmés retirés",
    "Aucun nuisible ni trace de nuisible constaté",
    "Poubelles vides et propres, sacs en place",
  ] },
  { name: "Fermeture", moment: "fermeture", team: "Cuisine", photoItems: [6], items: [
    "Produits entamés filmés, étiquetés (date d'ouverture) et rangés au froid",
    "Restes et préparations refroidis et étiquetés",
    "Plans de travail, matériel et sols nettoyés",
    "Plonge terminée, lave-vaisselle vidé et ouvert",
    "Friteuses éteintes, huile filtrée ou couverte",
    "Poubelles sorties",
    "Portes des chambres froides fermées, gaz et feux éteints",
  ] },
  { name: "Ouverture salle", moment: "ouverture", team: "Salle", items: [
    "Salle aérée, lumières et musique allumées",
    "Tables dressées et propres, chaises en place",
    "Toilettes propres et approvisionnées (savon, papier)",
    "Terrasse installée (si ouverte)",
    "Ardoise et menu du jour à jour, allergènes affichés",
    "Terminal de paiement et caisse allumés, fond de caisse vérifié",
  ] },
  { name: "Fermeture salle", moment: "fermeture", team: "Salle", photoItems: [5], items: [
    "Tables débarrassées et nettoyées",
    "Sols balayés",
    "Terrasse rentrée et attachée",
    "Comptage de caisse fait (Service › Caisse)",
    "Lumières, musique et climatisation éteintes",
    "Portes et fenêtres fermées, alarme activée",
  ] },
];

/* ──────────────── Traçabilité et températures produit (étape 3) ──────────────── */

export const TRACE_USAGES = [
  { code: "reception", label: "Réception" },
  { code: "ouverture", label: "Ouverture / entame" },
  { code: "production", label: "Utilisé en production" },
] as const;
export type TraceUsage = (typeof TRACE_USAGES)[number]["code"];
export const traceUsageLabel = (c: string) => TRACE_USAGES.find((u) => u.code === c)?.label ?? c;

/**
 * Températures produit (arrêté du 21 décembre 2009, annexe IV) :
 * refroidissement de +63 °C à moins de +10 °C en moins de 2 heures ; remise en température à +63 °C au moins en moins d'une heure ;
 * contrôle à cœur : chaud ≥ +63 °C, froid ≤ +3 °C.
 */
export type ProductTempKind = "refroidissement" | "remise_en_temperature" | "coeur_chaud" | "coeur_froid";
export const PRODUCT_TEMP_KINDS: readonly { code: ProductTempKind; label: string; twoStep: boolean; rule: string }[] = [
  { code: "refroidissement", label: "Refroidissement rapide", twoStep: true, rule: "de 63 °C à moins de 10 °C en moins de 2 h" },
  { code: "remise_en_temperature", label: "Remise en température", twoStep: true, rule: "63 °C au moins en moins d'1 h" },
  { code: "coeur_chaud", label: "Température à cœur (chaud)", twoStep: false, rule: "63 °C au moins" },
  { code: "coeur_froid", label: "Température à cœur (froid)", twoStep: false, rule: "3 °C au plus" },
];
export const productTempKindLabel = (c: string) => PRODUCT_TEMP_KINDS.find((k) => k.code === c)?.label ?? c;

export function productTempCheck(kind: ProductTempKind, startTemp: string, endTemp: string | null, minutes: number | null): { conform: boolean; problems: string[] } {
  const p: string[] = [];
  const s = new D(startTemp);
  if (kind === "coeur_chaud" && s.lt(63)) p.push("moins de 63 °C à cœur");
  if (kind === "coeur_froid" && s.gt(3)) p.push("plus de 3 °C à cœur");
  if (kind === "refroidissement") {
    if (endTemp !== null && !new D(endTemp).lt(10)) p.push("pas descendu sous 10 °C");
    if (minutes !== null && minutes > 120) p.push("plus de 2 h de refroidissement");
  }
  if (kind === "remise_en_temperature") {
    if (endTemp !== null && new D(endTemp).lt(63)) p.push("moins de 63 °C atteints");
    if (minutes !== null && minutes > 60) p.push("plus d'1 h de remise en température");
  }
  return { conform: p.length === 0, problems: p };
}

export type ChecklistDue = "faite" | "a_faire" | "en_retard";
/** État du jour d'une check-list : faite, à faire, ou en retard si l'heure limite (« HH:MM », Paris) est passée. */
export function checklistDue(dueBy: string | null, doneToday: boolean, nowHHMM: string): ChecklistDue {
  if (doneToday) return "faite";
  return dueBy && nowHHMM >= dueBy ? "en_retard" : "a_faire";
}
