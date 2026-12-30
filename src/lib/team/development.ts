/**
 * Développement de l'équipe (v0.161) : règles pures, sans base de données.
 * Recrutement (étapes, sources, conservation), intégration (étapes par défaut), formations (catégories, échéances),
 * entretiens (échéances légales sourcées), compétences (niveaux, couverture d'une équipe).
 *
 * Règles légales : sources et date de vérification ci-dessous ; elles restent « à faire valider » par un professionnel
 * (même statut que le référentiel de conformité, K-126). ALTAIR propose des dates, il ne décide jamais à la place de l'employeur.
 */

/* ── Dates (jours civils, AAAA-MM-JJ, sans fuseau) ─────────────────────── */

const parse = (d: string) => {
  const [y, m, day] = d.split("-").map(Number);
  return { y: y!, m: m!, d: day! };
};
const fmt = (y: number, m: number, d: number) =>
  `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Ajoute des mois en gardant le jour (borné à la fin du mois : 31/01 + 1 mois = 28 ou 29/02). */
export function addMonths(iso: string, months: number): string {
  const { y, m, d } = parse(iso);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12),
    nm = (total % 12) + 1;
  return fmt(ny, nm, Math.min(d, daysIn(ny, nm)));
}
export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}
export const frDate = (iso: string | null | undefined) => (iso ? iso.split("-").reverse().join("/") : "");

export const CANDIDATE_SOURCES = [
  { code: "indeed", label: "Indeed" },
  { code: "france_travail", label: "France Travail" },
  { code: "site", label: "Site du restaurant" },
  { code: "reseaux", label: "Réseaux sociaux" },
  { code: "cooptation", label: "Recommandation d'un salarié" },
  { code: "spontanee", label: "Candidature spontanée (CV déposé)" },
  { code: "ecole", label: "École hôtelière" },
  { code: "autre", label: "Autre" },
] as const;

export type TrainingState = "prevue" | "a_jour" | "a_renouveler" | "expiree" | "sans_echeance" | "annulee";
/** Seuil d'alerte avant l'échéance (jours). */
export const TRAINING_WARN_DAYS = 60;
export function trainingState(t: { status: string; validUntil: string | null }, today: string): TrainingState {
  if (t.status === "annulee") return "annulee";
  if (t.status === "prevue") return "prevue";
  if (!t.validUntil) return "sans_echeance";
  if (t.validUntil < today) return "expiree";
  return daysBetween(today, t.validUntil) <= TRAINING_WARN_DAYS ? "a_renouveler" : "a_jour";
}

/**
 * Une formation est « remplacée » par une plus récente de même catégorie et même intitulé pour le même salarié :
 * seule la plus récente compte pour les alertes (un SST recyclé n'est plus « expiré »).
 */
export function latestTrainings<
  T extends { employeeId: string; category: string; title: string; status: string; doneOn: string | null },
>(rows: readonly T[]): T[] {
  const best = new Map<string, T>();
  for (const r of rows) {
    if (r.status !== "realisee") continue;
    const k = `${r.employeeId}|${r.category}|${r.title.trim().toLowerCase()}`;
    const cur = best.get(k);
    if (!cur || (r.doneOn ?? "") > (cur.doneOn ?? "")) best.set(k, r);
  }
  return [...best.values()];
}

/* ── Entretiens ────────────────────────────────────────────────────────── */

export const REVIEW_KINDS = [
  { code: "professionnel", label: "Entretien de parcours professionnel" },
  { code: "etat_des_lieux", label: "État des lieux récapitulatif" },
  { code: "annuel", label: "Entretien annuel d'évaluation" },
  { code: "fin_essai", label: "Fin de période d'essai" },
] as const;
export type ReviewKind = (typeof REVIEW_KINDS)[number]["code"];
export const reviewKindLabel = (c: string) => REVIEW_KINDS.find((k) => k.code === c)?.label ?? c;

/**
 * Entretien de parcours professionnel (loi n° 2025-989 du 24/10/2025, C. trav. L6315-1) : un premier dans l'année qui suit
 * l'embauche, puis tous les 4 ans ; un état des lieux récapitulatif du parcours tous les 8 ans d'ancienneté.
 * Sources : service-public.fr F32040, code.travail.gouv.fr L6315-1, legisocial.fr (mise à jour du 13/02/2026). Vérifié le 13/12/2026, à faire valider
 * (un accord collectif conforme peut prévoir une autre périodicité).
 * L'entretien annuel d'évaluation n'est pas obligatoire : ALTAIR le propose 12 mois après le précédent (ou l'embauche).
 */
export const REVIEW_RULES = {
  firstProfessionalMonths: 12,
  professionalEveryMonths: 48,
  summaryEveryMonths: 96,
  annualEveryMonths: 12,
  source:
    "Loi n° 2025-989 du 24/10/2025, C. trav. L6315-1 (service-public.fr F32040) : premier entretien dans l'année de l'embauche, puis tous les 4 ans ; état des lieux tous les 8 ans. Vérifié le 13/12/2026, à faire valider.",
} as const;

export type ReviewDue = {
  kind: ReviewKind;
  dueOn: string;
  basis: string;
  late: boolean;
  planned: { id: string; scheduledOn: string } | null;
};

/**
 * Prochaines échéances d'un salarié à partir de sa date d'embauche et des entretiens déjà réalisés ou prévus.
 * - professionnel : 12 mois après l'embauche si aucun n'a eu lieu, sinon 4 ans après le dernier réalisé. L'état des lieux est cet
 *   entretien-là, fait tous les 8 ans (L6315-1, II, relu le 30/12/2026) : il compte aussi, sinon ALTAIR en réclamait un second (C02-335) ;
 * - état des lieux : 8 ans après l'embauche, puis 8 ans après le dernier. Compté par tranche d'ancienneté, un premier état des lieux
 *   fait à 17 ans d'ancienneté en réclamait un autre aussitôt ;
 * - annuel : seulement si `withAnnual` (choix de l'organisation), 12 mois après le dernier ou l'embauche.
 * Un entretien d'un emploi précédent (avant `hiredOn`, début de l'emploi sans interruption) ne compte pas (C02-061).
 * Un entretien prévu (non réalisé) de même nature est rattaché à l'échéance (« planifié »).
 */
export function reviewsDue(
  hiredOn: string | null,
  reviews: readonly { id: string; kind: string; status: string; doneOn: string | null; scheduledOn: string | null }[],
  today: string,
  opts: { withAnnual?: boolean } = {},
): ReviewDue[] {
  if (!hiredOn) return [];
  const done = (k: ReviewKind) =>
    reviews
      .filter((r) => r.kind === k && r.status === "realise" && r.doneOn && r.doneOn >= hiredOn)
      .map((r) => r.doneOn!)
      .sort();
  const planned = (k: ReviewKind) => {
    const p = reviews
      .filter((r) => r.kind === k && r.status === "prevu" && r.scheduledOn)
      .sort((a, b) => a.scheduledOn!.localeCompare(b.scheduledOn!))[0];
    return p ? { id: p.id, scheduledOn: p.scheduledOn! } : null;
  };
  const out: ReviewDue[] = [];
  const pro = [...done("professionnel"), ...done("etat_des_lieux")].sort().at(-1);
  const proDue = pro
    ? addMonths(pro, REVIEW_RULES.professionalEveryMonths)
    : addMonths(hiredOn, REVIEW_RULES.firstProfessionalMonths);
  out.push({
    kind: "professionnel",
    dueOn: proDue,
    basis: pro ? `4 ans après le dernier (${frDate(pro)})` : `dans l'année de l'embauche (${frDate(hiredOn)})`,
    late: proDue < today,
    planned: planned("professionnel"),
  });
  const summary = done("etat_des_lieux").at(-1);
  const sumDue = addMonths(summary ?? hiredOn, REVIEW_RULES.summaryEveryMonths);
  // Proposé seulement quand l'échéance approche (moins d'un an) : inutile d'afficher une date à 8 ans pour un nouvel arrivant.
  if (daysBetween(today, sumDue) <= 365)
    out.push({
      kind: "etat_des_lieux",
      dueOn: sumDue,
      basis: summary ? `8 ans après le dernier (${frDate(summary)})` : "8 ans d'ancienneté",
      late: sumDue < today,
      planned: planned("etat_des_lieux"),
    });
  if (opts.withAnnual) {
    const an = done("annuel").at(-1);
    const anDue = addMonths(an ?? hiredOn, REVIEW_RULES.annualEveryMonths);
    out.push({
      kind: "annuel",
      dueOn: anDue,
      basis: an ? `12 mois après le dernier (${frDate(an)})` : "12 mois après l'embauche",
      late: anDue < today,
      planned: planned("annuel"),
    });
  }
  return out;
}
