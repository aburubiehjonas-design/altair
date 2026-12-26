/** État d'un compte vis-à-vis de l'offre payante : règles pures (dates, droit d'accès, rappels), sans base ni réseau. */
import type { BillingOffer } from "./pricing";

const DAY = 86_400_000;
/** Restaurant ajouté sans abonnement : délai pour l'abonner ou le supprimer. */
export const GRACE_DAYS = 14;
/** Rappels avant la fin de la période gratuite, en jours : les deux premiers laissent le temps du prélèvement. */
export const FREE_REMINDER_DAYS = [45, 25, 7, 1] as const;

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

export type BillingFacts = {
  offer: BillingOffer;
  freeUntil: Date;
  /** Abonnements en cours, et abonnements déjà arrêtés. */
  live: number;
  ended: number;
  /** Facture à régler : l'accès se ferme à partir de cette date (la plus proche). */
  blocksFrom: Date | null;
  /** Un restaurant du compte n'a pas d'abonnement alors qu'un autre en a un. */
  missingSince: Date | null;
  reminders: Readonly<Record<string, string>>;
};

export type BillingState =
  /** Période gratuite, sans abonnement. */
  | { kind: "gratuit"; until: Date; daysLeft: number }
  /** Abonnement en place et à jour. */
  | { kind: "abonne" }
  /** À régler avant `until`, sinon l'accès se ferme. */
  | { kind: "impaye"; until: Date; daysLeft: number; why: "facture" | "etablissement" }
  /** Accès fermé : seules la page Abonnement et la récupération des données restent ouvertes. */
  | { kind: "coupe"; reason: "fin-gratuite" | "deja-utilisee" | "impaye" | "etablissement" | "resilie" };

/** Marques posées dans `reminders` à côté des e-mails envoyés. */
export const MARK = {
  /** Cette entreprise a déjà eu sa période gratuite avec un autre compte. */
  reused: "essai-deja-utilise",
  /** Période gratuite confirmée par le fondateur : la règle « une seule fois » ne s'applique plus à ce compte. */
  confirmed: "offre-confirmee",
  /** Fin de période passée sans rappel possible : prolongée une seule fois. */
  extended: "prolongation",
  /** Début du dernier délai accordé pour un restaurant sans abonnement. */
  missing: "delai-etablissement",
  /** Abonnement refusé : la même entreprise doit de l'argent avec un ancien compte. */
  debt: "ancienne-dette",
  /** Le fondateur laisse ce compte s'abonner malgré cette ancienne dette (entreprise reconnue à tort). */
  debtAllowed: "ancienne-dette-autorisee",
} as const;

/** Un nouveau délai pour un restaurant sans abonnement n'est complet qu'après ce temps. */
const MISSING_MEMORY_DAYS = 60;
const SHORT_GRACE_DAYS = 3;

/**
 * Début du délai d'un restaurant sans abonnement. Le supprimer puis le recréer ne redonne pas quatorze jours : dans les
 * deux mois, le délai déjà entamé continue, avec trois jours au moins pour s'abonner.
 */
export function missingStart(reminders: Readonly<Record<string, string>>, now: Date): { since: Date; first: boolean } {
  const known = reminders[MARK.missing] ? new Date(reminders[MARK.missing]!) : null;
  if (!known || now.getTime() - known.getTime() > MISSING_MEMORY_DAYS * DAY) return { since: now, first: true };
  const short = now.getTime() - (GRACE_DAYS - SHORT_GRACE_DAYS) * DAY;
  return { since: new Date(Math.max(known.getTime(), short)), first: false };
}

/**
 * Fermeture d'un compte dont un restaurant n'a pas d'abonnement : quatorze jours, et jamais avant la fin de la période
 * gratuite. Abonner un premier restaurant en avance ne doit pas raccourcir la période promise à tout le compte.
 */
export const missingUntil = (since: Date, freeUntil: Date): Date =>
  new Date(Math.max(since.getTime() + GRACE_DAYS * DAY, freeUntil.getTime()));

const daysTo = (until: Date, now: Date): number => Math.max(0, Math.ceil((until.getTime() - now.getTime()) / DAY));

/** Le membre a été prévenu avant la fermeture : rappel envoyé, prolongation déjà donnée, ou essai déjà pris ailleurs. */
export const warnedOfEnd = (f: Pick<BillingFacts, "freeUntil" | "reminders">): boolean =>
  !!f.reminders[MARK.extended] ||
  !!f.reminders[MARK.reused] ||
  FREE_REMINDER_DAYS.some((d) => !!f.reminders[freeKey(f.freeUntil, d)]);

/**
 * `open` : les abonnements sont ouverts (identifiant créancier et IBAN de l'éditeur enregistrés). Tant qu'ils ne le sont
 * pas, personne n'est jamais coupé, car un membre ne pourrait pas s'abonner. Un compte sans fiche n'est pas concerné.
 *
 * Pas de paiement, pas d'accès : une facture à régler ferme les modules dès le premier jour du mois qu'elle couvre.
 */
export function billingState(f: BillingFacts | null, now: Date, open: boolean): BillingState | null {
  if (!f) return null;
  if (open && f.blocksFrom)
    return now >= f.blocksFrom
      ? { kind: "coupe", reason: "impaye" }
      : { kind: "impaye", until: f.blocksFrom, daysLeft: daysTo(f.blocksFrom, now), why: "facture" };
  if (f.live) {
    if (!open || !f.missingSince) return { kind: "abonne" };
    const until = missingUntil(f.missingSince, f.freeUntil);
    return now < until
      ? { kind: "impaye", until, daysLeft: daysTo(until, now), why: "etablissement" }
      : { kind: "coupe", reason: "etablissement" };
  }
  if (now < f.freeUntil || !open || (!f.ended && !warnedOfEnd(f)))
    return {
      kind: "gratuit",
      until: f.freeUntil,
      daysLeft: daysTo(f.freeUntil, now),
    };
  if (f.ended) return { kind: "coupe", reason: "resilie" };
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
