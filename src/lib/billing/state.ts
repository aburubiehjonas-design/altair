/** État d'un compte vis-à-vis de l'offre payante : règles pures (dates, droit d'accès, rappels), sans base ni réseau. */
import { COMMITMENT_MONTHS, type BillingOffer } from "./pricing";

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

/** Prochaine date anniversaire de l'engagement, strictement après `now`. */
export function nextAnniversary(startedAt: Date, now: Date): Date {
  for (let n = 1; ; n++) {
    const d = addMonths(startedAt, COMMITMENT_MONTHS * n);
    if (d > now) return d;
  }
}

/** Statuts de l'abonnement chez le prestataire de paiement (Stripe). */
const LIVE = ["trialing", "active", "past_due"];
/** Un abonnement est en place : payé, en période gratuite, ou en attente de régularisation. */
export const isLive = (status: string | null | undefined): boolean => !!status && LIVE.includes(status);

export type BillingFacts = {
  offer: BillingOffer;
  freeUntil: Date;
  status: string | null;
  pastDueSince: Date | null;
};

export type BillingState =
  /** Période gratuite, sans abonnement. */
  | { kind: "gratuit"; until: Date; daysLeft: number }
  /** Abonnement en place. */
  | { kind: "abonne" }
  /** Paiement refusé : accès gardé jusqu'à `until`. */
  | { kind: "impaye"; until: Date }
  /** Accès coupé : seules la page Abonnement et la récupération des données restent ouvertes. */
  | { kind: "coupe"; reason: "fin-gratuite" | "impaye" | "resilie" };

/**
 * `canPay` : le paiement est branché sur ce serveur. Tant qu'il ne l'est pas, personne n'est jamais coupé, car un membre
 * ne pourrait pas s'abonner. Un compte sans fiche (inscrit avant l'offre et pas encore prévenu) n'est pas concerné.
 */
export function billingState(f: BillingFacts | null, now: Date, canPay: boolean): BillingState | null {
  if (!f) return null;
  if (f.status === "past_due") {
    const until = new Date((f.pastDueSince ?? now).getTime() + GRACE_DAYS * DAY);
    if (now < until || !canPay) return { kind: "impaye", until };
    return { kind: "coupe", reason: "impaye" };
  }
  if (isLive(f.status)) return { kind: "abonne" };
  if (now < f.freeUntil || !canPay)
    return {
      kind: "gratuit",
      until: f.freeUntil,
      daysLeft: Math.max(0, Math.ceil((f.freeUntil.getTime() - now.getTime()) / DAY)),
    };
  if (f.status === "unpaid") return { kind: "coupe", reason: "impaye" };
  return { kind: "coupe", reason: f.status === "canceled" ? "resilie" : "fin-gratuite" };
}

/** Pages encore ouvertes à la direction d'un compte coupé : s'abonner, reprendre ses données, fermer son compte. */
const OPEN_WHEN_CUT = [
  "/administration/abonnement",
  "/administration/donnees",
  "/administration/fermer",
  "/administration/journal",
  "/profil",
] as const;
export const openWhenCut = (path: string): boolean =>
  OPEN_WHEN_CUT.some((p) => path === p || path.startsWith(`${p}/`) || path.startsWith(`${p}?`));

/** Rappel à envoyer maintenant avant la fin de la période gratuite (le plus proche non envoyé), sinon null. */
export function dueFreeReminder(freeUntil: Date, now: Date, sent: Readonly<Record<string, string>>): string | null {
  const left = (freeUntil.getTime() - now.getTime()) / DAY;
  if (left <= 0) return sent[freeKey(freeUntil, 0)] ? null : freeKey(freeUntil, 0);
  // Du plus proche au plus lointain : un serveur arrêté quelques jours n'envoie pas trois rappels d'un coup.
  const day = [...FREE_REMINDER_DAYS].reverse().find((d) => left <= d);
  if (!day) return null;
  return sent[freeKey(freeUntil, day)] ? null : freeKey(freeUntil, day);
}
const freeKey = (freeUntil: Date, day: number) => `fin-${day}:${freeUntil.toISOString().slice(0, 10)}`;
