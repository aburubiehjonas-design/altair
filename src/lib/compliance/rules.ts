/**
 * Socle de conformité (lot 11, v0.86) : règles pures, sans accès à la base.
 *
 * Règles non négociables (CLAUDE.md, ADR-092 à ADR-095) :
 * - ALTAIR n'invente aucune obligation, aucun délai, aucun seuil ni aucune sanction. Une obligation n'est présentée comme
 *   une exigence (« requirement ») que si elle est validée par un professionnel ET activée.
 * - L'état par défaut d'un élément pour un établissement est « non vérifiable » ; le mot « conforme » n'est jamais employé.
 * - Les alertes RH s'appuient sur les dates saisies par le restaurateur, avec un texte neutre ; le délai légal n'est cité que
 *   si l'obligation liée est validée et active (texte saisi à la validation, avec le nom du validateur).
 */
import { dueState } from "@/lib/business-docs/rules";

export const DOMAINS = [
  { code: "hygiene", label: "Hygiène et sécurité alimentaire" },
  { code: "social", label: "Social et ressources humaines" },
  { code: "securite", label: "Sécurité, ERP et accessibilité" },
  { code: "fiscal", label: "Fiscal et caisse" },
  { code: "affichage", label: "Affichages" },
  { code: "licences", label: "Licences et autorisations" },
  { code: "consommateurs", label: "Information des consommateurs" },
  { code: "environnement", label: "Environnement et déchets" },
  { code: "donnees_personnelles", label: "Données personnelles" },
] as const;
export type Domain = (typeof DOMAINS)[number]["code"];
export const domainLabel = (c: string) => DOMAINS.find((d) => d.code === c)?.label ?? c;

/** Libellés repris de docs/produit/ALTAIR_MASTER_PLAN.md §15.8 (aucune règle d'attribution n'est déduite par ALTAIR). */
export const ALCOHOL_LICENCES = [
  { code: "aucune", label: "Aucune licence (pas de vente d'alcool)" },
  { code: "petite_licence_restaurant", label: "Petite licence restaurant" },
  { code: "licence_restaurant", label: "Licence restaurant" },
  { code: "licence_3", label: "Licence III" },
  { code: "licence_4", label: "Licence IV" },
  { code: "petite_licence_emporter", label: "Petite licence à emporter" },
  { code: "licence_emporter", label: "Licence à emporter" },
  { code: "inconnue", label: "Je ne sais pas" },
] as const;
export const alcoholLicenceLabel = (c: string | null) =>
  c ? (ALCOHOL_LICENCES.find((l) => l.code === c)?.label ?? c) : "Non renseignée";

export const ERP_CATEGORIES = ["1", "2", "3", "4", "5"] as const;

export const ESTABLISHMENT_KINDS = ["restaurant", "brasserie", "cafe", "bar", "autre"] as const;

export const PROFILE_FLAGS = [
  "terrace",
  "alcohol_licence",
  "music",
  "cameras",
  "fryer",
  "takeaway",
  "delivery",
  "erp_known",
  "employees",
  "minors",
  "foreign_workers",
] as const;
export type ProfileFlag = (typeof PROFILE_FLAGS)[number];

/**
 * Conditions d'applicabilité, en données. Toute condition saisie au catalogue est une PROPOSITION à confirmer.
 * `minHeadcount` existe pour une validation future : aucun seuil d'effectif n'est saisi tant qu'il n'est pas documenté.
 */
export interface ApplicabilityRule {
  kinds?: string[];
  requires?: string[];
  idcc?: string[];
  minHeadcount?: number;
}

export interface RegulatoryProfile {
  onSite: boolean | null;
  takeaway: boolean | null;
  delivery: boolean | null;
  seatingCapacity: number | null;
  erpCategory: string | null;
  erpType: string | null;
  headcountDeclared: number | null;
  alcoholLicence: string | null;
  terrace: boolean | null;
  music: boolean | null;
  cameras: boolean | null;
  fryer: boolean | null;
  minorsEmployed: boolean | null;
  foreignWorkers: boolean | null;
  franchise: boolean | null;
  notes: string | null;
}

/**
 * Drapeaux d'applicabilité déduits du profil saisi (null = inconnu).
 * `employees` : vrai dès qu'ALTAIR compte un contrat actif ou que l'effectif déclaré est > 0 ; faux seulement si le profil
 * déclare 0 et qu'aucun contrat n'est actif.
 */
export function profileFlags(
  profile: RegulatoryProfile | null,
  opts: { activeContracts: number },
): Record<ProfileFlag, boolean | null> {
  const p = profile;
  const licence = p?.alcoholLicence ?? null;
  const declared = p?.headcountDeclared ?? null;
  return {
    terrace: p?.terrace ?? null,
    alcohol_licence: licence === null || licence === "inconnue" ? null : licence !== "aucune",
    music: p?.music ?? null,
    cameras: p?.cameras ?? null,
    fryer: p?.fryer ?? null,
    takeaway: p?.takeaway ?? null,
    delivery: p?.delivery ?? null,
    erp_known: p?.erpCategory ? true : null,
    employees: opts.activeContracts > 0 || (declared !== null && declared > 0) ? true : declared === 0 ? false : null,
    minors: p?.minorsEmployed ?? null,
    foreign_workers: p?.foreignWorkers ?? null,
  };
}

export type Applicability = "probable" | "non_concerne" | "a_confirmer";
export const APPLICABILITY_LABEL: Record<Applicability, string> = {
  probable: "Semble concerner l'établissement d'après le profil (à confirmer)",
  non_concerne: "Ne semble pas concerner l'établissement d'après le profil",
  a_confirmer: "Applicabilité à confirmer",
};

/** Applicabilité proposée (jamais « obligatoire ») : une règle absente ou une donnée inconnue donne « à confirmer ». */
export function evaluateApplicability(
  rule: ApplicabilityRule | null,
  establishment: { kind: string; idcc: string | null },
  flags: Record<ProfileFlag, boolean | null>,
): Applicability {
  if (!rule) return "a_confirmer";
  if (rule.kinds?.length && !rule.kinds.includes(establishment.kind)) return "non_concerne";
  let unknown = false;
  if (rule.idcc?.length) {
    if (!establishment.idcc) unknown = true;
    else if (!rule.idcc.includes(establishment.idcc)) return "non_concerne";
  }
  for (const f of rule.requires ?? []) {
    const v = (flags as Record<string, boolean | null | undefined>)[f];
    if (v === false) return "non_concerne";
    if (v !== true) unknown = true;
  }
  // Un seuil d'effectif n'est jamais tranché sur le comptage ALTAIR : il reste à confirmer (K-130).
  if (rule.minHeadcount !== undefined) unknown = true;
  return unknown ? "a_confirmer" : "probable";
}

export interface ObligationLike {
  code: string;
  title: string;
  sourceStatus: string;
  sourceReference: string | null;
  sourceUrl: string | null;
  verifiedAt: string | null;
  validationStatus: string;
  validatorName: string | null;
  validatorQuality: string | null;
  validatedOn: string | null;
  legalDelayText: string | null;
  active: boolean;
}

const fr = (iso: string) => iso.split("-").reverse().join("/");

/** Présentation d'une obligation : badge de validation, source, URL, vérification. Le délai n'est montré que si elle est exigible. */
export function obligationDisplay(o: ObligationLike) {
  const validated = o.validationStatus === "validee_par_professionnel" && !!o.validatorName && !!o.validatedOn;
  const requirement = o.active && validated;
  return {
    requirement,
    validated,
    badge: validated
      ? `Validée par ${o.validatorName}, ${o.validatorQuality ?? "qualité non indiquée"}, le ${fr(o.validatedOn!)}`
      : "À valider par un professionnel",
    sourceText: o.sourceStatus === "documentee" && o.sourceReference ? o.sourceReference : "Source à documenter",
    urlText: o.sourceUrl ? o.sourceUrl : "URL à documenter",
    verifiedText: o.verifiedAt
      ? `Vérifiée le ${fr(o.verifiedAt)} sur la source officielle`
      : "Non vérifiée sur la source officielle",
    /** Texte du délai : seulement pour une obligation validée ET active. */
    delayText: requirement && o.legalDelayText ? o.legalDelayText : null,
  };
}

export type ItemState =
  | "non_verifiable"
  | "verifie"
  | "echeance_proche"
  | "echu"
  | "non_applicable_declare"
  | "justificatif_archive"
  | "en_cours";
export const ITEM_STATE_LABEL: Record<ItemState, string> = {
  non_verifiable: "Non vérifiable",
  en_cours: "En cours de traitement (déclaré par l'établissement)",
  verifie: "Vérifié (justificatif rangé)",
  echeance_proche: "Échéance du justificatif proche",
  echu: "Échéance du justificatif dépassée",
  non_applicable_declare: "Non applicable (déclaré par l'établissement)",
  justificatif_archive: "Justificatif archivé",
};
export const ITEM_STATE_TONE: Record<ItemState, "neutral" | "success" | "warning" | "danger" | "info"> = {
  non_verifiable: "neutral",
  verifie: "success",
  echeance_proche: "warning",
  echu: "danger",
  non_applicable_declare: "info",
  justificatif_archive: "neutral",
  en_cours: "info",
};

/**
 * État d'un élément. `doc` est la version COURANTE du justificatif (chaîne replacedById suivie) ; un document archivé sans
 * remplaçant ramène l'élément à « justificatif archivé » (non vérifiable).
 */
export function itemState(
  item: { status: string } | null,
  doc: { expiresOn: string | null; reminderDays: number; archivedAt: Date | string | null } | null,
  today: string,
): ItemState {
  if (!item) return "non_verifiable";
  if (item.status === "non_applicable_declare") return "non_applicable_declare";
  if (item.status === "en_cours") return "en_cours";
  if (item.status !== "verifie" || !doc) return "non_verifiable";
  if (doc.archivedAt) return "justificatif_archive";
  const d = dueState(doc.expiresOn, doc.reminderDays, today);
  return d.state === "expired" ? "echu" : d.state === "soon" ? "echeance_proche" : "verifie";
}

/* ───────────── Score de préparation administrative (§15.1, v0.92) ───────────── */

/**
 * Code couleur du cahier des charges (§15.1) : vert = présent et vérifié ; orange = à vérifier ou bientôt expiré ;
 * rouge = manquant ou obligation non satisfaite ; gris = non applicable ; bleu = en cours de traitement.
 * Il ne s'applique qu'aux obligations validées par un professionnel ET activées : une ligne du référentiel à valider reste
 * « à valider » (aucune couleur, aucun point), parce qu'ALTAIR ne peut pas dire qu'elle manque.
 */
export type ReadinessColor = "vert" | "orange" | "rouge" | "gris" | "bleu";
export const READINESS_COLOR: Record<ItemState, ReadinessColor> = {
  verifie: "vert",
  echeance_proche: "orange",
  justificatif_archive: "orange",
  echu: "rouge",
  non_verifiable: "rouge",
  non_applicable_declare: "gris",
  en_cours: "bleu",
};
export const READINESS_COLOR_LABEL: Record<ReadinessColor, string> = {
  vert: "Présent et vérifié",
  orange: "À vérifier ou bientôt expiré",
  rouge: "Manquant ou non satisfait",
  gris: "Non applicable (déclaré)",
  bleu: "En cours de traitement",
};
export const READINESS_COLOR_TONE: Record<ReadinessColor, "success" | "warning" | "danger" | "neutral" | "info"> = {
  vert: "success",
  orange: "warning",
  rouge: "danger",
  gris: "neutral",
  bleu: "info",
};

/** Points par couleur, en demi-points (entiers, aucun flottant) : vert 2, orange 1, rouge et bleu 0 ; gris est retiré du total. */
const HALF_POINTS: Record<ReadinessColor, number | null> = { vert: 2, orange: 1, rouge: 0, bleu: 0, gris: null };
export const READINESS_FORMULA =
  "Score = (2 × vert + 1 × orange) × 100 ÷ (2 × obligations retenues), arrondi à l'entier inférieur. " +
  "Obligations retenues : validées par un professionnel et activées, hors celles déclarées non applicables. Rouge et bleu valent 0.";

export type Readiness =
  | { computable: true; score: number; retained: number; tally: Record<ReadinessColor, number> }
  | { computable: false; reason: string; retained: 0; tally: Record<ReadinessColor, number> };

/**
 * Score de préparation administrative sur 100 (§15.1). N'est PAS une certification ni une mesure de conformité : il dit
 * seulement quelle part des obligations validées a un justificatif rangé dans ALTAIR. Sans obligation retenue, il n'est pas
 * calculé (jamais 0, jamais 100).
 */
export function readinessScore(states: ItemState[]): Readiness {
  const tally: Record<ReadinessColor, number> = { vert: 0, orange: 0, rouge: 0, gris: 0, bleu: 0 };
  let earned = 0,
    retained = 0;
  for (const s of states) {
    const c = READINESS_COLOR[s];
    tally[c]++;
    const p = HALF_POINTS[c];
    if (p === null) continue;
    earned += p;
    retained++;
  }
  if (!retained) {
    return {
      computable: false,
      retained: 0,
      tally,
      reason: states.length
        ? "Non vérifiable : toutes les obligations validées sont déclarées non applicables."
        : "Non vérifiable : aucune obligation n'a encore été validée par un professionnel.",
    };
  }
  return { computable: true, score: Math.floor((earned * 100) / (2 * retained)), retained, tally };
}

/* ───────────── Suivi RH (dates saisies par le restaurateur) ───────────── */

/** Rappel ALTAIR, d'après l'exemple du cahier des charges (docs/produit/ALTAIR_MASTER_PLAN.md l.754) : ce n'est PAS un délai légal. */
export const HR_REMINDER_DAYS = 30;

export type DateState = "depassee" | "proche" | "a_venir" | "non_saisie";
const days = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

function dateState(date: string | null, today: string): { state: DateState; days: number | null } {
  if (!date) return { state: "non_saisie", days: null };
  const d = days(today, date);
  return { state: d < 0 ? "depassee" : d <= HR_REMINDER_DAYS ? "proche" : "a_venir", days: d };
}
/** Fin de validité saisie du titre de travail. Le jour même compte comme « proche » (la date n'est pas encore dépassée). */
export const workPermitState = (expiry: string | null, today: string) => dateState(expiry, today);
/** Date de prochaine visite médicale saisie. */
export const medicalDueState = (nextDue: string | null, today: string) => dateState(nextDue, today);

export const DATE_STATE_LABEL: Record<DateState, string> = {
  depassee: "Date saisie dépassée",
  proche: "Date saisie proche",
  a_venir: "Date saisie à venir",
  non_saisie: "Non saisie",
};

export type DpaeState =
  | "enregistree"
  | "non_concernee_declaree"
  | "non_enregistree_contrat_commence"
  | "non_enregistree_a_venir";
export const DPAE_STATE_LABEL: Record<DpaeState, string> = {
  enregistree: "DPAE enregistrée",
  non_concernee_declaree: "Non concerné (déclaré par l'établissement)",
  non_enregistree_contrat_commence: "Aucune DPAE enregistrée (contrat commencé)",
  non_enregistree_a_venir: "Aucune DPAE enregistrée (contrat à venir)",
};
export function dpaeState(contract: { startDate: string; dpaeStatus: string | null }, today: string): DpaeState {
  if (contract.dpaeStatus === "enregistree") return "enregistree";
  if (contract.dpaeStatus === "non_concernee_declaree") return "non_concernee_declaree";
  return contract.startDate <= today ? "non_enregistree_contrat_commence" : "non_enregistree_a_venir";
}

export type HrCheck = "work_permit" | "medical_visit" | "dpae";
const plural = (n: number) => `${n} jour${n > 1 ? "s" : ""}`;

/**
 * Texte neutre d'une alerte RH : constat sur la date saisie, jamais un délai légal. Le suffixe « Délai indiqué par … »
 * n'apparaît que si l'obligation liée est validée par un professionnel et active, avec un texte de délai saisi.
 */
export function hrAlertText(
  kind: HrCheck,
  s: { state: DateState | DpaeState; days?: number | null; startDate?: string; onPlanning?: boolean },
  obligation: ObligationLike | null,
): string {
  let base: string;
  if (kind === "work_permit") {
    const n = Math.abs(s.days ?? 0);
    base =
      s.state === "depassee"
        ? `Titre de travail : date de fin de validité saisie dépassée depuis ${plural(n)}`
        : s.state === "proche"
          ? n === 0
            ? "Titre de travail : date de fin de validité saisie aujourd'hui"
            : `Titre de travail : date de fin de validité saisie dans ${plural(n)}`
          : s.state === "a_venir"
            ? `Titre de travail : date de fin de validité saisie dans ${plural(n)}`
            : "Titre de travail : date de fin de validité non saisie";
  } else if (kind === "medical_visit") {
    const n = Math.abs(s.days ?? 0);
    base =
      s.state === "depassee"
        ? `Visite médicale : date de prochaine visite saisie dépassée depuis ${plural(n)}`
        : s.state === "proche" || s.state === "a_venir"
          ? n === 0
            ? "Visite médicale : date de prochaine visite saisie aujourd'hui"
            : `Visite médicale : date de prochaine visite saisie dans ${plural(n)}`
          : "Visite médicale : date de prochaine visite non saisie";
  } else {
    base = s.onPlanning
      ? "Un salarié est présent sur le planning mais aucune DPAE n'est enregistrée."
      : s.state === "non_enregistree_contrat_commence" && s.startDate
        ? `Contrat commencé le ${fr(s.startDate)} : aucune DPAE enregistrée dans ALTAIR`
        : s.state === "enregistree"
          ? "DPAE enregistrée dans ALTAIR"
          : "Aucune DPAE enregistrée dans ALTAIR";
  }
  const d = obligation ? obligationDisplay(obligation) : null;
  return d?.delayText
    ? `${base}. Délai indiqué par ${obligation!.validatorName} le ${fr(obligation!.validatedOn!)} : ${d.delayText}`
    : base;
}
