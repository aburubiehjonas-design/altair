import { formatDiffere } from "@/lib/format/format-differe";

/**
 * Dates de l'abonnement, en jours de Paris (« 2027-03-01 ») : règles pures.
 *
 * Chaque mois se paie d'avance : facture le 10, prélèvement le 15 pour le mois suivant. Un abonnement pris après le 10
 * règle son premier mois par virement : le fichier de la banque est déjà parti.
 */
/** Durée de l'engagement (décision du porteur, 25/12/2026). */
export const COMMITMENT_MONTHS = 12;
/** Jour du mois où partent les factures du mois suivant. */
export const ISSUE_DAY = 10;
/** Jour du mois du prélèvement (ou le premier jour ouvré après). */
export const COLLECT_DAY = 15;
/** Avis avant prélèvement : jours entre la facture et le débit. */
export const NOTICE_DAYS = 5;
/** Restaurant ajouté à un compte déjà ouvert : jours pour régler son premier virement. */
export const ADDED_PLACE_DAYS = 7;
/** Fin d'engagement : arrêt possible jusqu'à un mois avant. */
export const STOP_NOTICE_MONTHS = 1;
/** Rappel de la reprise pour un an, envoyé deux mois avant la fin de l'engagement. */
export const RENEWAL_REMINDER_MONTHS = 2;

const DAY = 86_400_000;
const utc = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (iso: string, n: number) => toIso(utc(iso) + n * DAY);
export const daysBetween = (from: string, to: string) => Math.round((utc(to) - utc(from)) / DAY);

/** Premier jour du mois, décalé de `shift` mois. */
export function monthStart(iso: string, shift = 0): string {
  const [y, m] = iso.split("-").map(Number) as [number, number];
  return toIso(Date.UTC(y, m - 1 + shift, 1));
}
/** Dernier jour du mois, décalé de `shift` mois. */
export const monthEnd = (iso: string, shift = 0): string => addDays(monthStart(iso, shift + 1), -1);
const dayOf = (iso: string) => Number(iso.slice(8));

const PARIS = formatDiffere("en-CA", { timeZone: "Europe/Paris" });
export const parisDay = (d: Date): string => PARIS.format(d);
/** Minuit à Paris ce jour-là (heure d'hiver ou d'été). */
export function parisMidnight(iso: string): Date {
  const winter = new Date(utc(iso) - 3_600_000);
  const summer = new Date(utc(iso) - 7_200_000);
  return parisDay(summer) === iso ? summer : winter;
}
/** Une période gratuite se termine toujours avec un mois : le premier jour payant est un 1er. */
export function freeEnd(wanted: Date): Date {
  const day = parisDay(wanted);
  const first = monthStart(day);
  return parisMidnight(
    day === first && parisMidnight(first).getTime() === wanted.getTime() ? first : monthStart(day, 1),
  );
}

/** Dimanche de Pâques (calcul grégorien de Meeus). */
function easter(y: number): string {
  const a = y % 19,
    b = Math.floor(y / 100),
    c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return toIso(Date.UTC(y, Math.floor(n / 31) - 1, (n % 31) + 1));
}
/** Jour où les banques européennes échangent des prélèvements (calendrier T2). */
export function isBankDay(iso: string): boolean {
  const week = new Date(utc(iso)).getUTCDay();
  if (week === 0 || week === 6) return false;
  const y = Number(iso.slice(0, 4));
  const e = easter(y);
  return ![`${y}-01-01`, addDays(e, -2), addDays(e, 1), `${y}-05-01`, `${y}-12-25`, `${y}-12-26`].includes(iso);
}
export function bankDay(iso: string): string {
  let d = iso;
  while (!isBankDay(d)) d = addDays(d, 1);
  return d;
}
/** `n` jours ouvrés bancaires après ce jour. */
export function addBankDays(iso: string, n: number): string {
  let d = iso;
  for (let i = 0; i < n; i++) d = bankDay(addDays(d, 1));
  return d;
}

const max = (a: string, b: string) => (a > b ? a : b);

/** Jour du prélèvement d'une facture émise ce jour-là pour la période qui commence à `periodStart`. */
export const collectDay = (issuedOn: string, periodStart: string) =>
  bankDay(max(addDays(monthStart(periodStart, -1), COLLECT_DAY - 1), addDays(issuedOn, NOTICE_DAYS)));

export type FirstBilling = {
  from: string;
  to: string;
  /** Premier mois : prélevé avec le prochain fichier, ou réglé par virement tout de suite. */
  by: "prelevement" | "virement";
  collectOn: string;
};

/** Premier mois payant d'un abonnement signé aujourd'hui ; `freeUntil` : premier jour après la période gratuite. */
export function firstBilling(today: string, freeUntil: string): FirstBilling {
  if (freeUntil > today) {
    const issue = addDays(monthStart(freeUntil, -1), ISSUE_DAY - 1);
    const by = today <= issue ? "prelevement" : "virement";
    return { from: freeUntil, to: monthEnd(freeUntil), by, collectOn: collectDay(max(today, issue), freeUntil) };
  }
  // Le mois a commencé : il se paie au jour près, avec le suivant si ses factures sont déjà parties.
  const to = dayOf(today) < ISSUE_DAY ? monthEnd(today) : monthEnd(today, 1);
  return { from: today, to, by: "virement", collectOn: today };
}

/** Dernier jour d'un engagement d'un an : douze mois entiers, plus la fin du mois en cours s'il a déjà commencé. */
export const commitmentEnd = (from: string): string =>
  monthEnd(from, from === monthStart(from) ? COMMITMENT_MONTHS - 1 : COMMITMENT_MONTHS);

/** Dernier jour pour demander l'arrêt à la fin de cet engagement. */
export const stopLimit = (engagedUntil: string): string => monthEnd(engagedUntil, -STOP_NOTICE_MONTHS);
export const renewedUntil = (engagedUntil: string, months = COMMITMENT_MONTHS): string =>
  monthEnd(engagedUntil, months);
/** Premier jour où le rappel de reprise part. */
export const reminderDay = (engagedUntil: string): string => monthStart(engagedUntil, -RENEWAL_REMINDER_MONTHS);

/** Dernier mois à facturer aujourd'hui : le suivant à partir du 10, sinon celui en cours. */
export const invoiceHorizon = (today: string): string => monthEnd(today, dayOf(today) >= ISSUE_DAY ? 1 : 0);

export const dayFr = (iso: string) =>
  new Date(`${iso}T12:00:00Z`)
    .toLocaleDateString("fr-FR", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" })
    .replace(/^1 /, "1er ");
export const monthFr = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("fr-FR", { timeZone: "UTC", month: "long", year: "numeric" });
