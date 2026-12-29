/**
 * Règles HACCP (lot 5) : plages de température par type d'équipement, seuils à réception, fraîcheur des enregistrements.
 * Fonctions pures, sans base de données. Températures en Decimal (jamais de flottant) au dixième de degré.
 * Références : arrêté du 21 décembre 2009 (températures de conservation), guide de bonnes pratiques d'hygiène restauration.
 * Les valeurs proposées sont des valeurs par défaut modifiables équipement par équipement.
 */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { D } from "@/lib/finance/decimal";
import { toMinutes } from "./now";

export type EquipmentKind =
  | "refrigerateur"
  | "chambre_positive"
  | "congelateur"
  | "chambre_negative"
  | "vitrine"
  | "saladette"
  | "cellule"
  | "maintien_chaud"
  | "friteuse"
  | "four"
  | "cuisson"
  | "lave_vaisselle"
  | "hotte"
  | "machine_cafe"
  | "machine_glacons"
  | "climatisation"
  | "securite"
  | "autre";

export const EQUIPMENT_KINDS: readonly {
  code: EquipmentKind;
  label: string;
  min: string | null;
  max: string | null;
}[] = [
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

/**
 * Catégories de produits contrôlés à réception, avec la température maximale (°C) et sa source :
 * « arrêté » = arrêté du 21 décembre 2009 (annexe I) ; « référence » = valeur usuelle des guides de bonnes pratiques,
 * modifiable ; « étiquette » = la température fixée par le fabricant prime (valeur indiquée par défaut).
 */
export type ReceptionCategory =
  | "viande_hachee"
  | "poisson"
  | "viande"
  | "abats"
  | "volaille"
  | "plat_prepare"
  | "frais"
  | "laitier"
  | "surgele"
  | "glace"
  | "ambiant"
  | "frais_global"
  | "autres";
export type ThresholdBasis = "arrete" | "reference" | "etiquette";
export const THRESHOLD_BASIS_LABELS: Record<ThresholdBasis, string> = {
  arrete: "arrêté du 21 décembre 2009",
  reference: "valeur de référence des guides de bonnes pratiques",
  etiquette: "température de l'étiquette du fabricant (valeur par défaut)",
};
export const RECEPTION_CATEGORIES: readonly {
  code: ReceptionCategory;
  label: string;
  max: string | null;
  basis: ThresholdBasis | null;
}[] = [
  { code: "viande_hachee", label: "Viande hachée, préparations de viande", max: "2", basis: "arrete" },
  { code: "poisson", label: "Poissons, crustacés, coquillages frais", max: "2", basis: "reference" },
  { code: "viande", label: "Viandes fraîches (découpe)", max: "4", basis: "reference" },
  { code: "abats", label: "Abats", max: "3", basis: "arrete" },
  { code: "volaille", label: "Volailles, lapins", max: "4", basis: "reference" },
  { code: "plat_prepare", label: "Plats cuisinés et préparations élaborés à l'avance", max: "3", basis: "arrete" },
  { code: "frais", label: "Ovoproduits, 4e et 5e gamme", max: "4", basis: "reference" },
  { code: "laitier", label: "Produits laitiers frais, fromages à la coupe", max: "8", basis: "etiquette" },
  { code: "surgele", label: "Surgelés", max: "-18", basis: "arrete" },
  { code: "glace", label: "Glaces, crèmes glacées", max: "-18", basis: "arrete" },
  { code: "ambiant", label: "Épicerie, sec, ambiant (pas de température)", max: null, basis: null },
  // Réception simplifiée (v0.350) : une température pour l'ensemble des produits frais de la livraison, et « Autres » sans seuil.
  { code: "frais_global", label: "Produits frais de la livraison", max: "4", basis: "reference" },
  { code: "autres", label: "Autres produits (température relevée sans seuil)", max: null, basis: null },
];

/**
 * Réception simplifiée (v0.350, demande du porteur 12/12/2026) : catégories livrées cochées à l'étape 1, et la température
 * demandée à l'étape 2. Frais et surgelé : une température obligatoire pour l'ensemble ; sec : aucune ; autres : facultative.
 */
export type ReceptionGoods = "frais" | "surgele" | "sec" | "autres";
export const RECEPTION_GOODS: readonly {
  code: ReceptionGoods;
  label: string;
  tempLabel: string | null;
  category: ReceptionCategory | null;
  required: boolean;
}[] = [
  { code: "frais", label: "Frais", tempLabel: "Température produits frais", category: "frais_global", required: true },
  { code: "surgele", label: "Surgelé", tempLabel: "Température surgelés", category: "surgele", required: true },
  { code: "sec", label: "Sec", tempLabel: null, category: null, required: false },
  {
    code: "autres",
    label: "Autres",
    tempLabel: "Température autres produits (facultatif)",
    category: "autres",
    required: false,
  },
];
/**
 * HACCP-05 (v0.546) : produits d'une commande qui ont leur propre seuil à réception (viande hachée ≤ 2 °C, arrêté du
 * 21/12/2009 ; poisson frais ≤ 2 °C). Reconnus au nom du produit ; null si rien de tel.
 */
const COLD_STRICT: readonly { category: "viande_hachee" | "poisson"; re: RegExp }[] = [
  { category: "viande_hachee", re: /\bhache(e|s|es)?\b|\bchair a saucisse|\btartares?\b/ },
  {
    category: "poisson",
    re: /\b(poissons?|saumons?|cabillauds?|morues?|thons?|dorades?|daurades?|merlus?|merlans?|colins?|lieus?|eglefins?|haddocks?|lottes?|baudroies?|rougets?|raies?|turbots?|barbues?|limandes?|carrelets?|plies?|soles?|maquereaux?|sardines?|harengs?|anchois|truites?|omble|sandres?|brochets?|espadons?|bars?|loups?|mulets?|anguilles?|congres?|eperlans?|saint[- ]pierre|crevettes?|gambas|moules?|palourdes?|coques?|bulots?|bigorneaux?|couteaux? (vivants?|de mer|frais)|oursins?|huitres?|langoustines?|langoustes?|homards?|crabes?|tourteaux?|araignees? de mer|ecrevisses?|saint[- ]jacques|petoncles?|calamars?|encornets?|seiches?|poulpes?|pieuvres?|crustaces?|coquillages?)\b/,
  },
];
/** Même nom, mais produit qui ne se garde pas à 2 °C : surgelé, conserve, sec, sauce, ou autre chose qu'un poisson. */
const NOT_FRESH =
  /surgel|congel|\bconserves?\b|\bboites?\b|\bbocal|\bbocaux\b|\bappertise|\bfume(e|s|es)?\b|\bseche(e|s|es)?\b|\ba l.huile\b|\bau naturel\b|\bsauce\b|\bfumet\b|\barome\b|\bterrines?\b|\brillettes?\b|\bmoules? a\b|\bmoules? (silicone|inox|papier|gateau|tarte)|\bcoques? (de|en|macaron|meringue|noix)|\bsoupes?\b|\bbouillons?\b|\bbisques?\b|\boeufs? de\b|\bpane(e|s|es)?\b|\bfromager\b|\beponges?\b|\bde boeuf merlan|\bmerlan de boeuf/;
/** « Persil haché », « ail haché », « Tartare ail et fines herbes » : hachés, mais pas de la viande. */
const NOT_MEAT =
  /\b(ail|persil|oignons?|echalotes?|ciboulette|coriandre|basilic|herbes?|epinards?|legumes?|tomates?|champignons?|olives?|noix|noisettes?|amandes?|pistaches?|algues?|betteraves?|avocats?|vegetal(e|es)?|vegetariens?|saumons?|thons?|dorades?|daurades?|bars?)\b/;
const plainName = (n: string) =>
  n
    .toLowerCase()
    .replace(/œ/g, "oe")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
/** Le nom est comparé sans accents : « Bœuf haché » n'était pas reconnu (en JavaScript, « é » n'est pas une lettre pour `\b`). */
export function strictColdCategories(names: readonly string[]): ("viande_hachee" | "poisson")[] {
  const plain = names.map(plainName).filter((n) => !NOT_FRESH.test(n));
  return COLD_STRICT.filter((c) =>
    plain.some((n) => c.re.test(n) && !(c.category === "viande_hachee" && NOT_MEAT.test(n))),
  ).map((c) => c.category);
}
export const receptionGoodsLabel = (c: string) => RECEPTION_GOODS.find((g) => g.code === c)?.label ?? c;
export const EXTRA_CONTROL_LABELS: Record<string, string> = {
  frais_global: "Frais",
  surgele: "Surgelé",
  poisson: "Poisson",
  viande_hachee: "Viande hachée",
};
/**
 * Plages conseillées selon le contenu d'une enceinte froide (le réglage par défaut d'un réfrigérateur, 0 à 4 °C, ne convient pas
 * à tout) : à appliquer équipement par équipement.
 */
export const COLD_CONTENT_HINT =
  "Réglez la plage selon le contenu : viande hachée et poisson frais 0 à 2 °C, plats et préparations élaborés à l'avance 0 à 3 °C, autres produits frais 0 à 4 °C.";
export const receptionCategoryLabel = (c: string) => RECEPTION_CATEGORIES.find((k) => k.code === c)?.label ?? c;

export class TemperatureInputError extends Error {}

/** Lit une température saisie (« -18 », « −18,5 », « 3.2 », « +4 ») et la normalise au dixième : « -18.5 ». */
export function parseTemperature(raw: string): string {
  const saisie = raw.trim();
  const v = typedNumber(saisie.length > 60 ? saisie : saisie.replace(/\s*°\s*C?$/i, ""), "");
  if (!v) throw new TemperatureInputError("Température manquante : tapez un nombre, par exemple 3,5.");
  if (!/^[+-]?\d{1,3}(\.\d{1,2})?$/.test(v))
    throw new TemperatureInputError(`Température illisible : « ${raw.slice(0, 60)} »`);
  const d = new D(v);
  if (d.lt(-60) || d.gt(300)) throw new TemperatureInputError(`Température hors limites (−60 à 300 °C) : « ${raw} »`);
  return d.toDecimalPlaces(1).toFixed(1);
}

/** Conforme si min ≤ t ≤ max (bornes absentes = pas de limite). */
export function isConform(
  temperature: string,
  min: string | null | undefined,
  max: string | null | undefined,
): boolean {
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

/**
 * Fraîcheur du dernier enregistrement : vert < 2 jours, orange < 4 jours, rouge au-delà, manquant si aucun.
 * `closedDays` : jours fermés depuis, qui ne comptent pas (C01-356). Les huiles se jugent à la semaine (`WEEKLY_LIMITS`).
 */
export type Freshness = "ok" | "late" | "overdue" | "missing";
export const WEEKLY_LIMITS = [7, 14] as const;
export function freshness(
  last: Date | null,
  now: Date = new Date(),
  closedDays = 0,
  [ok, late]: readonly [number, number] = [2, 4],
): Freshness {
  if (!last) return "missing";
  const days = (now.getTime() - last.getTime()) / 86_400_000 - closedDays;
  return days < ok ? "ok" : days < late ? "late" : "overdue";
}
export const FRESHNESS_LABEL: Record<Freshness, string> = {
  ok: "À jour",
  late: "En retard",
  overdue: "Très en retard",
  missing: "Donnée manquante",
};

/** Une date de livraison est conforme si la DLC n'est pas dépassée à la réception. */
export const dlcExpired = (dlc: string, onDate: string) => dlc < onDate;

/* ──────────────── Nettoyage, listes de contrôle, huiles (étape 2) ──────────────── */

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

/**
 * Poste de la semaine ou du mois oublié (C01-353) : sa période est passée depuis plus de 3 ou 7 jours, comptés du dernier
 * passage, ou de la création s'il n'a jamais été fait. Un poste quotidien se juge jour par jour, pas ici.
 * `closedBetween` : jours de fermeture exceptionnelle entre les deux dates, qui ne comptent pas (C01-355).
 */
export function cleaningForgotten(
  frequency: string,
  lastDay: string | null,
  createdDay: string,
  today: string,
  closedBetween: (from: string, to: string) => number = () => 0,
) {
  const max = { semaine: 10, mois: 37 }[frequency];
  if (!max) return false;
  const from = lastDay ?? createdDay;
  const age = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
  return age > max && age - closedBetween(from, today) > max;
}

/**
 * « Après chaque service » (HACCP-03, v0.546) : un passage pour le midi et un pour le soir. Un passage fait avant
 * `SERVICE_SPLIT` couvre le midi ; s'il y a un service du soir (quelqu'un au planning après 18 h), un nouveau passage est
 * demandé à partir de `SERVICE_SPLIT`. `lastAt` : dernier passage « AAAA-MM-JJ HH:MM » à Paris.
 */
export const SERVICE_SPLIT = "17:00";
export function cleaningDueNow(
  frequency: string,
  lastAt: string | null,
  today: string,
  nowHHMM: string,
  eveningService: boolean,
): boolean {
  return (
    eveningPassDue(frequency, lastAt, today, nowHHMM, eveningService) ||
    cleaningDue(frequency, lastAt ? lastAt.slice(0, 10) : null, today)
  );
}

/** Le passage du midi est fait et celui du soir est demandé (même règle que ci-dessus). */
export const eveningPassDue = (
  frequency: string,
  lastAt: string | null,
  today: string,
  nowHHMM: string,
  eveningService: boolean,
): boolean =>
  frequency === "service" &&
  eveningService &&
  nowHHMM >= SERVICE_SPLIT &&
  lastAt?.slice(0, 10) === today &&
  lastAt.slice(11, 16) < SERVICE_SPLIT;

/**
 * Huile de friture : composés polaires ≤ 25 % (limite réglementaire de dégradation des huiles), température de friture ≤ 180 °C
 * (recommandation des services de contrôle, pas un seuil fixé par un texte).
 */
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
  const v = typedNumber(raw, "%");
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(v)) throw new TemperatureInputError(`Pourcentage illisible : « ${raw} »`);
  const d = new D(v);
  if (d.gt(100)) throw new TemperatureInputError(`Pourcentage supérieur à 100 : « ${raw} »`);
  return d.toDecimalPlaces(1).toFixed(1);
}

export function oilConform(
  temperature: string | null,
  polarPct: string | null,
): { conform: boolean; problems: string[] } {
  const problems: string[] = [];
  if (temperature !== null && new D(temperature).gt(OIL_TEMP_MAX))
    problems.push(`température au-dessus de ${OIL_TEMP_MAX} °C`);
  if (polarPct !== null && new D(polarPct).gt(OIL_POLAR_MAX))
    problems.push(`composés polaires au-dessus de ${OIL_POLAR_MAX} %`);
  return { conform: problems.length === 0, problems };
}

/* ──────────────── Traçabilité et températures produit (étape 3) ──────────────── */

export const TRACE_USAGES = [
  { code: "reception", label: "Réception" },
  { code: "ouverture", label: "Ouverture / entame" },
  { code: "production", label: "Utilisé en production" },
  { code: "decongelation", label: "Mis à décongeler" },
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
  {
    code: "refroidissement",
    label: "Refroidissement rapide",
    twoStep: true,
    rule: "de 63 °C à moins de 10 °C en moins de 2 h",
  },
  {
    code: "remise_en_temperature",
    label: "Remise en température",
    twoStep: true,
    rule: "63 °C au moins en moins d'1 h",
  },
  { code: "coeur_chaud", label: "Température à cœur (chaud)", twoStep: false, rule: "63 °C au moins" },
  { code: "coeur_froid", label: "Température à cœur (froid)", twoStep: false, rule: "3 °C au plus" },
];
export const productTempKindLabel = (c: string) => PRODUCT_TEMP_KINDS.find((k) => k.code === c)?.label ?? c;

export function productTempCheck(
  kind: ProductTempKind,
  startTemp: string,
  endTemp: string | null,
  minutes: number | null,
): { conform: boolean; problems: string[] } {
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
/** État du jour d'une liste de contrôle : faite, à faire, ou en retard si l'heure limite (« HH:MM », Paris) est passée. */
export function checklistDue(dueBy: string | null, doneToday: boolean, nowHHMM: string): ChecklistDue {
  if (doneToday) return "faite";
  return dueBy && toMinutes(nowHHMM) >= toMinutes(dueBy) ? "en_retard" : "a_faire";
}

/** Faute d'année (« 2062 » ou « 2006 » pour « 2026 ») : une DLC ou une DDM saisie est à moins de dix ans du jour (tour 20). */
export const DLC_TROP_LOIN = "Date à plus de 10 ans d'aujourd'hui : vérifiez l'année.";
export const dlcTropLoin = (day: string, now: Date = new Date()) =>
  Math.abs(Number(day.slice(0, 4)) - now.getUTCFullYear()) > 10;
