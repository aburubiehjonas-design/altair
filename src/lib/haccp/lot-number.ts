/**
 * N° de lot écrits par des mains différentes : « Lot 12345 » sur le bon, « L-12345 » sur l'étiquette, « 12345 » dans le rappel.
 * Une seule façon de les comparer pour la veille RappelConso, le rappel fournisseur et la recherche d'un lot (C01-215, C01-218).
 * Fonctions pures : tests/unit/lot-number.test.ts.
 */

/**
 * Numéro de lot comparable : majuscules, sans espaces ni ponctuation, sans « N° ». Trop court (moins de 3 caractères) : ignoré.
 */
export function normalizeLot(v: string | null | undefined): string | null {
  const t = (v ?? "")
    .replace(/\bn[o]?\s*[°º]|\bnum[ée]ro\b/gi, "")
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "");
  return t.length >= 3 ? t : null;
}

/**
 * Lot déjà normalisé, sans « Lot » ni « N° de lot » devant (CA01-09 : « Lot A4512 » est le lot A4512), ni « N » ou « L » devant
 * ses chiffres. « Batch 4512 » et « Lot du 12/03/2026 » comptent aussi (C01-226). Moins de 4 caractères restants : laissé entier.
 */
export function sameLotKey(l: string): string {
  const bare = l.replace(/^((NO|N)?(DE)?LOT(DU(?=\d))?|BATCH(NO|N)?)(?=[A-Z]*\d)/, "").replace(/^(NO|N|L)(?=\d)/, "");
  return bare.length >= 4 ? bare : l;
}

const DATE = /^\d{1,2}\/\d{1,2}\/\d{2,4}$/;

/**
 * Lots lus dans une saisie ou une fiche. La saisie entière compte toujours (« 6 3130348 » est un seul lot) ; quand elle
 * contient plusieurs numéros séparés par un espace ou une barre, chacun compte aussi : collés, ils ne correspondaient à aucun
 * lot. Une date reste entière et une année seule n'est pas un numéro.
 */
export function lotsIn(v: string | null | undefined): string[] {
  const whole = normalizeLot(v);
  if (!whole) return [];
  const parts = (v ?? "")
    .split(/\s+/)
    .flatMap((t) => (DATE.test(t) ? [t] : t.split("/")))
    .map(normalizeLot)
    .filter((l): l is string => !!l && l.length >= 4 && /\d/.test(l) && !/^(19|20)\d\d$/.test(l));
  return [...new Set([whole, ...(parts.length > 1 ? parts : [])])];
}

/**
 * Lots d'une saisie faite pour un rappel : le fournisseur en donne souvent plusieurs, « L2345, L2346 et L2350 » (C01-230). La
 * saisie entière d'abord, puis chacun d'eux.
 */
export function lotsSaisis(v: string | null | undefined): string[] {
  const whole = normalizeLot(v);
  // Espaces réunis d'abord : cherchés autour de « et » depuis chaque signe, ils occupaient le serveur (C13-216).
  const parts = (v ?? "").replace(/\s+/g, " ").split(/[;,]| et /i);
  return [...new Set([...(whole ? [whole] : []), ...parts.flatMap(lotsIn)])];
}

/** Plusieurs centaines de lots tapés ensemble : au-delà, l'adresse est fabriquée (C13-216). */
const LOTS_MAX = 5000;

/**
 * Motif (lettres et chiffres seulement) qui retrouve un lot tapé dans un lot normalisé : le lot tel quel, n'importe où, ou son
 * numéro sans préfixe, au début. Plusieurs lots tapés : l'un d'eux suffit. null = pas un n° de lot (nom de produit, saisie trop courte).
 */
export function lotPattern(query: string): string | null {
  const motifs = lotsSaisis(query.slice(0, LOTS_MAX))
    .filter((l) => l.length >= 4 && /\d/.test(l))
    .map(motifDuLot);
  return motifs.length ? motifs.join("|") : null;
}
function motifDuLot(whole: string): string {
  const key = sameLotKey(whole);
  // En base, « N° » et « Numéro » ont perdu leur signe ou leur accent : « N », « NUMRO ». « L » ne compte que devant un chiffre.
  const mark = "NUME?RO|NO|N";
  return `${whole}|^(${mark})?(DE)?(LOT|BATCH)?(${/^\d/.test(key) ? "DU|" : ""}${mark}${/^\d/.test(key) ? "|L" : ""})?${key}`;
}
