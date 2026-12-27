/**
 * Produits sans prix connu dans un brouillon préparé par ALTAIR (audit Achats du 21/12/2026, ACH100-03) : la ligne est gardée
 * à 0 € (le bon exige un prix), et le commentaire le dit pour que le prix soit saisi avant l'envoi, au lieu d'un 0 muet.
 */
import { D } from "@/lib/finance/decimal";
import { type Money, formatEUR } from "@/lib/finance/money";
import { pluriel } from "@/lib/format/pluriel";

const cut = (n: string) => (n.length > 60 ? `${n.slice(0, 59)}…` : n);
/** Cinq noms au plus, puis « et 3 autres ». */
export const shownNames = (names: readonly string[]) =>
  names.slice(0, 5).map(cut).join(", ") + (names.length > 5 ? ` et ${pluriel(names.length - 5, "autre")}` : "");

export function unpricedNote(names: readonly string[]): string {
  return names.length
    ? ` Prix inconnu, à saisir avant l'envoi (« à confirmer » sur le bon sinon) : ${shownNames(names)}.`
    : "";
}

/** Produits de la commande récurrente archivés depuis : absents du brouillon, qui le dit à la relecture (C03-310). */
export function archivedNote(names: readonly string[]): string {
  return names.length ? ` Non repris (archivé) : ${shownNames(names)}.` : "";
}

/** Écrit à la place d'un prix inconnu : « 0,00 € » se lisait « gratuit » chez le fournisseur (C03-291). */
export const PRICE_TO_CONFIRM = "à confirmer";
export const isUnpriced = (unitPriceHt: string) => new D(unitPriceHt).isZero();

/** Aucun prix connu dans tout le bon : son total n'est pas « 0,00 € », il est à confirmer (C03-351). */
export const noPriceKnown = (unitPrices: readonly string[]) => unitPrices.length > 0 && unitPrices.every(isUnpriced);

/** « hors 2 produits au prix à confirmer », à côté d'un total qui ne les compte pas ; vide si tous les prix sont connus. */
export function unpricedInTotal(unitPrices: readonly string[]): string {
  const n = unitPrices.filter(isUnpriced).length;
  return n ? `hors ${pluriel(n, "produit")} au prix à confirmer` : "";
}

/** Lignes dont le prix reste inconnu, avant ou après la réception ; même règle que `unpricedLinesSql`. */
export const unpricedLines = (
  lines: readonly { unitPriceHt: string; receivedQuantity: string | null; receivedUnitPriceHt: string | null }[],
  received: boolean,
): number =>
  lines.filter(
    (l) =>
      isUnpriced(l.unitPriceHt) &&
      (!received || (!isUnpriced(l.receivedQuantity ?? "0") && isUnpriced(l.receivedUnitPriceHt ?? "0"))),
  ).length;

/** « hors 2 prix à confirmer », sous un montant de liste ; vide si tous les prix sont connus. */
export const unpricedShort = (n: number): string => (n > 0 ? `hors ${n} prix à confirmer` : "");

/** Montant d'une liste et sa note : nul seulement parce qu'aucun prix n'est connu, il se lit « à confirmer » (C03-351). */
export const listAmount = (amount: Money, unpriced: number): { amount: string; unpriced: string } =>
  unpriced > 0 && amount.isZero()
    ? { amount: "À confirmer", unpriced: "" }
    : { amount: formatEUR(amount), unpriced: unpricedShort(unpriced) };
