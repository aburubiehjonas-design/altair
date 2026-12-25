import { z } from "zod";
import { D, Money, fromHT, parseVatRate } from "@/lib/finance";
import { formatVatRate } from "@/lib/finance/format";

/**
 * Taux de TVA d'un produit acheté (v0.290, demande du porteur du 08/12/2026 : « mettre les TVA en % car certains produits
 * à 0, 5,5, 10, 20 »). Stockés en fraction (0.055) ; null = pas encore choisi (« Donnée manquante », jamais 0 par défaut).
 */
export const PRODUCT_VAT_RATES = ["0", "0.055", "0.10", "0.20"] as const;
export const PRODUCT_VAT_OPTIONS = PRODUCT_VAT_RATES.map((rate) => ({ value: rate, label: formatVatRate(rate) }));

/** « 5,5 », « 5,5 % », « 0.055 » → « 0.0550 » (4 décimales, format de la colonne) ; vide → null. Seuls 0, 5,5, 10 et 20 % sont admis. */
export function normalizeProductVat(input: string | null | undefined): string | null {
  const s = (input ?? "").trim();
  if (!s) return null;
  const r = parseVatRate(s);
  if (!PRODUCT_VAT_RATES.some((x) => new D(x).eq(r))) throw new Error("Taux de TVA : 0 %, 5,5 %, 10 % ou 20 %.");
  return r.toFixed(4);
}

/** Champ de formulaire : absent = inchangé, vide = retiré, sinon un des 4 taux. */
export const productVatField = z
  .string()
  .optional()
  .nullable()
  .superRefine((v, c) => {
    try {
      if (v !== undefined) normalizeProductVat(v);
    } catch (e) {
      c.addIssue({ code: "custom", message: (e as Error).message });
    }
  })
  .transform((v) => (v === undefined ? undefined : normalizeProductVat(v)));

/** Valeur du menu déroulant pour un taux stocké (« 0.0550 » → « 0.055 »). */
export function vatOptionValue(rate: string | null | undefined): string {
  if (rate === null || rate === undefined) return "";
  return PRODUCT_VAT_RATES.find((x) => new D(x).eq(rate)) ?? "";
}

export const vatLabel = (rate: string | null | undefined) =>
  rate === null || rate === undefined ? "TVA à choisir" : formatVatRate(rate);

/** Audit 60 métiers A-33 (v0.556) : « rosé » = vin, sauf sirop, poivre, eau, pétales… de rose. */
const ALCOHOL =
  /\b(vins?|bieres?|champagnes?|cremants?|proseccos?|spiritueux|whiske?y|rhums?|vodkas?|gins?|liqueurs?|cidres?|aperitifs?|portos?|pastis|cognacs?|armagnacs?|calvados|tequilas?|mezcals?|digestifs?|alcools?|kir|martini|vermouths?|ricard|get 27|baileys|limoncello|grappa|sakes?|ros[eé]s?|provence|tavel|bandol|bordeaux|bourgogne|chablis|sancerre|muscadet|beaujolais|ruinart)\b/;
/** Retiré du nom avant le contrôle ; pas de regard en arrière dans l'expression : Safari 15 ne le lit pas et la page Stocks ne répondrait plus. */
const ROSE_FOOD =
  /(?:sirop|poivre|eau|confit|creme|gelee|petales?|baies|the|infusion|pamplemousse|ail|oignon)s? (?:de |d')?ros[eé]s?\b/g;
/** Boissons sans alcool qui portent un nom d'alcool (bière sans alcool, vin désalcoolisé, 0,0 %). */
const NO_ALCOHOL = /\b(sans alcool|desalcoolisee?s?|0[,.]0 ?%|0[,.]0\b|alcohol free|alcool free)/;
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Taux proposé d'après la catégorie et le nom (à vérifier sur la facture, toujours modifiable) : alimentaire 5,5 %,
 * boisson alcoolisée 20 %, autre boisson 5,5 %, entretien et autres 20 %.
 */
export function suggestProductVat(category: string, name: string, family?: string | null): string {
  if (category === "food") return "0.0550";
  if (category === "beverage") {
    const t = norm(`${family ?? ""} ${name}`);
    // AC-18 (audit Achats du 18/12/2026) : « bière sans alcool », « vin désalcoolisé », « 0,0 % » ne sont pas des alcools.
    if (NO_ALCOHOL.test(t)) return "0.0550";
    return ALCOHOL.test(t.replace(ROSE_FOOD, " ")) ? "0.2000" : "0.0550";
  }
  return "0.2000";
}

export type VatLine = { lineHt: string; vatRate: string | null };
/**
 * TVA d'une commande par taux, d'après le taux de chaque produit. `missing` = lignes sans taux : la TVA et le TTC sont
 * alors incomplets et s'affichent comme tels. Les frais de livraison s'ajoutent à 20 % (`DELIVERY_FEE_VAT_RATE`).
 */
/** TVA des frais de livraison : 20 % (Jonas, 10/12/2026). */
export const DELIVERY_FEE_VAT_RATE = "0.2000";

export function orderVat(lines: VatLine[], deliveryFeeHt?: string | null) {
  const byRate = new Map<string, { ht: Money; vat: Money }>();
  let missing = 0;
  const all =
    deliveryFeeHt && new D(deliveryFeeHt).gt(0)
      ? [...lines, { lineHt: deliveryFeeHt, vatRate: DELIVERY_FEE_VAT_RATE }]
      : lines;
  for (const l of all) {
    if (l.vatRate === null) {
      missing++;
      continue;
    }
    const k = new D(l.vatRate).toFixed(4);
    const b = fromHT(Money.of(l.lineHt), k);
    const cur = byRate.get(k) ?? { ht: Money.zero(), vat: Money.zero() };
    byRate.set(k, { ht: cur.ht.add(b.ht), vat: cur.vat.add(b.vat) });
  }
  const rates = [...byRate]
    .sort(([a], [b]) => new D(a).comparedTo(new D(b)))
    .map(([rate, v]) => ({ rate, label: formatVatRate(rate), ht: v.ht, vat: v.vat }));
  return { rates, vat: Money.sum(rates.map((r) => r.vat)), missing };
}
