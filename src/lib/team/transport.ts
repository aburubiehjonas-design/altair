/**
 * Navigo et transports publics (audit RH du 20/12, §16 à §18) : moteur pur, sans base. Il dit, pour un salarié et un mois,
 * quelle part de chaque titre de transport revient à ce mois, ce que l'employeur doit prendre en charge, et dans quel état
 * est le dossier (Valide, À vérifier, Manquant, Expire bientôt, Expiré, Non concerné). Le service
 * `services/team/transport.ts` lit la base et ajoute « Transmis » et « À régulariser » d'après la fin de mois envoyée.
 *
 * Règles (vérifiées le 20/12/2026 ; à faire relire par l'expert-comptable avant usage commercial) :
 * - L3261-2 et R3261-1 : prise en charge d'au moins 50 % du prix des abonnements de transport public et de location de
 *   vélos publics, sur la base du tarif de 2e classe (R3261-3), pour le trajet le plus court.
 * - R3261-2 : titres éligibles (abonnements annuels, mensuels, hebdomadaires ou à renouvellement tacite, à trajets
 *   illimités ou limités ; vélo en libre-service public).
 * - R3261-4 : remboursement au plus tard à la fin du mois qui suit celui pour lequel le titre est validé ; un titre
 *   annuel est pris en charge chaque mois, par part égale, sur sa période d'utilisation (Service-Public F37900 : 1 200 €
 *   par an → au moins 50 € par mois).
 * - R3261-5 : la prise en charge suppose la remise (à défaut la présentation) d'un titre qui identifie son titulaire ;
 *   vélo public sans nom : attestation sur l'honneur.
 * - R3261-9 : temps partiel d'au moins la moitié de la durée légale (ou conventionnelle si plus courte) = même prise en
 *   charge qu'un temps plein ; en dessous, au prorata des heures par rapport à la moitié de la durée à temps plein.
 * - Exonération de cotisations et d'impôt : 75 % du prix pour 2026 (Service-Public F37900, décret 2026-974). Au-delà, ou
 *   pour une année non vérifiée ici, ALTAIR signale sans calculer de cotisations (c'est le rôle du logiciel de paie).
 *
 * Absences : aucun texte public ne permet de réduire la prise en charge pendant une absence (circulaire de 1982 citée de
 * seconde main). ALTAIR ne déduit rien et signale seulement un mois sans aucun jour travaillé, à confirmer par la
 * comptable.
 *
 * Tous les montants passent par `Money` (aucun flottant).
 */
import { sansAccent } from "@/lib/format/sans-accent";
import { Money, toDecimal } from "@/lib/finance";

/* ------------------------------------------------------------------ Types de titres */

export const PASS_KINDS = [
  { code: "navigo_mois", label: "Navigo mois", period: "mois", operator: "Île-de-France Mobilités" },
  { code: "navigo_semaine", label: "Navigo semaine", period: "semaine", operator: "Île-de-France Mobilités" },
  { code: "navigo_annuel", label: "Navigo annuel", period: "annuel", operator: "Île-de-France Mobilités" },
  {
    code: "navigo_liberte",
    label: "Navigo Liberté+ (facture du mois)",
    period: "mois",
    operator: "Île-de-France Mobilités",
  },
  { code: "imagine_r", label: "Imagine R (étudiant)", period: "annuel", operator: "Île-de-France Mobilités" },
  { code: "train_abonnement", label: "Abonnement de train (TER, SNCF…)", period: "mois", operator: "SNCF" },
  { code: "transport_mois", label: "Abonnement mensuel (autre réseau)", period: "mois", operator: "" },
  { code: "transport_annuel", label: "Abonnement annuel (autre réseau)", period: "annuel", operator: "" },
  { code: "velo_public", label: "Vélo en libre-service public (Vélib'…)", period: "annuel", operator: "" },
] as const;
export type PassKind = (typeof PASS_KINDS)[number]["code"];
export type PassPeriod = "mois" | "semaine" | "annuel";
export const PASS_KIND_CODES = PASS_KINDS.map((k) => k.code) as [PassKind, ...PassKind[]];
export const passKindLabel = (k: string) => PASS_KINDS.find((x) => x.code === k)?.label ?? k;
export const passKindPeriod = (k: string): PassPeriod =>
  (PASS_KINDS.find((x) => x.code === k)?.period as PassPeriod | undefined) ?? "mois";

/** Vérification d'un justificatif par une personne habilitée. Aucun titre n'est validé automatiquement. */
export type PassReview = "a_verifier" | "valide" | "refuse";

export interface TransportPass {
  id: string;
  employeeId: string;
  kind: string;
  /** Prix payé pour la période couverte par le titre (mois, semaine ou année), en euros, chaîne décimale. */
  amount: string;
  /** Premier et dernier jour couverts (inclus), AAAA-MM-JJ. */
  coverStart: string;
  coverEnd: string;
  /** Taux pris en charge par l'employeur, en %, au moins 50. */
  employerRatePct: string;
  review: PassReview;
  /** Empreinte du fichier déposé (doublons). */
  fileHash?: string | null;
}

/* ------------------------------------------------------------------ Règles datées */

export interface TransportRule {
  from: string;
  to: string | null;
  /** Taux minimal légal pris en charge. */
  minRatePct: string;
  /** Taux au-delà duquel la part employeur n'est plus exonérée ; null = non vérifié pour cette période. */
  exemptMaxRatePct: string | null;
  source: string;
  verifiedOn: string;
}

/** Règles en vigueur, par date d'effet. Une nouvelle année s'ajoute ici sans toucher les mois passés. */
export const TRANSPORT_RULES: readonly TransportRule[] = [
  {
    from: "2009-01-01",
    to: "2025-12-31",
    minRatePct: "50",
    exemptMaxRatePct: null,
    source: "Code du travail L3261-2, R3261-1 à R3261-10",
    verifiedOn: "2026-12-20",
  },
  {
    from: "2026-01-01",
    to: "2026-12-31",
    minRatePct: "50",
    exemptMaxRatePct: "75",
    source: "Service-Public F37900 (vérifié le 02/11/2026) : exonération jusqu'à 75 % en 2026, décret 2026-974",
    verifiedOn: "2026-12-20",
  },
  {
    // Loi publiée : numéro et date lus sur budget.gouv.fr. Plafond lu chez Capstan et LégiFiscal, article de loi non retrouvé.
    from: "2027-01-01",
    to: "2027-12-31",
    minRatePct: "50",
    exemptMaxRatePct: "75",
    source:
      "Loi n° 2026-1330 du 30/12/2026 de finances pour 2027 : exonération jusqu'à 75 % maintenue en 2027 (Capstan Avocats, 31/12/2026)",
    verifiedOn: "2027-01-02",
  },
  {
    from: "2028-01-01",
    to: null,
    minRatePct: "50",
    exemptMaxRatePct: null,
    source: "Code du travail L3261-2, R3261-1 ; plafond d'exonération 2028 non publié au 02/01/2027",
    verifiedOn: "2027-01-02",
  },
];

export function ruleFor(day: string, rules: readonly TransportRule[] = TRANSPORT_RULES): TransportRule {
  const r = rules.find((x) => x.from <= day && (x.to === null || day <= x.to));
  if (!r) throw new Error(`Aucune règle de transport pour le ${day}`);
  return r;
}

/** Phrase sur l'exonération du mois affiché : en janvier 2027, la page annonçait encore le plafond de 2026 (C11-128). */
export function phraseExoneration(month: string): string {
  const max = ruleFor(monthFirst(month)).exemptMaxRatePct;
  const an = month.slice(0, 4);
  return max
    ? `Exonération jusqu'à ${max} % en ${an}.`
    : `Plafond d'exonération de ${an} non connu d'ALTAIR : à vérifier avec votre comptable.`;
}

/* ------------------------------------------------------------------ Dates */

const MONTH_RE = /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/;
export function monthFirst(month: string) {
  if (!MONTH_RE.test(month)) throw new Error(`Mois invalide : ${month}`);
  return `${month}-01`;
}
export function monthLast(month: string) {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m, 0));
  return d.toISOString().slice(0, 10);
}
export function addMonths(month: string, n: number) {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const overlaps = (a1: string, a2: string, b1: string, b2: string) => a1 <= b2 && b1 <= a2;

/**
 * Nombre de mois couverts par un titre long, arrondi au mois le plus proche (un Navigo annuel du 15/03 au 14/03 = 12).
 * Au moins 1.
 */
export function monthsCovered(start: string, end: string): number {
  const [y1, m1, d1] = start.split("-").map(Number) as [number, number, number];
  const [y2, m2, d2] = addDays(end, 1).split("-").map(Number) as [number, number, number];
  let months = (y2 - y1) * 12 + (m2 - m1);
  if (d2 - d1 >= 15) months += 1;
  else if (d2 - d1 <= -15) months -= 1;
  return Math.max(1, months);
}

/* ------------------------------------------------------------------ Part du titre dans un mois */

/**
 * Part du prix d'un titre qui revient au mois (avant prise en charge). Mensuel : tout le prix au mois validé (celui du
 * premier jour couvert). Hebdomadaire : tout le prix au mois de son premier jour. Annuel : prix ÷ nombre de mois couverts,
 * pour chaque mois dont le 1er… ou tout jour est couvert, au plus le nombre de mois couverts (R3261-4).
 */
export function passCostForMonth(pass: TransportPass, month: string): Money {
  const first = monthFirst(month),
    last = monthLast(month);
  const amount = Money.of(toDecimal(pass.amount, "prix du titre"));
  const period = passKindPeriod(pass.kind);
  if (period === "mois" || period === "semaine")
    return pass.coverStart >= first && pass.coverStart <= last ? amount : Money.zero();
  if (!overlaps(pass.coverStart, pass.coverEnd, first, last)) return Money.zero();
  const n = monthsCovered(pass.coverStart, pass.coverEnd);
  // Mois d'imputation : n mois à partir du mois de début (un titre du 15/03 au 14/03 compte de mars à février).
  const startMonth = pass.coverStart.slice(0, 7);
  const idx = monthIndex(startMonth, month);
  if (idx < 0 || idx >= n) return Money.zero();
  return amount.div(n);
}
function monthIndex(from: string, to: string) {
  const [y1, m1] = from.split("-").map(Number) as [number, number];
  const [y2, m2] = to.split("-").map(Number) as [number, number];
  return (y2 - y1) * 12 + (m2 - m1);
}

/* ------------------------------------------------------------------ Temps partiel (R3261-9) */

/** Durée légale hebdomadaire en minutes (L3121-27). */
export const LEGAL_WEEK_MIN = 35 * 60;

/**
 * Coefficient de prise en charge d'un temps partiel. `contractWeekMin` null (extra, horaire inconnu) : 1, signalé à part.
 * `fullTimeWeekMin` : durée légale, ou conventionnelle si elle est plus courte.
 */
export function partTimeFactor(contractWeekMin: number | null, fullTimeWeekMin = LEGAL_WEEK_MIN): string {
  if (contractWeekMin === null || contractWeekMin <= 0) return "1";
  const half = Math.min(fullTimeWeekMin, LEGAL_WEEK_MIN) / 2;
  if (contractWeekMin >= half) return "1";
  return toDecimal(contractWeekMin, "minutes").div(toDecimal(half, "minutes")).toString();
}

/* ------------------------------------------------------------------ Montant du mois */

export interface MonthAmount {
  /** Coût des titres revenant au mois. */
  cost: Money;
  /** Part obligatoire (50 % × coefficient temps partiel). */
  mandatory: Money;
  /** Part prise en charge en plus du minimum (taux d'entreprise). */
  extra: Money;
  /** Total à verser au salarié ce mois (arrondi au centime). */
  employer: Money;
  /** Part au-delà du plafond d'exonération (null si non vérifié pour ce mois). */
  overExemption: Money | null;
  factor: string;
  passes: { id: string; kind: string; cost: Money; employer: Money }[];
}

/**
 * Montant à intégrer à la paie d'un mois, à partir des seuls titres VALIDÉS. Un titre « à vérifier » ou refusé ne compte
 * jamais, et n'écarte jamais un titre validé (C02-035). Deux titres validés du même type qui reviennent au même mois ne
 * comptent qu'une fois (le plus ancien gardé) : la détection les montre comme doublons. Un titre annuel renouvelé quelques
 * jours avant la fin du précédent garde donc ses propres mois.
 */
export function monthAmount(
  passes: readonly TransportPass[],
  month: string,
  contractWeekMin: number | null,
  fullTimeWeekMin = LEGAL_WEEK_MIN,
  rules: readonly TransportRule[] = TRANSPORT_RULES,
): MonthAmount {
  const rule = ruleFor(monthFirst(month), rules);
  const factor = partTimeFactor(contractWeekMin, fullTimeWeekMin);
  const valid = passes
    .filter((p) => p.review === "valide")
    .sort((a, b) => (a.coverStart < b.coverStart ? -1 : a.coverStart > b.coverStart ? 1 : 0));
  const kept: TransportPass[] = [];
  const costs = (p: TransportPass) => !passCostForMonth(p, month).isZero();
  for (const p of valid) {
    const twin = kept.some((k) => {
      const d = duplicates([k, p])[0];
      return d !== undefined && d.reason !== "fichier_reutilise" && costs(k) && costs(p);
    });
    if (!twin) kept.push(p);
  }
  const lines = kept
    .map((p) => {
      const cost = passCostForMonth(p, month);
      const rate = toDecimal(p.employerRatePct, "taux").lessThan(rule.minRatePct) ? rule.minRatePct : p.employerRatePct;
      return { id: p.id, kind: p.kind, cost, rate, employer: cost.mul(rate).div(100).mul(factor).round() };
    })
    .filter((l) => !l.cost.isZero());
  const cost = Money.sum(lines.map((l) => l.cost));
  const employer = Money.sum(lines.map((l) => l.employer));
  const mandatory = cost.mul(rule.minRatePct).div(100).mul(factor).round();
  const extra = employer.sub(mandatory);
  const overExemption =
    rule.exemptMaxRatePct === null
      ? null
      : (() => {
          const cap = cost.mul(rule.exemptMaxRatePct).div(100).mul(factor).round();
          const over = employer.sub(cap);
          return over.isNegative() ? Money.zero() : over;
        })();
  return {
    cost: cost.round(),
    mandatory,
    extra: extra.isNegative() ? Money.zero() : extra,
    employer,
    overExemption,
    factor,
    passes: lines.map((l) => ({ id: l.id, kind: l.kind, cost: l.cost.round(), employer: l.employer })),
  };
}

/* ------------------------------------------------------------------ Doublons et incohérences */

/** Titres qui se remplacent l'un l'autre : tous les Navigo et Imagine R ; sinon, le même type. */
const passFamily = (kind: string) => (kind.startsWith("navigo") || kind === "imagine_r" ? "idf" : kind);

/** Jours couverts par les deux titres à la fois. */
const commonDays = (a: TransportPass, b: TransportPass) => {
  const from = a.coverStart > b.coverStart ? a.coverStart : b.coverStart,
    to = a.coverEnd < b.coverEnd ? a.coverEnd : b.coverEnd;
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
};

export interface PassIssue {
  passId: string;
  duplicateId: string;
  /** « fichier_reutilise » : même fichier pour deux périodes séparées. À contrôler, mais ce sont deux titres (CA02-91). */
  reason: "meme_fichier" | "meme_periode" | "fichier_reutilise";
}

/**
 * Titres en double : même fichier déposé deux fois, ou deux titres du même type qui couvrent une même période (un
 * Navigo mois de mars saisi deux fois, la même semaine photographiée deux fois : C02-145). Le plus récent est le doublon. Un Navigo et un abonnement de train, ou un Navigo
 * annuel et un Vélib', sont deux titres différents : chacun compte (C02-036). Le même fichier pour deux périodes séparées
 * (l'attestation annuelle jointe à chaque mois) est signalé, mais chaque titre vérifié est payé (CA02-91).
 */
export function duplicates(passes: readonly TransportPass[]): PassIssue[] {
  const live = passes.filter((p) => p.review !== "refuse");
  const out: PassIssue[] = [];
  for (let i = 0; i < live.length; i++)
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i]!,
        b = live[j]!;
      if (a.employeeId !== b.employeeId) continue;
      if (a.fileHash && a.fileHash === b.fileHash)
        out.push({
          passId: a.id,
          duplicateId: b.id,
          reason: overlaps(a.coverStart, a.coverEnd, b.coverStart, b.coverEnd) ? "meme_fichier" : "fichier_reutilise",
        });
      else if (
        passKindPeriod(a.kind) === passKindPeriod(b.kind) &&
        passFamily(a.kind) === passFamily(b.kind) &&
        overlaps(a.coverStart, a.coverEnd, b.coverStart, b.coverEnd) &&
        // Hebdomadaires : deux semaines qui se touchent d'un jour ou deux sont deux titres, la même semaine en est un seul.
        (passKindPeriod(a.kind) !== "semaine" || commonDays(a, b) > 3)
      )
        out.push({ passId: a.id, duplicateId: b.id, reason: "meme_periode" });
    }
  return out;
}

/** Contrôles de saisie d'un titre, avant enregistrement. Renvoie les messages d'erreur (vide = correct). */
export function validatePassInput(p: {
  kind: string;
  amount: string;
  coverStart: string;
  coverEnd: string;
  employerRatePct: string;
}): string[] {
  const errors: string[] = [];
  if (!PASS_KIND_CODES.includes(p.kind as PassKind)) errors.push("Type de titre inconnu.");
  let amount;
  try {
    amount = toDecimal(p.amount, "prix");
  } catch {
    errors.push("Prix illisible (ex. 14,50).");
  }
  if (amount && (amount.isNegative() || amount.isZero())) errors.push("Le prix doit être supérieur à 0.");
  if (amount && amount.greaterThan(5000)) errors.push("Prix trop élevé pour un abonnement : vérifiez le montant.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.coverStart) || !/^\d{4}-\d{2}-\d{2}$/.test(p.coverEnd))
    errors.push("Dates de validité invalides.");
  else if (p.coverEnd < p.coverStart) errors.push("La fin de validité est avant le début.");
  else {
    const period = passKindPeriod(p.kind);
    const days = (Date.parse(p.coverEnd) - Date.parse(p.coverStart)) / 86_400_000 + 1;
    if (period === "semaine" && days > 8) errors.push("Un titre hebdomadaire couvre 7 jours au plus.");
    if (period === "mois" && days > 32) errors.push("Un titre mensuel couvre un mois au plus.");
    if (period === "annuel" && days > 370) errors.push("Un titre annuel couvre un an au plus.");
  }
  try {
    const r = toDecimal(p.employerRatePct, "taux");
    if (r.lessThan(50)) errors.push("La prise en charge ne peut pas être inférieure à 50 % (art. R3261-1).");
    if (r.greaterThan(100)) errors.push("Le taux ne peut pas dépasser 100 %.");
  } catch {
    errors.push("Taux invalide.");
  }
  return errors;
}

/* ------------------------------------------------------------------ État du dossier d'un salarié pour un mois */

export const TRANSPORT_STATUSES = {
  valide: { label: "Valide", tone: "vert" },
  a_verifier: { label: "À vérifier", tone: "orange" },
  manquant: { label: "Manquant", tone: "rouge" },
  expire_bientot: { label: "Expire bientôt", tone: "orange" },
  expire: { label: "Expiré", tone: "rouge" },
  transmis: { label: "Transmis", tone: "bleu" },
  a_regulariser: { label: "À régulariser", tone: "rouge" },
  non_concerne: { label: "Non concerné", tone: "gris" },
} as const;
export type TransportStatus = keyof typeof TRANSPORT_STATUSES;

/** Délai avant expiration où l'on prévient le salarié et le responsable. */
export const EXPIRY_NOTICE_DAYS = 30;

export interface EmployeeMonthState {
  status: TransportStatus;
  /** Ce qui manque ou pose problème, en mots simples. */
  issues: string[];
  /** Le salarié doit déposer un justificatif (demande ciblée). */
  needsUpload: boolean;
  /** Dernier jour couvert par un titre validé (prochaine échéance). */
  coveredUntil: string | null;
}

/**
 * État du dossier transport d'un salarié pour `month`, vu le `today`. Ordre de priorité : à vérifier, manquant / expiré,
 * expire bientôt, valide, non concerné. « Transmis » et « À régulariser » sont posés par le service, d'après l'envoi.
 *
 * - Non concerné : aucun titre connu, ou le salarié a déclaré ne pas utiliser les transports publics.
 * - Manquant : un titre a déjà été pris en charge, mais aucun ne couvre ce mois (Navigo mois non redemandé, etc.), ou le
 *   seul justificatif déposé pour ce mois a été refusé.
 * - Expiré : le dernier titre était un titre long (annuel), terminé avant ce mois.
 * - Expire bientôt : le titre validé qui couvre aujourd'hui finit dans moins de 30 jours et aucun suivant n'est déposé.
 */
export function employeeMonthState(input: {
  passes: readonly TransportPass[];
  month: string;
  today: string;
  /** Le salarié a déclaré ne pas utiliser d'abonnement (depuis cette date). */
  optedOutFrom?: string | null;
  /** Salarié présent dans le mois (contrat actif au moins un jour). */
  active: boolean;
}): EmployeeMonthState {
  const { passes, month, today } = input;
  const first = monthFirst(month),
    last = monthLast(month);
  if (!input.active) return { status: "non_concerne", issues: [], needsUpload: false, coveredUntil: null };
  const live = passes.filter((p) => p.review !== "refuse");
  const covering = live.filter((p) => monthTouched(p, month));
  const validCovering = covering.filter((p) => p.review === "valide");
  const pending = covering.filter((p) => p.review === "a_verifier");
  // Seulement les doublons qui touchent le mois affiché : celui de janvier n'a rien à dire sur décembre.
  const here = new Set(covering.map((p) => p.id));
  const dup = duplicates(passes).filter((d) => here.has(d.passId) || here.has(d.duplicateId));
  const issues: string[] = [];
  if (dup.some((d) => d.reason === "meme_fichier")) issues.push("Même justificatif déposé deux fois");
  else if (dup.some((d) => d.reason === "meme_periode")) issues.push("Deux titres couvrent la même période");
  const reused = dup.find((d) => d.reason === "fichier_reutilise");
  if (reused) {
    const other = live.find((p) => p.id === (here.has(reused.duplicateId) ? reused.passId : reused.duplicateId))!;
    issues.push(`Même fichier que le titre du ${fr(other.coverStart)} : à contrôler`);
  }
  // Un titre qui commence après le mois affiché ne donne pas son échéance à ce mois.
  const coveredUntil =
    live
      .filter((p) => p.review === "valide" && p.coverStart <= last)
      .map((p) => p.coverEnd)
      .sort()
      .at(-1) ?? null;

  if (pending.length)
    return { status: "a_verifier", issues: [...issues, "Justificatif à vérifier"], needsUpload: false, coveredUntil };

  if (input.optedOutFrom && input.optedOutFrom <= last && !validCovering.length)
    return { status: "non_concerne", issues, needsUpload: false, coveredUntil };

  if (!validCovering.length) {
    const before = live
      .filter((p) => p.review === "valide" && p.coverEnd < first)
      .sort((a, b) => (a.coverEnd < b.coverEnd ? 1 : -1));
    // Premier justificatif refusé (photo illisible) : le salarié a bien un abonnement, il en doit un autre. Sans cette règle,
    // il passait « non concerné », sortait de la liste à traiter et n'était jamais remboursé (C02-164).
    const refused = passes.some((p) => p.review === "refuse" && monthTouched(p, month));
    if (refused)
      return {
        status: "manquant",
        issues: [...issues, "Justificatif refusé : un nouveau est attendu"],
        needsUpload: first <= today,
        coveredUntil,
      };
    if (!before.length) return { status: "non_concerne", issues, needsUpload: false, coveredUntil };
    const prev = before[0]!;
    const long = passKindPeriod(prev.kind) === "annuel";
    // Mois futur : rien n'est encore dû ; on ne relance qu'à partir du mois en cours.
    const due = first <= today;
    return {
      status: long ? "expire" : "manquant",
      issues: [
        ...issues,
        long
          ? `${passKindLabel(prev.kind)} terminé le ${fr(prev.coverEnd)}`
          : `Aucun justificatif pour ${monthName(month)}`,
      ],
      needsUpload: due,
      coveredUntil,
    };
  }
  // Titre long validé couvrant aujourd'hui : prévenir avant la fin s'il n'y a pas de suivant.
  const current = validCovering.filter(
    (p) => passKindPeriod(p.kind) === "annuel" && p.coverStart <= today && today <= p.coverEnd,
  );
  for (const p of current) {
    const soon = addDays(today, EXPIRY_NOTICE_DAYS);
    // Le suivant commence souvent quelques jours avant la fin du précédent : il compte aussi (C02-146).
    const hasNext = live.some(
      (q) => q.id !== p.id && q.coverEnd > p.coverEnd && q.coverStart <= addDays(p.coverEnd, 7),
    );
    if (p.coverEnd <= soon && !hasNext)
      return {
        status: "expire_bientot",
        issues: [...issues, `${passKindLabel(p.kind)} valable jusqu'au ${fr(p.coverEnd)}`],
        needsUpload: true,
        coveredUntil,
      };
  }
  return { status: "valide", issues, needsUpload: false, coveredUntil };
}

/** Le titre compte-t-il pour ce mois (part de prix non nulle, ou couverture d'un jour du mois pour l'état) ? */
export function monthTouched(p: TransportPass, month: string) {
  const period = passKindPeriod(p.kind);
  if (period === "annuel") return overlaps(p.coverStart, p.coverEnd, monthFirst(month), monthLast(month));
  return p.coverStart.slice(0, 7) === month || overlaps(p.coverStart, p.coverEnd, monthFirst(month), monthLast(month));
}

const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
export const monthName = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
const fr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/* ------------------------------------------------------------------ Texte pour la fin de mois */

/**
 * Valeur de la colonne « Transport » de la fin de mois pour un salarié : montant total et détail par titre, lisible par
 * la comptable (« Navigo annuel 1/12 : 45,40 € (50 %) »). Vide si rien n'est dû.
 */
export function payrollText(m: MonthAmount, passes: readonly TransportPass[]): string {
  if (m.employer.isZero()) return "";
  const parts = m.passes.map((l) => {
    const p = passes.find((x) => x.id === l.id)!;
    const share = passKindPeriod(p.kind) === "annuel" ? ` (1/${monthsCovered(p.coverStart, p.coverEnd)} du titre)` : "";
    return `${passKindLabel(p.kind)}${share} ${euros(l.employer)}`;
  });
  const prorata =
    m.factor !== "1" ? ` · temps partiel < mi-temps : ${pct(m.factor)} de la prise en charge (R3261-9)` : "";
  return `${parts.join(" + ")}${parts.length > 1 ? ` = ${euros(m.employer)}` : ""}${prorata}`;
}
const euros = (m: Money) => `${m.round().toFixed().replace(".", ",")} €`;
const pct = (f: string) => `${toDecimal(f, "coefficient").times(100).toDecimalPlaces(0).toString()} %`;

/* ------------------------------------------------------------------ Lecture d'un justificatif (texte) */

/** Abonnement proposé d'avance dans Mon espace. */
export const DEFAULT_PASS_KIND: PassKind = "navigo_mois";

/**
 * Pré-remplissage depuis le texte d'un justificatif (PDF texte d'Île-de-France Mobilités, facture SNCF…). Ne valide
 * jamais rien : il propose des valeurs que la personne habilitée confirme. Renvoie seulement ce qui est lu sans doute.
 */
export function readPassText(text: string): {
  kind?: PassKind;
  amount?: string;
  coverStart?: string;
  coverEnd?: string;
  holder?: string;
} {
  // Une attestation tient sur une ou deux pages.
  const t = text.slice(0, 50_000).replace(/\s+/g, " ").slice(0, 20_000);
  const out: ReturnType<typeof readPassText> = {};
  if (/navigo\s+annuel/i.test(t)) out.kind = "navigo_annuel";
  else if (/navigo\s+semaine/i.test(t)) out.kind = "navigo_semaine";
  else if (/liberté\s*\+|liberte\s*\+/i.test(t)) out.kind = "navigo_liberte";
  else if (/imagine\s*r/i.test(t)) out.kind = "imagine_r";
  else if (/navigo\s+mois|forfait\s+navigo\s+mois/i.test(t)) out.kind = "navigo_mois";
  else if (/v[ée]lib/i.test(t)) out.kind = "velo_public";
  const amounts = [...t.matchAll(/(\d{1,4}(?:[ .]\d{3})*,\d{2})\s?(?:€|eur)/gi)].map((m) =>
    m[1]!.replace(/[ .]/g, "").replace(",", "."),
  );
  if (amounts.length === 1 || (amounts.length > 1 && new Set(amounts).size === 1)) out.amount = amounts[0];
  const dates = [...t.matchAll(/\b(\d{2})\/(\d{2})\/(\d{4})\b/g)].map((m) => `${m[3]}-${m[2]}-${m[1]}`);
  const range = t.match(/du\s+(\d{2})\/(\d{2})\/(\d{4})\s+au\s+(\d{2})\/(\d{2})\/(\d{4})/i);
  if (range) {
    out.coverStart = `${range[3]}-${range[2]}-${range[1]}`;
    out.coverEnd = `${range[6]}-${range[5]}-${range[4]}`;
  } else if (dates.length === 2 && dates[0]! < dates[1]!) {
    out.coverStart = dates[0];
    out.coverEnd = dates[1];
  }
  const holder = t.match(/titulaire\s*:?\s*([A-ZÀ-Ü][A-Za-zÀ-ü' -]{2,60}?)(?=\s{1}(?:n°|né|date|du|carte|$))/i);
  if (holder) out.holder = holder[1]!.trim();
  return out;
}

/**
 * Dépôt par le salarié : ce que le PDF dit remplace les valeurs déjà posées par le formulaire (Navigo mois, mois en cours),
 * jamais celles que le salarié a changées. Sans cela, une attestation annuelle partait avec les dates du mois en cours,
 * et tout le prix de l'année tombait sur un seul mois. `defaultMonth` : le mois proposé par la page (« 2026-12 »).
 */
export function mergeReadPass(
  typed: { kind: string; amount: string; coverStart: string; coverEnd: string },
  read: ReturnType<typeof readPassText>,
  defaultMonth: string,
) {
  const known = /^\d{4}-\d{2}$/.test(defaultMonth);
  const untouched =
    known && typed.coverStart === `${defaultMonth}-01` && typed.coverEnd === monthLast(defaultMonth) && !!read.coverEnd;
  const kindUntouched = !typed.kind || typed.kind === DEFAULT_PASS_KIND;
  return {
    kind: (kindUntouched && read.kind) || typed.kind || "",
    amount: typed.amount || read.amount?.replace(".", ",") || "",
    coverStart: untouched ? read.coverStart! : typed.coverStart || read.coverStart || "",
    coverEnd: untouched ? read.coverEnd! : typed.coverEnd || read.coverEnd || "",
  };
}

/**
 * Le nom lu sur le justificatif correspond-il au salarié ? Comparaison sans accents ni casse ; nom et prénom doivent
 * apparaître. Sert à signaler un justificatif douteux, jamais à le refuser seul.
 */
export function holderMatches(holder: string | undefined, firstName: string, lastName: string): boolean | null {
  if (!holder) return null;
  const h = sansAccent(holder);
  return h.includes(sansAccent(firstName)) && h.includes(sansAccent(lastName));
}

/**
 * État d'envoi : la colonne Transport envoyée à la comptable contient-elle le texte calculé aujourd'hui ? (La colonne peut
 * aussi contenir d'anciennes indemnités saisies, d'où « contient ».) Rien de calculé et rien d'envoyé : null.
 */
export function sentState(sent: string, text: string): "transmis" | "a_regulariser" | null {
  if (text) return sent.includes(text) ? "transmis" : "a_regulariser";
  const hadPass = PASS_KINDS.some((k) => sent.includes(k.label));
  return hadPass ? "a_regulariser" : null;
}
