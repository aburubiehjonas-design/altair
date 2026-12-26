/**
 * Prix d'achat tirés des lignes de factures fournisseurs (Pennylane), règles pures, sans base.
 * Une ligne est reliée à un article par, dans l'ordre : correspondance déjà confirmée (fournisseur + libellé), référence
 * (code-barres, référence fournisseur), puis ressemblance du libellé (nom ou libellés déjà vus de l'article) assez forte
 * et sans concurrent proche. Sinon elle reste « à confirmer » avec des suggestions. Le prix est ramené à l'unité de stock
 * (kg, g, L, pièce, colis via le conditionnement) : montant HT ÷ quantité en unité de stock, à défaut prix unitaire ÷ facteur.
 * Aucun flottant : chaînes décimales et `D`.
 */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { horsAlphabetLatin } from "@/lib/format/sans-accent";
import { D, labelIndex, normalizeLabel, toStock } from "@/lib/finance";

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
  return (/[a-z]{3}/.test(n) || horsAlphabetLatin(n)) && !NOT_PRODUCT.test(n);
}

/**
 * Rapproche des lignes de factures et des articles. Noms, libellés déjà vus et références sont rangés une seule fois : les
 * relire à chaque ligne arrêtait le serveur dès quelques milliers de lignes (C13-098). `links` : correspondances confirmées
 * (clé → article, ou null = « pas un produit stocké »).
 */
export function invoiceLineMatcher(items: readonly ItemForMatch[], links: ReadonlyMap<string, string | null>) {
  const known = new Set(items.map((i) => i.id));
  const byRef = new Map<string, Set<number>>(),
    labels: string[] = [],
    owner: number[] = [];
  const refKey = (r: string) => normalizeLabel(r).replace(/ /g, "");
  items.forEach((it, i) => {
    for (const label of new Set([it.name, ...it.aliases])) {
      labels.push(label);
      owner.push(i);
    }
    for (const r of it.references) {
      const key = refKey(r);
      byRef.set(key, (byRef.get(key) ?? new Set()).add(i));
    }
  });
  const near = labelIndex(labels);
  const byLabel = (label: string): LineMatch => {
    const best = new Map<number, number>();
    for (const { i, score } of near(label, SUGGEST_SCORE))
      best.set(owner[i]!, Math.max(score, best.get(owner[i]!) ?? 0));
    // À note égale, l'ordre des articles.
    const [first, second, third] = [...best].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    if (first && first[1] >= AUTO_LINK_SCORE && (!second || first[1] - second[1] >= AUTO_LINK_MARGIN))
      return { kind: "lie", itemId: items[first[0]]!.id, method: "libelle", score: first[1] };
    return {
      kind: "a_confirmer",
      suggestions: [first, second, third].flatMap((x) => (x ? [{ itemId: items[x[0]]!.id, score: x[1] }] : [])),
    };
  };
  // Un même libellé revient à chaque livraison.
  const seen = new Map<string, LineMatch>();
  return (line: InvoiceLineIn, supplier: string | null): LineMatch => {
    const id = links.get(linkKey(supplier, line.label));
    if (id === null) return { kind: "ignore" };
    if (id !== undefined)
      return known.has(id)
        ? { kind: "lie", itemId: id, method: "confirme", score: 1 }
        : { kind: "a_confirmer", suggestions: [] };
    if (!looksLikeProduct(line.label)) return { kind: "ignore" };
    const ref = line.reference ? refKey(line.reference) : "";
    const hits = ref.length >= 3 ? byRef.get(ref) : undefined;
    if (hits?.size === 1) return { kind: "lie", itemId: items[[...hits][0]!]!.id, method: "reference", score: 1 };
    const found = seen.get(line.label) ?? byLabel(line.label);
    seen.set(line.label, found);
    return found;
  };
}

/** Article d'une seule ligne de facture. */
export const matchInvoiceLine = (
  line: InvoiceLineIn,
  supplier: string | null,
  items: readonly ItemForMatch[],
  links: ReadonlyMap<string, string | null>,
): LineMatch => invoiceLineMatcher(items, links)(line, supplier);

/** Plus grandes valeurs que la base garde (19 chiffres) : une seule ligne au-delà arrêtait la mise à jour de tous les prix (C13-181). */
const MAX_QUANTITY = new D("1e15");
const MAX_PRICE = new D("1e13");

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
    const price = pu.div(one.q).toDecimalPlaces(6, D.ROUND_HALF_UP);
    if (one.q.gte(MAX_QUANTITY) || price.gte(MAX_PRICE)) return fail("quantité ou prix hors limites");
    return { quantity: one.q.toFixed(), unitPriceHt: price.toFixed() };
  }
  const s = toStock(item, q, line.unit);
  if (!s.q || s.q.lte(0)) return fail(s.why ?? "unité non convertible");
  const amount = total ?? (pu !== null ? pu.times(q) : null);
  if (amount === null || amount.lt(0)) return fail("montant illisible");
  const quantity = s.q.toDecimalPlaces(4, D.ROUND_HALF_UP),
    price = amount.div(s.q).toDecimalPlaces(6, D.ROUND_HALF_UP);
  if (quantity.gte(MAX_QUANTITY) || price.gte(MAX_PRICE)) return fail("quantité ou prix hors limites");
  return { quantity: quantity.toFixed(), unitPriceHt: price.toFixed() };
}
