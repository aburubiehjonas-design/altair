/**
 * Apprentissage des références lues sur les bons de livraison (règles pures, sans base).
 * Une ligne du bon rapprochée **par son libellé** (ressemblance forte) d'un produit commandé apprend sa référence :
 * code-barres (EAN/UPC/GTIN à clé valide) sur la fiche produit, sinon référence fournisseur. Rien n'est écrasé : un champ
 * déjà rempli reste tel quel, et un code-barres déjà porté par un autre produit n'est pas repris.
 */
import { normalizeBarcode } from "./barcode";

/** Ressemblance de libellé minimale pour apprendre (plus stricte que le seuil de rapprochement, 0,6). */
export const LEARN_MIN_SCORE = 0.85;

export type LearnedKind = "barcode" | "supplier_ref";
export interface LearnCandidate {
  itemId: string;
  /** Score du rapprochement (1,01 = déjà reconnu par sa référence : rien à apprendre). */
  score: number;
  docReference: string | null | undefined;
  itemBarcode: string | null;
  itemSupplierRef: string | null;
  /** La référence fournisseur de la fiche n'est apprise que pour son fournisseur habituel (ou une fiche sans fournisseur). */
  itemDefaultSupplierId: string | null;
}
export interface Learned {
  itemId: string;
  kind: LearnedKind;
  code: string;
}

/** Référence propre (espaces retirés), ou null si ce n'est pas une référence plausible (au moins un chiffre, 3 à 20 signes). */
export function cleanReference(raw: string | null | undefined): string | null {
  const v = (raw ?? "").replace(/\s+/g, "").trim();
  if (v.length < 3 || v.length > 20 || !/\d/.test(v) || !/^[A-Z0-9][A-Z0-9./-]*$/i.test(v)) return null;
  return v.toUpperCase();
}

/** Code-barres valide (forme normalisée) ou null, sans lever d'erreur. */
export function barcodeOrNull(raw: string | null | undefined): string | null {
  const v = (raw ?? "").replace(/[\s-]/g, "");
  if (!/^\d{8,14}$/.test(v)) return null;
  try {
    return normalizeBarcode(v);
  } catch {
    return null;
  }
}

/** Clé « ce produit porte cette référence ». */
export const referenceKey = (itemId: string, reference: string | null | undefined): string =>
  `${itemId}:${cleanReference(reference) ?? ""}`;

/**
 * Ce qu'il faut apprendre. `takenBarcodes` : codes-barres déjà portés par un produit de l'organisation. Un même code lu
 * pour deux produits du bon n'est appris pour aucun (ambigu). Une référence fournisseur n'a pas de clé de contrôle comme un
 * code-barres : « FB01 » lu « FBO1 » serait ensuite imprimé sur les bons de commande. Elle n'est apprise que si un bon
 * d'une autre commande portait déjà la même pour ce produit (`confirmed`, clés de `referenceKey`) (C03-159).
 */
export function referencesToLearn(
  cands: readonly LearnCandidate[],
  orderSupplierId: string,
  takenBarcodes: ReadonlySet<string>,
  confirmed: ReadonlySet<string>,
): Learned[] {
  const out: Learned[] = [];
  const seen = new Map<string, number>();
  const picks = cands
    .filter((c) => c.score >= LEARN_MIN_SCORE && c.score <= 1)
    .map((c) => {
      const bc = barcodeOrNull(c.docReference);
      if (bc) return { c, kind: "barcode" as const, code: bc };
      const ref = cleanReference(c.docReference);
      // Un nombre de 8 à 14 chiffres à clé fausse est un code-barres mal lu : pas une référence fournisseur.
      if (ref && !/^\d{8,14}$/.test(ref)) return { c, kind: "supplier_ref" as const, code: ref };
      return null;
    })
    .filter((p): p is NonNullable<typeof p> => p !== null);
  for (const p of picks) seen.set(`${p.kind}:${p.code}`, (seen.get(`${p.kind}:${p.code}`) ?? 0) + 1);
  for (const p of picks) {
    if (seen.get(`${p.kind}:${p.code}`)! > 1) continue;
    if (p.kind === "barcode") {
      if (p.c.itemBarcode || takenBarcodes.has(p.code)) continue;
    } else if (
      !confirmed.has(referenceKey(p.c.itemId, p.code)) ||
      p.c.itemSupplierRef ||
      (p.c.itemDefaultSupplierId !== null && p.c.itemDefaultSupplierId !== orderSupplierId)
    )
      continue;
    out.push({ itemId: p.c.itemId, kind: p.kind, code: p.code });
  }
  return out;
}
