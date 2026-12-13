/**
 * Développement de l'équipe (v0.161) : règles pures, sans base de données.
 * Recrutement (étapes, sources, conservation), intégration (étapes par défaut), formations (catégories, échéances),
 * entretiens (échéances légales sourcées), compétences (niveaux, couverture d'une équipe).
 *
 * Règles légales : sources et date de vérification ci-dessous ; elles restent « à faire valider » par un professionnel
 * (même statut que le référentiel de conformité, K-126). ALTAIR propose des dates, il ne décide jamais à la place de l'employeur.
 */

/* ── Dates (jours civils, AAAA-MM-JJ, sans fuseau) ─────────────────────── */

const parse = (d: string) => { const [y, m, day] = d.split("-").map(Number); return { y: y!, m: m!, d: day! }; };
const fmt = (y: number, m: number, d: number) => `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Ajoute des mois en gardant le jour (borné à la fin du mois : 31/01 + 1 mois = 28 ou 29/02). */
export function addMonths(iso: string, months: number): string {
  const { y, m, d } = parse(iso);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12), nm = (total % 12) + 1;
  return fmt(ny, nm, Math.min(d, daysIn(ny, nm)));
}
export const addYears = (iso: string, years: number) => addMonths(iso, years * 12);
export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}
export const frDate = (iso: string | null | undefined) => (iso ? iso.split("-").reverse().join("/") : "");

/* ── Recrutement ───────────────────────────────────────────────────────── */

export const CANDIDATE_STAGES = [
  { code: "nouveau", label: "Nouvelle candidature", open: true },
  { code: "preselection", label: "Présélection", open: true },
  { code: "entretien", label: "Entretien", open: true },
  { code: "essai", label: "Essai en situation", open: true },
  { code: "offre", label: "Proposition faite", open: true },
  { code: "embauche", label: "Embauché", open: false },
  { code: "refuse", label: "Non retenu", open: false },
  { code: "desiste", label: "A renoncé", open: false },
] as const;
export type CandidateStage = (typeof CANDIDATE_STAGES)[number]["code"];
export const OPEN_STAGES = CANDIDATE_STAGES.filter((s) => s.open).map((s) => s.code) as CandidateStage[];
export const stageLabel = (c: string) => CANDIDATE_STAGES.find((s) => s.code === c)?.label ?? c;
export const isOpenStage = (c: string) => (OPEN_STAGES as string[]).includes(c);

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
export type CandidateSource = (typeof CANDIDATE_SOURCES)[number]["code"];
export const sourceLabel = (c: string) => CANDIDATE_SOURCES.find((s) => s.code === c)?.label ?? c;

export const OPENING_STATUSES = [
  { code: "ouvert", label: "Ouvert" },
  { code: "pourvu", label: "Pourvu" },
  { code: "ferme", label: "Fermé" },
] as const;
export type OpeningStatus = (typeof OPENING_STATUSES)[number]["code"];

/**
 * Conservation des candidatures non retenues : 2 ans après le dernier contact, sauf accord du candidat pour plus longtemps.
 * Source : CNIL, référentiel relatif aux traitements de données personnelles mis en œuvre aux fins de gestion du recrutement
 * (délibération n° 2023-005 du 12 janvier 2023). Vérifié le 01/12/2026.
 */
export const CANDIDATE_RETENTION_MONTHS = 24;
export const CANDIDATE_RETENTION_SOURCE = "CNIL, référentiel « recrutement » (délibération n° 2023-005) : 2 ans après le dernier contact. Vérifié le 01/12/2026, à faire valider.";

/** Une candidature non retenue (ou abandonnée) dont le dernier contact dépasse la durée de conservation. */
export function candidateExpired(c: { stage: string; lastContactAt: Date | string }, today: string): boolean {
  if (c.stage === "embauche") return false;
  const last = typeof c.lastContactAt === "string" ? c.lastContactAt.slice(0, 10) : c.lastContactAt.toISOString().slice(0, 10);
  return addMonths(last, CANDIDATE_RETENTION_MONTHS) <= today;
}

/** Pipeline : nombre de candidats par étape, délai moyen d'embauche (jours entre candidature et embauche). */
export function pipelineStats(rows: readonly { stage: string; createdAt: Date; stageChangedAt: Date }[]) {
  const byStage = Object.fromEntries(CANDIDATE_STAGES.map((s) => [s.code, 0])) as Record<CandidateStage, number>;
  for (const r of rows) if (r.stage in byStage) byStage[r.stage as CandidateStage]++;
  const hires = rows.filter((r) => r.stage === "embauche");
  const delays = hires.map((r) => Math.max(0, Math.round((r.stageChangedAt.getTime() - r.createdAt.getTime()) / 86_400_000)));
  return {
    byStage, open: rows.filter((r) => isOpenStage(r.stage)).length, hired: hires.length,
    /** null = aucune embauche : « Donnée manquante », jamais 0. */
    averageDaysToHire: delays.length ? Math.round(delays.reduce((a, b) => a + b, 0) / delays.length) : null,
  };
}

/* ── Intégration ───────────────────────────────────────────────────────── */

/** Contrôles automatiques : ALTAIR coche l'étape tout seul quand la donnée existe déjà dans un autre module. */
export const AUTO_CHECKS = [
  { code: "dpae", label: "DPAE enregistrée sur le contrat" },
  { code: "contrat_signe", label: "Contrat signé (signature électronique ou contrat déposé)" },
  { code: "compte", label: "Espace salarié ouvert (compte ALTAIR relié)" },
  { code: "code_pin", label: "Code de pointage créé" },
  { code: "visite", label: "Visite d'information et de prévention renseignée" },
  { code: "formation_hygiene", label: "Formation hygiène alimentaire enregistrée" },
] as const;
export type AutoCheck = (typeof AUTO_CHECKS)[number]["code"];
export const isAutoCheck = (v: unknown): v is AutoCheck => AUTO_CHECKS.some((a) => a.code === v);

/**
 * Étapes proposées tant que l'organisation n'a pas fait son propre modèle. Délais repères :
 * DPAE avant l'embauche (C. trav. L1221-10) ; visite d'information et de prévention dans les 3 mois (R4624-10) ;
 * entretien de fin de période d'essai : pratique conseillée, pas une obligation.
 */
export const DEFAULT_ONBOARDING: readonly { label: string; dayOffset: number; team: string | null; autoCheck: AutoCheck | null }[] = [
  { label: "DPAE déclarée avant l'arrivée", dayOffset: -1, team: null, autoCheck: "dpae" },
  { label: "Contrat de travail signé", dayOffset: 0, team: null, autoCheck: "contrat_signe" },
  { label: "Espace salarié ouvert (planning, bulletins, demandes)", dayOffset: 0, team: null, autoCheck: "compte" },
  { label: "Code de pointage remis", dayOffset: 0, team: null, autoCheck: "code_pin" },
  { label: "Tenue, casier et clés remis", dayOffset: 0, team: null, autoCheck: null },
  { label: "Visite des locaux, présentation à l'équipe", dayOffset: 0, team: null, autoCheck: null },
  { label: "Règles d'hygiène, plan de nettoyage et HACCP expliqués", dayOffset: 1, team: null, autoCheck: null },
  { label: "Consignes de sécurité et d'évacuation, extincteurs", dayOffset: 1, team: null, autoCheck: null },
  { label: "Carte, allergènes et fiches techniques présentés", dayOffset: 3, team: null, autoCheck: null },
  { label: "Point d'étonnement après une semaine", dayOffset: 7, team: null, autoCheck: null },
  { label: "Visite d'information et de prévention (médecine du travail)", dayOffset: 90, team: null, autoCheck: "visite" },
  { label: "Entretien de fin de période d'essai", dayOffset: 45, team: null, autoCheck: null },
];

export type OnboardingProgress = { total: number; done: number; late: number; nextDue: string | null };
export function onboardingProgress(items: readonly { dueOn: string; doneAt: Date | null }[], today: string): OnboardingProgress {
  const open = items.filter((i) => !i.doneAt);
  return {
    total: items.length, done: items.length - open.length, late: open.filter((i) => i.dueOn < today).length,
    nextDue: open.map((i) => i.dueOn).sort()[0] ?? null,
  };
}

/* ── Formations ────────────────────────────────────────────────────────── */

/**
 * Catégories et durée de validité proposée (mois) quand une règle publique existe. Sans règle connue : aucune échéance
 * proposée (null), le restaurateur la saisit s'il le souhaite.
 * - SST : maintien et actualisation des compétences tous les 24 mois (INRS, document de référence SST).
 * - Permis d'exploitation (licence) : valable 10 ans (C. santé publ. L3332-1-1).
 * - Hygiène alimentaire (décret 2011-731) : aucune durée de validité fixée par le texte.
 * Vérifié le 01/12/2026, à faire valider.
 */
export const TRAINING_CATEGORIES = [
  { code: "hygiene", label: "Hygiène alimentaire (HACCP)", validityMonths: null },
  { code: "allergenes", label: "Allergènes", validityMonths: null },
  { code: "sst", label: "Sauveteur secouriste du travail (SST)", validityMonths: 24 },
  { code: "incendie", label: "Sécurité incendie, évacuation", validityMonths: null },
  { code: "permis_exploitation", label: "Permis d'exploitation (licence)", validityMonths: 120 },
  { code: "metier", label: "Métier (cuisine, service, bar, vin)", validityMonths: null },
  { code: "management", label: "Management", validityMonths: null },
  { code: "langues", label: "Langues", validityMonths: null },
  { code: "autre", label: "Autre", validityMonths: null },
] as const;
export type TrainingCategory = (typeof TRAINING_CATEGORIES)[number]["code"];
export const trainingCategoryLabel = (c: string) => TRAINING_CATEGORIES.find((x) => x.code === c)?.label ?? c;
export const TRAINING_VALIDITY_SOURCE = "SST : INRS (24 mois) ; permis d'exploitation : C. santé publ. L3332-1-1 (10 ans). Vérifié le 01/12/2026, à faire valider.";

/** Échéance proposée pour une formation réalisée (null si aucune règle connue pour la catégorie). */
export function suggestedValidUntil(category: string, doneOn: string | null): string | null {
  const months = TRAINING_CATEGORIES.find((c) => c.code === category)?.validityMonths ?? null;
  return months && doneOn ? addMonths(doneOn, months) : null;
}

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
export const TRAINING_STATE_LABEL: Record<TrainingState, string> = {
  prevue: "Prévue", a_jour: "À jour", a_renouveler: "À renouveler bientôt", expiree: "Expirée", sans_echeance: "Sans échéance", annulee: "Annulée",
};

/**
 * Une formation est « remplacée » par une plus récente de même catégorie et même intitulé pour le même salarié :
 * seule la plus récente compte pour les alertes (un SST recyclé n'est plus « expiré »).
 */
export function latestTrainings<T extends { employeeId: string; category: string; title: string; status: string; doneOn: string | null }>(rows: readonly T[]): T[] {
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
  source: "Loi n° 2025-989 du 24/10/2025, C. trav. L6315-1 (service-public.fr F32040) : premier entretien dans l'année de l'embauche, puis tous les 4 ans ; état des lieux tous les 8 ans. Vérifié le 13/12/2026, à faire valider.",
} as const;

export type ReviewDue = { kind: ReviewKind; dueOn: string; basis: string; late: boolean; planned: { id: string; scheduledOn: string } | null };

/**
 * Prochaines échéances d'un salarié à partir de sa date d'embauche et des entretiens déjà réalisés ou prévus.
 * - professionnel : 12 mois après l'embauche si aucun n'a eu lieu, sinon 4 ans après le dernier réalisé ;
 * - état des lieux : à chaque tranche de 8 ans d'ancienneté non encore couverte par un état des lieux réalisé ;
 * - annuel : seulement si `withAnnual` (choix de l'organisation), 12 mois après le dernier ou l'embauche.
 * Un entretien prévu (non réalisé) de même nature est rattaché à l'échéance (« planifié »).
 */
export function reviewsDue(hiredOn: string | null, reviews: readonly { id: string; kind: string; status: string; doneOn: string | null; scheduledOn: string | null }[],
  today: string, opts: { withAnnual?: boolean } = {}): ReviewDue[] {
  if (!hiredOn) return [];
  const done = (k: ReviewKind) => reviews.filter((r) => r.kind === k && r.status === "realise" && r.doneOn).map((r) => r.doneOn!).sort();
  const planned = (k: ReviewKind) => {
    const p = reviews.filter((r) => r.kind === k && r.status === "prevu" && r.scheduledOn).sort((a, b) => a.scheduledOn!.localeCompare(b.scheduledOn!))[0];
    return p ? { id: p.id, scheduledOn: p.scheduledOn! } : null;
  };
  const out: ReviewDue[] = [];
  const pro = done("professionnel").at(-1);
  const proDue = pro ? addMonths(pro, REVIEW_RULES.professionalEveryMonths) : addMonths(hiredOn, REVIEW_RULES.firstProfessionalMonths);
  out.push({ kind: "professionnel", dueOn: proDue, basis: pro ? `4 ans après le dernier (${frDate(pro)})` : `dans l'année de l'embauche (${frDate(hiredOn)})`, late: proDue < today, planned: planned("professionnel") });
  const summaries = done("etat_des_lieux").length;
  const sumDue = addMonths(hiredOn, REVIEW_RULES.summaryEveryMonths * (summaries + 1));
  // Proposé seulement quand l'échéance approche (moins d'un an) : inutile d'afficher une date à 8 ans pour un nouvel arrivant.
  if (daysBetween(today, sumDue) <= 365) out.push({ kind: "etat_des_lieux", dueOn: sumDue, basis: `${8 * (summaries + 1)} ans d'ancienneté`, late: sumDue < today, planned: planned("etat_des_lieux") });
  if (opts.withAnnual) {
    const an = done("annuel").at(-1);
    const anDue = addMonths(an ?? hiredOn, REVIEW_RULES.annualEveryMonths);
    out.push({ kind: "annuel", dueOn: anDue, basis: an ? `12 mois après le dernier (${frDate(an)})` : "12 mois après l'embauche", late: anDue < today, planned: planned("annuel") });
  }
  return out;
}

/* ── Compétences ───────────────────────────────────────────────────────── */

export const SKILL_LEVELS = [
  { level: 0, label: "Non formé", short: "–" },
  { level: 1, label: "En formation", short: "1" },
  { level: 2, label: "Autonome", short: "2" },
  { level: 3, label: "Confirmé", short: "3" },
  { level: 4, label: "Référent (forme les autres)", short: "4" },
] as const;
export const skillLevelLabel = (n: number) => SKILL_LEVELS.find((l) => l.level === n)?.label ?? String(n);

/** Référentiel proposé à la première ouverture (modifiable). */
export const DEFAULT_SKILLS: readonly { team: string; name: string }[] = [
  { team: "Salle", name: "Accueil et placement" },
  { team: "Salle", name: "Prise de commande, conseil des plats" },
  { team: "Salle", name: "Service à l'assiette" },
  { team: "Salle", name: "Vins et accords" },
  { team: "Salle", name: "Bar et cocktails" },
  { team: "Salle", name: "Encaissement et clôture de caisse" },
  { team: "Cuisine", name: "Garde-manger, entrées froides" },
  { team: "Cuisine", name: "Poste chaud" },
  { team: "Cuisine", name: "Pâtisserie, desserts" },
  { team: "Cuisine", name: "Réception des marchandises et traçabilité" },
  { team: "Cuisine", name: "Plonge et nettoyage" },
  { team: "Cuisine", name: "Allergènes et fiches techniques" },
];

/** Niveau minimum pour tenir un poste seul. */
export const AUTONOMOUS_LEVEL = 2;
/** En dessous de 2 personnes autonomes, une absence suffit à bloquer le poste. */
export const MIN_COVERAGE = 2;

/** Couverture d'une compétence : personnes autonomes ou plus ; « fragile » si moins de MIN_COVERAGE. */
export function skillCoverage(levels: readonly number[]) {
  const autonomous = levels.filter((l) => l >= AUTONOMOUS_LEVEL).length;
  return { autonomous, referents: levels.filter((l) => l >= 4).length, fragile: autonomous < MIN_COVERAGE };
}
