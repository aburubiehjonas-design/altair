/**
 * Prix d'achat tirés des lignes de factures fournisseurs (Pennylane), règles pures, sans base.
 * Une ligne est reliée à un article par, dans l'ordre : correspondance déjà confirmée (fournisseur + libellé), référence
 * (code-barres, référence fournisseur), puis ressemblance du libellé (nom ou libellés déjà vus de l'article) assez forte
 * et sans concurrent proche. Sinon elle reste « à confirmer » avec des suggestions. Le prix est ramené à l'unité de stock
 * (kg, g, L, pièce, colis via le conditionnement) : montant HT ÷ quantité en unité de stock, à défaut prix unitaire ÷ facteur.
 * Aucun flottant : chaînes décimales et `D`.
 */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { D, labelSimilarity, normalizeLabel, toStock } from "@/lib/finance";

/** Ressemblance minimale pour relier sans confirmation, et avance minimale sur le deuxième article le plus proche. */
export const AUTO_LINK_SCORE = 0.85;
export const AUTO_LINK_MARGIN = 0.1;
/** Ressemblance minimale pour proposer un article à confirmer. */
export const SUGGEST_SCORE = 0.45;

export interface InvoiceLineIn {
  label: string;
  reference?: string | null;
  quantity: string | null;
  unit?: string | null;
  unitPriceHt?: string | null;
  lineHt?: string | null;
}
export interface ItemForMatch {
  id: string;
  name: string;
  unit: string;
  packSize: string | null;
  aliases: readonly string[];
  references: readonly string[];
}
export type LinkMethod = "confirme" | "reference" | "libelle";
export type LineMatch =
  | { kind: "lie"; itemId: string; method: LinkMethod; score: number }
  | { kind: "ignore" }
  | { kind: "a_confirmer"; suggestions: { itemId: string; score: number }[] };

/** Clé d'une correspondance confirmée : fournisseur et libellé normalisés (chiffres de lot et espaces ignorés). */
export function linkKey(supplier: string | null | undefined, label: string): string {
  return `${normalizeLabel(supplier ?? "")}|${normalizeLabel(label)}`;
}

const dec = (v: string | null | undefined) => {
  if (v === null || v === undefined || String(v).trim() === "") return null;
  try {
    return new D(typedNumber(String(v), ""));
  } catch {
    return null;
  }
};

/**
 * Lignes qui ne sont pas des produits (port, consigne, remise, frais…) : jamais reliées, jamais à confirmer. « Saumon frais »,
 * « Fruits frais de saison » et « Port-Salut » sont des produits : « frais » ne compte qu'en tête ou devant une charge.
 */
const NOT_PRODUCT =
  /^frais\b|\bfrais (?:de |d )?(?:port|livraison|transport|gestion|dossier|facturation|service|traitement|emballage|preparation|carburant|deplacement|fixes?)\b|\bport\b(?! salut)|\b(transport|livraison|consigne|deconsigne|remise|ristourne|escompte|eco[- ]?participation|eco[- ]?contribution|taxe|cotisation|abonnement|location|acompte|avoir)\b/;
export function looksLikeProduct(label: string): boolean {
  const n = normalizeLabel(label);
  return /[a-z]{3}/.test(n) && !NOT_PRODUCT.test(n);
}

/** Article d'une ligne de facture. `links` : correspondances confirmées (clé → article, ou null = « pas un produit stocké »). */
export function matchInvoiceLine(
  line: InvoiceLineIn,
  supplier: string | null,
  items: readonly ItemForMatch[],
  links: ReadonlyMap<string, string | null>,
): LineMatch {
  const key = linkKey(supplier, line.label);
  if (links.has(key)) {
    const id = links.get(key)!;
    return id === null
      ? { kind: "ignore" }
      : items.some((i) => i.id === id)
        ? { kind: "lie", itemId: id, method: "confirme", score: 1 }
        : { kind: "a_confirmer", suggestions: [] };
  }
  if (!looksLikeProduct(line.label)) return { kind: "ignore" };
  const ref = line.reference ? normalizeLabel(line.reference).replace(/ /g, "") : "";
  if (ref.length >= 3) {
    const hits = items.filter((i) => i.references.some((r) => normalizeLabel(r).replace(/ /g, "") === ref));
    if (hits.length === 1) return { kind: "lie", itemId: hits[0]!.id, method: "reference", score: 1 };
  }
  const scored = items
    .map((i) => ({
      itemId: i.id,
      score: Math.max(labelSimilarity(i.name, line.label), ...i.aliases.map((a) => labelSimilarity(a, line.label))),
    }))
    .filter((s) => s.score >= SUGGEST_SCORE)
    .sort((a, b) => b.score - a.score);
  const [best, second] = scored;
  if (best && best.score >= AUTO_LINK_SCORE && (!second || best.score - second.score >= AUTO_LINK_MARGIN))
    return { kind: "lie", itemId: best.itemId, method: "libelle", score: best.score };
  return { kind: "a_confirmer", suggestions: scored.slice(0, 3) };
}

export type LinePrice = { quantity: string; unitPriceHt: string } | { quantity: null; unitPriceHt: null; why: string };

/** Quantité en unité de stock et prix HT par unité de stock (6 décimales), ou la raison de l'échec. */
export function priceInStockUnit(line: InvoiceLineIn, item: Pick<ItemForMatch, "unit" | "packSize">): LinePrice {
  const q = dec(line.quantity),
    total = dec(line.lineHt),
    pu = dec(line.unitPriceHt);
  const fail = (why: string): LinePrice => ({ quantity: null, unitPriceHt: null, why });
  if (q === null || q.lte(0)) {
    // Sans quantité : prix unitaire seulement si l'unité est déjà celle du stock (ou absente).
    if (pu === null || pu.lt(0)) return fail("quantité et prix illisibles");
    const one = toStock(item, new D(1), line.unit);
    if (!one.q || one.q.lte(0)) return fail(one.why ?? "unité non convertible");
    return { quantity: one.q.toFixed(), unitPriceHt: pu.div(one.q).toDecimalPlaces(6, D.ROUND_HALF_UP).toFixed() };
  }
  const s = toStock(item, q, line.unit);
  if (!s.q || s.q.lte(0)) return fail(s.why ?? "unité non convertible");
  const amount = total ?? (pu !== null ? pu.times(q) : null);
  if (amount === null || amount.lt(0)) return fail("montant illisible");
  return {
    quantity: s.q.toDecimalPlaces(4, D.ROUND_HALF_UP).toFixed(),
    unitPriceHt: amount.div(s.q).toDecimalPlaces(6, D.ROUND_HALF_UP).toFixed(),
  };
}
