/**
 * Offre payante d'ALTAIR (décisions du porteur, 21 et 25/12/2026) : règles pures, sans base ni réseau.
 *
 * - Une seule formule : 249 € HT par mois et par restaurant, tous les modules, engagement d'un an.
 * - Offre de lancement : les 10 premiers membres utilisent ALTAIR gratuitement pendant 6 mois ; ensuite, 2 mois d'essai.
 * - Dès deux restaurants abonnés dans le même compte : −15 % sur chaque facture, automatiquement.
 *
 * Montants en centimes entiers et calculs par `Money` : jamais de flottant.
 */
import { Money, formatEUR } from "@/lib/finance/money";
import { COMMITMENT_MONTHS, daysBetween, monthEnd, monthStart } from "./calendar";

export { COMMITMENT_MONTHS };
/** Prix hors taxes, par restaurant et par mois. */
export const PRICE_CENTS = 24900;
export const GROUP_DISCOUNT_PERCENT = 15;
export const GROUP_MIN_ESTABLISHMENTS = 2;
/** TVA des prestations de services (CGI art. 278), en pourcentage. */
export const VAT_PERCENT = 20;

export const LAUNCH_PLACES = 10;
export const LAUNCH_MONTHS = 6;
export const TRIAL_MONTHS = 2;

export type BillingOffer = "lancement" | "essai";
export const OFFER_MONTHS: Record<BillingOffer, number> = { lancement: LAUNCH_MONTHS, essai: TRIAL_MONTHS };
export const OFFER_LABEL: Record<BillingOffer, string> = { lancement: "Offre de lancement", essai: "Essai gratuit" };

/** Places encore libres dans l'offre de lancement : le nombre réel de comptes, jamais un chiffre d'affichage. */
export const placesLeft = (accounts: number): number => Math.max(0, LAUNCH_PLACES - Math.max(0, accounts));

/** La remise de groupe vient du nombre de restaurants abonnés, jamais d'une case à cocher. */
export const groupEligible = (establishments: number) => establishments >= GROUP_MIN_ESTABLISHMENTS;

export type Quote = { gross: Money; discount: Money; ht: Money; vat: Money; ttc: Money };

const cents = (m: Money) => Number(m.toMinor());
export const quoteCents = (q: Quote) => ({ ht: cents(q.ht), vat: cents(q.vat), ttc: cents(q.ttc) });

function total(gross: Money, group: boolean): Quote {
  const discount = group ? gross.mul(GROUP_DISCOUNT_PERCENT).div(100).round() : Money.zero();
  const ht = gross.sub(discount);
  const vat = ht.mul(VAT_PERCENT).div(100).round();
  return { gross, discount, ht, vat, ttc: ht.add(vat) };
}

/** Un mois entier d'un restaurant. */
export const monthQuote = (group = false, priceCents = PRICE_CENTS): Quote => total(Money.fromMinor(priceCents), group);

/** Part d'un mois facturée du jour `from` au jour `to` compris, dans le même mois. */
function monthPart(from: string, to: string, priceCents: number): Money {
  const days = daysBetween(from, to) + 1;
  const all = daysBetween(monthStart(from), monthEnd(from)) + 1;
  const price = Money.fromMinor(priceCents);
  return days === all ? price : price.mul(days).div(all).round();
}

export type PeriodPart = { from: string; to: string; whole: boolean; amount: Money };

/** Mois couverts par une période, le premier au prorata des jours s'il a déjà commencé. */
export function periodParts(from: string, to: string, priceCents = PRICE_CENTS): PeriodPart[] {
  if (to < from) throw new RangeError("Période vide");
  const parts: PeriodPart[] = [];
  for (let start = from; start <= to;) {
    const last = monthEnd(start) < to ? monthEnd(start) : to;
    parts.push({
      from: start,
      to: last,
      whole: start === monthStart(start) && last === monthEnd(start),
      amount: monthPart(start, last, priceCents),
    });
    start = monthStart(last, 1);
  }
  return parts;
}

/** Prix d'une période entière : remise puis TVA, arrondies une seule fois sur la facture. */
export const periodQuote = (from: string, to: string, group: boolean, priceCents = PRICE_CENTS): Quote =>
  total(Money.sum(periodParts(from, to, priceCents).map((p) => p.amount)), group);

/** « 249 € » ou « 58,65 € » : sans décimales quand le montant est rond (affichage des prix publics). */
export const priceLabel = (m: Money): string => formatEUR(m).replace(",00", "");
export const centsLabel = (n: number): string => formatEUR(Money.fromMinor(n));
