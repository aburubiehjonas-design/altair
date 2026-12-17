/**
 * Codes-barres produits (EAN-13, EAN-8, UPC-A, GTIN-14) : chiffres seulement, clé de contrôle GS1 vérifiée.
 * Un code mal lu ou mal tapé est refusé plutôt qu'enregistré.
 */
export class BarcodeError extends Error {}

const LENGTHS = new Set([8, 12, 13, 14]);

/** Clé de contrôle GS1 : poids 3 et 1 en partant de la droite (hors clé). */
export function gs1CheckDigit(body: string): number {
  let sum = 0;
  for (let i = 0; i < body.length; i++) sum += Number(body[body.length - 1 - i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10;
}

/** Code normalisé (espaces retirés, forme EAN-13 si possible), ou null si vide ; lève BarcodeError si le code est invalide. */
export function normalizeBarcode(raw: string | null | undefined): string | null {
  const v = (raw ?? "").replace(/[\s-]/g, "");
  if (!v) return null;
  if (!/^\d+$/.test(v)) throw new BarcodeError("Code-barres : chiffres uniquement.");
  if (!LENGTHS.has(v.length)) throw new BarcodeError("Code-barres : 8, 12, 13 ou 14 chiffres (EAN, UPC, GTIN).");
  if (gs1CheckDigit(v.slice(0, -1)) !== Number(v.at(-1)))
    throw new BarcodeError("Code-barres invalide : la clé de contrôle ne correspond pas (code mal lu ou mal tapé).");
  // Forme unique pour un même produit : UPC-A (12) et GTIN-14 commençant par 0 ramenés à l'EAN-13 (la clé reste valable).
  if (v.length === 12) return "0" + v;
  if (v.length === 14 && v.startsWith("0")) return v.slice(1);
  return v;
}
