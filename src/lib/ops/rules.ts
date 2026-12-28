/**
 * Tâches planifiées et maintenance (lot 5, étape 4) : règles pures, sans base de données.
 * Jours au format AAAA-MM-JJ (jour de Paris), heures « HH:MM ».
 */
import { toDecimal } from "@/lib/finance";
import { yearTooFar } from "@/lib/format/echeance-loin";

export type TaskFrequency = "once" | "daily" | "weekly" | "monthly";
export const TASK_FREQUENCIES: readonly { code: TaskFrequency; label: string }[] = [
  { code: "daily", label: "Tous les jours" },
  { code: "weekly", label: "Certains jours de la semaine" },
  { code: "monthly", label: "Une fois par mois" },
  { code: "once", label: "Une seule fois" },
];

export const TASK_CATEGORIES = [
  { code: "cuisine", label: "Cuisine" },
  { code: "salle", label: "Salle et bar" },
  { code: "hygiene", label: "Hygiène" },
  { code: "commandes", label: "Commandes et stocks" },
  { code: "administratif", label: "Administratif" },
  { code: "autre", label: "Autre" },
] as const;
export type TaskCategory = (typeof TASK_CATEGORIES)[number]["code"];

export function isoWeekday(iso: string): number {
  const d = new Date(`${iso}T12:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

export interface TaskRule {
  frequency: string;
  weekdays: number[] | null;
  monthDay: number | null;
  onceDate: string | null;
  startsOn: string;
}

/** La tâche est-elle prévue ce jour-là ? Jamais avant sa date de création (pas de retard rétroactif). */
export function taskOccursOn(t: TaskRule, iso: string): boolean {
  if (iso < t.startsOn) return false;
  switch (t.frequency) {
    case "daily":
      return true;
    case "weekly":
      return (t.weekdays ?? []).includes(isoWeekday(iso));
    case "monthly": {
      const day = Number(iso.slice(8, 10));
      const last = new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), 0)).getUTCDate();
      return day === Math.min(t.monthDay ?? 1, last);
    }
    case "once":
      return t.onceDate === iso;
    default:
      return false;
  }
}

/** Heure de Paris « HH:MM » d'un instant. */
export function parisTime(d: Date): string {
  return new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(d);
}

/** En retard : prévue aujourd'hui, pas faite, et l'heure limite est passée. */
export const isLate = (dueTime: string | null, nowTime: string) => !!dueTime && nowTime > dueTime;

/* ──────────────── Maintenance ──────────────── */

export const ISSUE_SEVERITIES = [
  { code: "bloquant", label: "Bloquant (à l'arrêt)" },
  { code: "genant", label: "Gênant (fonctionne mal)" },
  { code: "mineur", label: "Mineur" },
] as const;
export type IssueSeverity = (typeof ISSUE_SEVERITIES)[number]["code"];
export const issueSeverityLabel = (c: string) => ISSUE_SEVERITIES.find((x) => x.code === c)?.label ?? c;

export const ISSUE_STATUSES = [
  { code: "ouvert", label: "Signalée" },
  { code: "en_cours", label: "Prise en charge" },
  { code: "resolu", label: "Réparée" },
] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number]["code"];
export const issueStatusLabel = (c: string) => ISSUE_STATUSES.find((x) => x.code === c)?.label ?? c;

export const INTERVENTION_KINDS = [
  { code: "preventive", label: "Entretien préventif" },
  { code: "curative", label: "Réparation" },
  { code: "reglementaire", label: "Contrôle réglementaire" },
] as const;
export type InterventionKind = (typeof INTERVENTION_KINDS)[number]["code"];
export const interventionKindLabel = (c: string) => INTERVENTION_KINDS.find((x) => x.code === c)?.label ?? c;

/** Échéance d'entretien : en retard, bientôt (30 jours) ou à jour ; null si aucune échéance connue. */
export function serviceDue(nextDueOn: string | null, today: string): "overdue" | "soon" | "ok" | null {
  if (!nextDueOn) return null;
  if (nextDueOn < today) return "overdue";
  const days = (Date.parse(`${nextDueOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000;
  return days <= 30 ? "soon" : "ok";
}

export function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

/**
 * Prochain entretien d'un équipement : la date la plus proche parmi celles laissées par le dernier passage de chaque type.
 * Un contrôle noté pour 2028 ne cache donc pas un entretien prévu dans deux mois. Une date déjà honorée ne compte plus :
 * un entretien ou un contrôle a été fait ce jour-là ou après. Un entretien ou un contrôle sans date choisie suit la
 * périodicité actuelle de la fiche (une réparation ne remplace pas un entretien) ; sans aucun passage, elle s'applique
 * depuis la mise en service. Une date enregistrée avec une année mal tapée laisse aussi la place à la périodicité (C06-353).
 */
export function nextServiceOn(
  /** Interventions non annulées, la plus récente d'abord. */
  done: readonly { kind: string; performedOn: string; nextDueOn: string | null }[],
  sheet: { serviceEveryMonths: number | null; installedOn: string | null },
): string | null {
  const lastService = done.find((x) => x.kind !== "curative")?.performedOn ?? null;
  const dates: string[] = [];
  const every = sheet.serviceEveryMonths;
  for (const { code } of INTERVENTION_KINDS) {
    const last = done.find((x) => x.kind === code);
    const usual = last && every && code !== "curative" ? addMonths(last.performedOn, every) : null;
    const far = !!last && !!usual && !!yearTooFar(last.performedOn, last.nextDueOn);
    const due = (far ? null : last?.nextDueOn) ?? usual;
    if (due && !(lastService && lastService >= due)) dates.push(due);
  }
  if (!lastService && every && sheet.installedOn) dates.push(addMonths(sheet.installedOn, every));
  return dates.sort()[0] ?? null;
}

/** Seuil : réparations des 12 derniers mois ≥ 50 % du prix d'achat → envisager le remplacement. */
export const REPLACE_RATIO_PCT = 50;

/**
 * Avis « réparer ou remplacer » : part du prix d'achat déjà dépensée en interventions sur 12 mois (Decimal, jamais de flottant).
 * null si le coût ou le prix d'achat manque (« Donnée manquante »).
 */
export function repairVerdict(
  cost12Ht: string | null,
  purchasePriceHt: string | null,
): { ratioPct: number; replace: boolean } | null {
  if (cost12Ht === null || purchasePriceHt === null) return null;
  const price = toDecimal(purchasePriceHt, "Prix d'achat");
  if (price.lte(0)) return null;
  const ratio = toDecimal(cost12Ht, "Coût").times(100).div(price);
  return { ratioPct: ratio.toDecimalPlaces(0).toNumber(), replace: ratio.gte(REPLACE_RATIO_PCT) };
}
