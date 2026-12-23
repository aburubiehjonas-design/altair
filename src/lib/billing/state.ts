/** État d'un compte vis-à-vis de l'offre payante : règles pures (dates, droit d'accès, rappels), sans base ni réseau. */
import type { BillingOffer } from "./pricing";

const DAY = 86_400_000;
/** Paiement refusé : délai pour régulariser avant la coupure. */
export const GRACE_DAYS = 14;
/** Rappels avant la fin de la période gratuite, en jours. */
export const FREE_REMINDER_DAYS = [30, 7, 1] as const;

/** Même jour N mois plus tard ; le 31 devient le dernier jour d'un mois plus court (31 août + 6 mois = 28 février). */
export function addMonths(from: Date, months: number): Date {
  const d = new Date(from);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

/** Statuts de l'abonnement chez le prestataire de paiement (Stripe). */
const LIVE = ["trialing", "active", "past_due"];
/** Un abonnement est en place : payé, en période gratuite, ou en attente de régularisation. */
export const isLive = (status: string | null | undefined): boolean => !!status && LIVE.includes(status);

export type Disputes = Readonly<Record<string, { since: string; settled?: boolean }>>;
/** Date du plus ancien paiement contesté et pas encore réglé, sinon null. */
export function disputedSince(disputes: Disputes): Date | null {
  const open = Object.values(disputes)
    .filter((d) => !d.settled)
    .map((d) => d.since)
    .sort();
  return open[0] ? new Date(open[0]) : null;
}

export type BillingFacts = {
  offer: BillingOffer;
  freeUntil: Date;
  status: string | null;
  pastDueSince: Date | null;
  /** Un établissement du compte n'a pas d'abonnement alors que les autres en ont un. */
  missingSince: Date | null;
  disputes: Disputes;
  reminders: Readonly<Record<string, string>>;
};

export type BillingState =
  /** Période gratuite, sans abonnement. */
  | { kind: "gratuit"; until: Date; daysLeft: number }
  /** Abonnement en place. */
  | { kind: "abonne" }
  /** Paiement refusé, contesté, ou établissement sans abonnement : accès gardé jusqu'à `until`. */
  | { kind: "impaye"; until: Date; why: "refus" | "litige" | "etablissement" }
  /** Accès coupé : seules la page Abonnement et la récupération des données restent ouvertes. */
  | { kind: "coupe"; reason: "fin-gratuite" | "deja-utilisee" | "impaye" | "litige" | "etablissement" | "resilie" };

const plusGrace = (d: Date) => new Date(d.getTime() + GRACE_DAYS * DAY);

/** Marques posées dans `reminders` à côté des e-mails envoyés. */
export const MARK = {
  /** Cette entreprise a déjà eu sa période gratuite avec un autre compte. */
  reused: "essai-deja-utilise",
  /** Période gratuite confirmée par le fondateur : la règle « une seule fois » ne s'applique plus à ce compte. */
  confirmed: "offre-confirmee",
  /** Fin de période passée sans rappel possible (paiement ouvert après coup) : sept jours ajoutés, une seule fois. */
  extended: "prolongation",
  /** Début du dernier délai accordé pour un établissement sans abonnement. */
  missing: "delai-etablissement",
  /** Abonnement refusé : la même entreprise doit de l'argent avec un ancien compte. */
  debt: "ancienne-dette",
  /** Le fondateur laisse ce compte s'abonner malgré cette ancienne dette (entreprise reconnue à tort). */
  debtAllowed: "ancienne-dette-autorisee",
} as const;

/** Délai réduit : premier paiement jamais reçu, ou second délai demandé peu après le premier. */
export const SHORT_GRACE_DAYS = 3;
/** Un nouveau délai pour un établissement sans abonnement n'est complet qu'après ce temps. */
const MISSING_MEMORY_DAYS = 60;
/** Début d'un délai qui ne laisse plus que `SHORT_GRACE_DAYS` jours. */
export const shortGraceStart = (now: Date) => new Date(now.getTime() - (GRACE_DAYS - SHORT_GRACE_DAYS) * DAY);

/**
 * Début du délai d'un établissement sans abonnement. Supprimer puis recréer l'établissement ne redonne pas quatorze jours :
 * dans les deux mois, le délai déjà entamé continue, avec trois jours au moins pour s'abonner.
 */
export function missingStart(reminders: Readonly<Record<string, string>>, now: Date): { since: Date; first: boolean } {
  const known = reminders[MARK.missing] ? new Date(reminders[MARK.missing]!) : null;
  if (!known || now.getTime() - known.getTime() > MISSING_MEMORY_DAYS * DAY) return { since: now, first: true };
  return { since: new Date(Math.max(known.getTime(), shortGraceStart(now).getTime())), first: false };
}

/** Le membre a été prévenu avant la coupure (rappel envoyé pour cette date, prolongation déjà donnée, ou essai déjà pris). */
export const warnedOfEnd = (f: Pick<BillingFacts, "freeUntil" | "reminders">): boolean =>
  !!f.reminders[MARK.extended] ||
  !!f.reminders[MARK.reused] ||
  FREE_REMINDER_DAYS.some((d) => !!f.reminders[freeKey(f.freeUntil, d)]);

/**
 * `canPay` : le paiement est branché sur ce serveur. Tant qu'il ne l'est pas, personne n'est jamais coupé, car un membre
 * ne pourrait pas s'abonner. Un compte sans fiche (inscrit avant l'offre et pas encore prévenu) n'est pas concerné.
 *
 * La dette passe avant tout : elle reste due après la fin de l'abonnement, et même pendant une période gratuite.
 */
export function billingState(f: BillingFacts | null, now: Date, canPay: boolean): BillingState | null {
  if (!f) return null;
  const live = isLive(f.status);
  const disputed = disputedSince(f.disputes);
  if (disputed) {
    const until = plusGrace(disputed);
    return now < until || !canPay ? { kind: "impaye", until, why: "litige" } : { kind: "coupe", reason: "litige" };
  }
  const due = f.pastDueSince ?? (f.status === "past_due" ? now : null);
  if (due && live) {
    const until = plusGrace(due);
    if (now < until || !canPay) return { kind: "impaye", until, why: "refus" };
    return { kind: "coupe", reason: "impaye" };
  }
  if ((due || f.status === "unpaid") && canPay) return { kind: "coupe", reason: "impaye" };
  if (live && f.missingSince) {
    const until = plusGrace(f.missingSince);
    if (now < until || !canPay) return { kind: "impaye", until, why: "etablissement" };
    return { kind: "coupe", reason: "etablissement" };
  }
  if (live) return { kind: "abonne" };
  if (now < f.freeUntil || !canPay || (!f.status && !warnedOfEnd(f)))
    return {
      kind: "gratuit",
      until: f.freeUntil,
      daysLeft: Math.max(0, Math.ceil((f.freeUntil.getTime() - now.getTime()) / DAY)),
    };
  if (f.status === "canceled") return { kind: "coupe", reason: "resilie" };
  return { kind: "coupe", reason: f.reminders[MARK.reused] ? "deja-utilisee" : "fin-gratuite" };
}

/** Rappel à envoyer maintenant avant la fin de la période gratuite (le plus proche non envoyé), sinon null. */
export function dueFreeReminder(freeUntil: Date, now: Date, sent: Readonly<Record<string, string>>): string | null {
  const left = (freeUntil.getTime() - now.getTime()) / DAY;
  if (left <= 0) return sent[freeKey(freeUntil, 0)] ? null : freeKey(freeUntil, 0);
  // Du plus proche au plus lointain : un serveur arrêté quelques jours n'envoie pas trois rappels d'un coup.
  const day = [...FREE_REMINDER_DAYS].reverse().find((d) => left <= d);
  if (!day) return null;
  return sent[freeKey(freeUntil, day)] ? null : freeKey(freeUntil, day);
}
/** Clé d'un rappel de fin de période gratuite (0 : le jour même). */
export function freeKey(freeUntil: Date, day: number): string {
  return `fin-${day}:${freeUntil.toISOString().slice(0, 10)}`;
}
