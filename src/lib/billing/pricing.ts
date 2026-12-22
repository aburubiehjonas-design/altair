/**
 * Offre payante d'ALTAIR (décision du porteur, 21/12/2026) : règles pures, sans base ni réseau.
 *
 * - Offre de lancement : les 10 premiers membres inscrits utilisent ALTAIR gratuitement pendant 6 mois.
 * - Ensuite, chaque nouveau membre a 2 mois d'essai gratuit, sans carte bancaire.
 * - Puis 69 € HT par module, par établissement et par mois, ou 249 € HT pour tous les modules. Sans engagement.
 * - Groupe (au moins deux établissements) : −15 % avec un engagement d'un an, renouvelé à la date anniversaire.
 *
 * Montants en centimes entiers et calculs par `Money` : jamais de flottant.
 */
import { Money, formatEUR } from "@/lib/finance/money";
import { PACK_CODES, type PackCode } from "@/lib/modules/packs";

/** Prix hors taxes, par établissement et par mois. */
export const MODULE_PRICE_CENTS = 6900;
export const ALL_MODULES_PRICE_CENTS = 24900;
export const GROUP_DISCOUNT_PERCENT = 15;
export const GROUP_MIN_ESTABLISHMENTS = 2;
export const COMMITMENT_MONTHS = 12;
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

export type Formula = "modules" | "complet";

export type Quote = {
  formula: Formula;
  /** Prix d'une unité (un module, ou la formule complète) avant remise. */
  unitCents: number;
  /** Nombre d'unités facturées : modules × établissements, ou établissements. */
  quantity: number;
  commitment: boolean;
  gross: Money;
  discount: Money;
  ht: Money;
  vat: Money;
  ttc: Money;
};

/** Formule la moins chère pour ces modules : à partir de quatre modules, la formule complète coûte moins. */
export function formulaFor(packs: readonly PackCode[]): Formula {
  return new Set(packs).size * MODULE_PRICE_CENTS >= ALL_MODULES_PRICE_CENTS ? "complet" : "modules";
}

/** Modules réellement ouverts : la formule complète les ouvre tous. */
export function packsIncluded(packs: readonly PackCode[]): PackCode[] {
  return formulaFor(packs) === "complet" ? [...PACK_CODES] : PACK_CODES.filter((c) => packs.includes(c));
}

/** La remise de groupe demande au moins deux établissements et l'engagement d'un an. */
export const groupEligible = (establishments: number) => establishments >= GROUP_MIN_ESTABLISHMENTS;

/** Établissements facturés : pendant l'engagement de groupe, jamais moins que le minimum qui donne droit à la remise. */
export const billedEstablishments = (establishments: number, commitment: boolean): number =>
  commitment ? Math.max(establishments, GROUP_MIN_ESTABLISHMENTS) : establishments;

/** Prix d'une formule. `unit` : prix unitaire réellement facturé par Stripe, quand il diffère du tarif actuel. */
export function quote(
  packs: readonly PackCode[],
  establishments: number,
  commitment: boolean,
  unit?: number | null,
): Quote {
  const modules = new Set(packs).size;
  if (!modules) throw new RangeError("Aucun module choisi");
  if (!Number.isInteger(establishments) || establishments < 1) throw new RangeError("Aucun établissement");
  const formula = formulaFor(packs);
  const unitCents = unit ?? (formula === "complet" ? ALL_MODULES_PRICE_CENTS : MODULE_PRICE_CENTS);
  const quantity = formula === "complet" ? establishments : modules * establishments;
  const gross = Money.fromMinor(unitCents).mul(quantity);
  const discount = commitment ? gross.mul(GROUP_DISCOUNT_PERCENT).div(100).round() : Money.zero();
  const ht = gross.sub(discount);
  const vat = ht.mul(VAT_PERCENT).div(100).round();
  return { formula, unitCents, quantity, commitment, gross, discount, ht, vat, ttc: ht.add(vat) };
}

/** Mois payé en cours : ce qu'il couvre, et le temps qui reste (secondes entières). */
export type PaidMonth = { packs: PackCode[]; establishments: number; leftSeconds: number; monthSeconds: number };

/**
 * Montant hors taxes demandé tout de suite par un changement : la différence avec ce qui est déjà payé, pour le temps qui
 * reste dans le mois. Un module retiré ne donne pas d'avoir. Même calcul que Stripe, à quelques centimes près.
 */
export function dueNow(paid: PaidMonth, packs: readonly PackCode[], establishments: number, engaged: boolean): Money {
  const all = PACK_CODES.filter((c) => paid.packs.includes(c) || packs.includes(c));
  const more = quote(all, Math.max(paid.establishments, establishments), engaged).ht;
  const extra = more.sub(quote(paid.packs, paid.establishments, engaged).ht);
  return extra.compare(Money.zero()) > 0
    ? extra.mul(Math.max(0, paid.leftSeconds)).div(paid.monthSeconds).round()
    : Money.zero();
}

/** « 249 € » ou « 58,65 € » : sans décimales quand le montant est rond (affichage des prix publics). */
export const priceLabel = (m: Money): string => formatEUR(m).replace(",00", "");
export const priceCents = (cents: number): string => priceLabel(Money.fromMinor(cents));
/** Prix d'une unité après la remise de groupe. */
export const groupPriceCents = (cents: number): number =>
  Number(
    Money.fromMinor(cents)
      .mul(100 - GROUP_DISCOUNT_PERCENT)
      .div(100)
      .toMinor(),
  );
/** Prix TTC d'un montant HT en centimes. */
export const ttcCents = (cents: number): number =>
  Number(
    Money.fromMinor(cents)
      .mul(100 + VAT_PERCENT)
      .div(100)
      .toMinor(),
  );
