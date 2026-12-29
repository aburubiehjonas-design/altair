/**
 * RappelConso (v0.172) : lecture des fiches publiques et croisement avec les produits d'un restaurant.
 * Fonctions pures (aucun accès base ni réseau) : testées dans tests/unit/recalls.test.ts.
 *
 * Source : API Explore v2.1 de data.economie.gouv.fr, jeu « rappelconso-v2-gtin-espaces » (vérifiée le 01/12/2026,
 * INTEGRATION_REGISTRY.md). Champ identification_produits : « GTIN$lot$type de date$date$ » par produit.
 */
import { pushTo } from "@/lib/cache/memo";
import { sansAccent } from "@/lib/format/sans-accent";
import { lotsIn, sameLotKey } from "@/lib/haccp/lot-number";

export const RAPPELCONSO_DATASET = "rappelconso-v2-gtin-espaces";
export const RAPPELCONSO_API = `https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/${RAPPELCONSO_DATASET}/records`;

/** Fiche telle que renvoyée par l'API (champs utilisés seulement ; tout est facultatif côté source). */
export type RawRecall = {
  id?: number | null;
  numero_fiche?: string | null;
  numero_version?: number | null;
  date_publication?: string | null;
  categorie_produit?: string | null;
  sous_categorie_produit?: string | null;
  marque_produit?: string | null;
  modeles_ou_references?: string | null;
  identification_produits?: string[] | string | null;
  libelle?: string | null;
  motif_rappel?: string | null;
  risques_encourus?: string | null;
  conduites_a_tenir_par_le_consommateur?: string | null;
  zone_geographique_de_vente?: string | null;
  distributeurs?: string | null;
  lien_vers_la_fiche_rappel?: string | null;
  liens_vers_les_images?: string | null;
  date_de_fin_de_la_procedure_de_rappel?: string | null;
};

export type ParsedRecall = {
  sourceId: number;
  ficheNumber: string | null;
  version: number | null;
  publishedAt: Date;
  label: string;
  brand: string | null;
  subcategory: string | null;
  references: string | null;
  gtins: string[];
  lots: string[];
  reason: string | null;
  risks: string | null;
  consumerActions: string | null;
  saleArea: string | null;
  distributors: string | null;
  ficheUrl: string | null;
  imageUrl: string | null;
  endsOn: string | null;
};

const clean = (v: unknown, max = 2000): string | null => {
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
};
const httpsOnly = (v: string | null) => (v && /^https:\/\/[^\s]+$/i.test(v) ? v : null);

/** Ne garde que les chiffres ; un GTIN valide a 8, 12, 13 ou 14 chiffres. */
export function normalizeGtin(v: string | null | undefined): string | null {
  const d = (v ?? "").replace(/\D/g, "");
  if (![8, 12, 13, 14].includes(d.length)) return null;
  // Forme commune sur 14 chiffres : un EAN-13 et le même GTIN-14 préfixé de 0 se comparent.
  return d.padStart(14, "0");
}

/**
 * Même produit, vendu à l'unité ou en carton : le carton porte un premier chiffre de 1 à 8 et une autre clé de contrôle, les
 * douze chiffres entre les deux sont ceux de l'unité. La fiche officielle cite l'unité, le catalogue a parfois le code scanné
 * sur le carton : le rappel passait inaperçu (C01-384). 9 = poids variable, comparé en entier.
 */
export const memeProduit = (gtin14: string): string => (gtin14.startsWith("9") ? gtin14 : gtin14.slice(1, 13));

/** Mention « tous les lots », « tous lots », « l'ensemble des lots » : pas un numéro de lot. */
const ALL_LOTS =
  /^\s*(tous\s+(les\s+)?lots?|toutes?|tous|l['’]?\s*ensemble\s+des\s+lots|ensemble\s+des\s+lots|lots?\s+concern[ée]s?\s*:?\s*tous)\s*$/i;

/** Transforme une fiche brute ; renvoie null si elle est inutilisable (sans identifiant, date ou libellé) ou hors alimentation. */
export function parseRecall(r: RawRecall): ParsedRecall | null {
  if (typeof r.id !== "number" || !Number.isInteger(r.id)) return null;
  if ((r.categorie_produit ?? "").toLowerCase().trim() !== "alimentation") return null;
  const publishedAt = r.date_publication ? new Date(r.date_publication) : null;
  if (!publishedAt || Number.isNaN(publishedAt.getTime())) return null;
  const label = clean(r.libelle, 300) ?? clean(r.modeles_ou_references, 300);
  if (!label) return null;
  const ids = Array.isArray(r.identification_produits)
    ? r.identification_produits
    : typeof r.identification_produits === "string"
      ? [r.identification_produits]
      : [];
  const gtins = new Set<string>(),
    lots = new Set<string>();
  for (const line of ids) {
    if (typeof line !== "string") continue;
    const [gtin, lot] = line.split("$");
    const g = normalizeGtin(gtin);
    if (g) gtins.add(g);
    // Un même champ peut porter plusieurs lots séparés par des espaces, virgules ou points-virgules.
    // « tous les lots » (fréquent depuis fin 2026) n'est pas un numéro : tout le produit est rappelé, le code-barres suffit (v0.385).
    for (const part of (lot ?? "").split(/[;,]| et /i)) {
      if (ALL_LOTS.test(part)) continue;
      for (const l of lotsIn(part)) lots.add(l);
    }
  }
  const endsOn = clean(r.date_de_fin_de_la_procedure_de_rappel, 30);
  return {
    sourceId: r.id,
    ficheNumber: clean(r.numero_fiche, 40),
    version: typeof r.numero_version === "number" ? r.numero_version : null,
    publishedAt,
    label,
    brand: clean(r.marque_produit, 200),
    subcategory: clean(r.sous_categorie_produit, 200),
    references: clean(r.modeles_ou_references, 1000),
    gtins: [...gtins].slice(0, 200),
    lots: [...lots].slice(0, 500),
    reason: clean(r.motif_rappel),
    risks: clean(r.risques_encourus),
    consumerActions: clean(r.conduites_a_tenir_par_le_consommateur, 600)?.replace(/\|/g, " · ") ?? null,
    saleArea: clean(r.zone_geographique_de_vente, 600),
    distributors: clean(r.distributeurs, 1000),
    ficheUrl: httpsOnly(clean(r.lien_vers_la_fiche_rappel, 500)),
    imageUrl: httpsOnly(clean(r.liens_vers_les_images?.split("|")[0], 500)),
    endsOn: endsOn && /^\d{4}-\d{2}-\d{2}/.test(endsOn) ? endsOn.slice(0, 10) : null,
  };
}

const STOP = new Set([
  "avec",
  "sans",
  "pour",
  "dans",
  "aux",
  "des",
  "les",
  "une",
  "sur",
  "par",
  "the",
  "and",
  "produit",
  "produits",
  "lot",
  "lots",
  "frais",
  "fraiche",
  "fraiches",
  "nature",
  "sachet",
  "barquette",
  "boite",
  "pack",
  "gamme",
  "marque",
  "plusieurs",
  "references",
  "reference",
  "divers",
]);

/** Mots significatifs (4 lettres et plus, sans accents ni mots outils). */
export function keywords(v: string | null | undefined): Set<string> {
  const out = new Set<string>();
  // « Œufs » et « bœuf » : la ligature coupait le mot, qui n'était jamais comparé.
  for (const w of sansAccent(v ?? "").split(/[^a-z0-9]+/)) {
    if (w.length >= 4 && !STOP.has(w) && !/^\d+$/.test(w))
      out.add(w.endsWith("s") && w.length > 4 ? w.slice(0, -1) : w);
  }
  return out;
}

export type RecallProduct = {
  kind: "produit" | "etiquette" | "lot_stock" | "reception";
  id: string;
  name: string;
  brand?: string | null;
  barcode?: string | null;
  lot?: string | null;
  when?: string | null;
  /** Moment exact où le produit est entré ou a été ouvert ici ; absent pour le catalogue. */
  at?: Date | null;
};
export type RecallMatch = {
  strength: "certain" | "probable" | "a_verifier";
  reasons: string[];
  products: RecallProduct[];
};

/** Ce qu'on compare d'un produit, préparé une fois : il est relu pour chaque fiche des 90 derniers jours (C10-168). */
type ProduitPrepare = { gtin: string | null; lots: string[]; marque: Set<string>; nom: Set<string> };
const prepares = new WeakMap<RecallProduct, ProduitPrepare>();
function preparer(p: RecallProduct): ProduitPrepare {
  let x = prepares.get(p);
  if (!x) {
    const etiquette = p.kind === "etiquette";
    x = {
      gtin: normalizeGtin(p.barcode),
      lots: lotsIn(p.lot).map(sameLotKey),
      marque: etiquette ? keywords(p.brand) : new Set(),
      nom: etiquette && p.brand ? keywords(p.name) : new Set(),
    };
    prepares.set(p, x);
  }
  return x;
}

type FicheComparee = Pick<ParsedRecall, "gtins" | "lots" | "brand" | "label" | "references">;

/**
 * Croise beaucoup de fiches avec les mêmes produits : ceux-ci sont rangés par code-barres, par lot et par mot de la marque, et
 * chaque fiche n'est comparée qu'aux produits qui partagent au moins l'un des trois. Sans cela, deux mille fiches relisaient
 * chacune toutes les étiquettes de tous les restaurants, trente secondes à chaque passe (C10-168). Même réponse que
 * `matchRecall` sur tous les produits, qui restent dans leur ordre.
 */
export function croisementDe(products: readonly RecallProduct[]): (recall: FicheComparee) => RecallMatch | null {
  const parCode = new Map<string, number[]>(),
    parLot = new Map<string, number[]>(),
    parMarque = new Map<string, number[]>();
  products.forEach((p, i) => {
    const x = preparer(p);
    if (x.gtin) pushTo(parCode, memeProduit(x.gtin), i);
    for (const l of x.lots) pushTo(parLot, l, i);
    for (const w of x.marque) pushTo(parMarque, w, i);
  });
  return (recall) => {
    const rangs = new Set<number>();
    const ajouter = (l: number[] | undefined) => l?.forEach((i) => rangs.add(i));
    for (const g of recall.gtins) ajouter(parCode.get(memeProduit(g)));
    for (const l of recall.lots) ajouter(parLot.get(sameLotKey(l)));
    if (parMarque.size) for (const w of keywords(recall.brand)) ajouter(parMarque.get(w));
    if (!rangs.size) return null;
    return matchRecall(
      recall,
      [...rangs].sort((a, b) => a - b).map((i) => products[i]!),
    );
  };
}

/**
 * Croise une fiche avec les produits d'un établissement :
 * - même code-barres : « certain » si le lot correspond aussi ou si la fiche n'en cite pas, sinon « probable » ;
 * - même numéro de lot seul (étiquette photographiée, lot en stock) : « probable » ;
 * - même marque et au moins un mot du libellé sur une étiquette reçue : « à vérifier ».
 * Rien du tout : null (aucune alerte).
 */
export function matchRecall(recall: FicheComparee, products: readonly RecallProduct[]): RecallMatch | null {
  const gtins = new Set(recall.gtins),
    memes = new Set(recall.gtins.map(memeProduit)),
    lots = new Set(recall.lots.map(sameLotKey));
  const brandKw = keywords(recall.brand);
  const labelKw = new Set([...keywords(recall.label), ...keywords(recall.references)]);
  for (const b of brandKw) labelKw.delete(b);
  const hits: { p: RecallProduct; s: RecallMatch["strength"]; why: string }[] = [];
  for (const p of products) {
    const x = preparer(p),
      g = x.gtin;
    const lotHit = x.lots.some((l) => lots.has(l));
    if (g && memes.has(memeProduit(g))) {
      const code = gtins.has(g) ? "code-barres" : "code-barres du carton ou de l'unité";
      hits.push({
        p,
        s: lotHit || !lots.size ? "certain" : "probable",
        why: lotHit
          ? `${code} et lot ${p.lot} identiques`
          : `${code} ${p.barcode} identique${lots.size ? " (lot à contrôler)" : ""}`,
      });
      continue;
    }
    if (lotHit) {
      hits.push({ p, s: "probable", why: `lot ${p.lot} identique` });
      continue;
    }
    if (p.kind === "etiquette" && brandKw.size && labelKw.size) {
      const sameBrand = [...brandKw].some((w) => x.marque.has(w));
      const common = [...labelKw].filter((w) => x.nom.has(w));
      if (sameBrand && common.length)
        hits.push({ p, s: "a_verifier", why: `même marque et « ${common.slice(0, 3).join(", ")} » dans le nom` });
    }
  }
  if (!hits.length) return null;
  hits.sort((a, b) => STRENGTH_RANK[a.s] - STRENGTH_RANK[b.s]);
  const seen = new Set<string>();
  const products2 = hits.filter((h) => !seen.has(`${h.p.kind}:${h.p.id}`) && seen.add(`${h.p.kind}:${h.p.id}`));
  return {
    strength: hits[0]!.s,
    reasons: [...new Set(products2.map((h) => `${h.p.name} : ${h.why}`))].slice(0, 8),
    products: products2.map((h) => h.p).slice(0, 20),
  };
}

/**
 * Produits d'un lot rappelé arrivés ou ouverts après `closedAt` (C01-167) : un rappel clos « produit non présent » restait
 * muet quand le lot en cause était livré ensuite. Seul le n° de lot compte : la même marque livrée chaque jour ne rouvre rien.
 */
export function recalledLotsSince(
  recall: Pick<ParsedRecall, "lots">,
  products: readonly RecallProduct[],
  closedAt: Date,
): RecallProduct[] {
  const lots = new Set(recall.lots.map(sameLotKey));
  return products.filter((p) => !!p.at && p.at > closedAt && preparer(p).lots.some((l) => lots.has(l)));
}

/**
 * Produits d'un lot rappelé qu'aucun écart déjà ouvert pour ce rappel ne cite (C01-292) : la fiche a été étendue à un autre
 * lot, ou un second lot rappelé a été livré. Le texte des écarts sert de mémoire : un lot cité ne revient pas.
 */
export function recalledLotsNotCited(
  recall: Pick<ParsedRecall, "lots">,
  products: readonly RecallProduct[],
  details: readonly string[],
): RecallProduct[] {
  const lots = new Set(recall.lots.map(sameLotKey));
  // Seuls les produits d'un lot rappelé comptent : chercher tous les autres dans le texte des écarts ne changeait rien.
  const keys = (p: RecallProduct) => preparer(p).lots;
  const concerned = products.filter((p) => keys(p).some((k) => lots.has(k)));
  if (!concerned.length) return [];
  const cited = (lot: string) =>
    details.some((d) => d.split(`lot ${lot}`).some((rest, i) => i > 0 && !/^[\p{L}\p{N}]/u.test(rest)));
  const seen = new Set(concerned.filter((p) => p.lot && cited(p.lot)).flatMap(keys));
  return concerned.filter((p) => keys(p).some((k) => lots.has(k) && !seen.has(k)));
}

/** Du plus sûr au moins sûr. */
export const STRENGTH_RANK: Record<RecallMatch["strength"], number> = { certain: 0, probable: 1, a_verifier: 2 };

export const STRENGTH_LABEL: Record<RecallMatch["strength"], string> = {
  certain: "Concerné",
  probable: "Probablement concerné",
  a_verifier: "À vérifier",
};

/** Force du rapprochement, relue dans le titre de l'action corrective (« Rappel produit (à vérifier) : … »). */
export function strengthOfTitle(title: string): RecallMatch["strength"] {
  const t = title.toLowerCase();
  if (t.includes(`(${STRENGTH_LABEL.a_verifier.toLowerCase()})`)) return "a_verifier";
  if (t.includes(`(${STRENGTH_LABEL.probable.toLowerCase()})`)) return "probable";
  return "certain";
}

/**
 * Pourquoi ce rappel vous concerne, relu dans le détail de l'écart. Le motif, le risque, la consigne et la fiche officielle ont
 * déjà leur place sur la carte : sans motif publié, tout était écrit deux fois, adresse web comprise (C01-362).
 */
export const recallWhy = (detail: string): string => detail.split(/ (?:Motif|Risque|À faire|Fiche officielle) : /)[0]!;
