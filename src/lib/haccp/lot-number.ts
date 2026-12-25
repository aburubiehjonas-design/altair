/**
 * N° de lot écrits par des mains différentes : « Lot 12345 » sur le bon, « L-12345 » sur l'étiquette, « 12345 » dans le rappel.
 * Une seule façon de les comparer pour la veille RappelConso, le rappel fournisseur et la recherche d'un lot (C01-215, C01-218).
 * Fonctions pures : tests/unit/lot-number.test.ts.
 */

/** Numéro de lot comparable : majuscules, sans espaces ni ponctuation. Trop court (moins de 3 caractères) : ignoré. */
export function normalizeLot(v: string | null | undefined): string | null {
  const t = (v ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
  return t.length >= 3 ? t : null;
}

const PREFIX = "(LOT)?(NO|N|L)?";
const LEADING = /^(LOT)?(NO|N|L)?(?=\d)/;

/** Lot déjà normalisé, sans « Lot », « N° » ni « L » devant ses chiffres. Moins de 4 caractères restants : laissé entier. */
export function sameLotKey(l: string): string {
  const bare = l.replace(LEADING, "");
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
 * Motif (lettres et chiffres seulement) qui retrouve un lot tapé dans un lot normalisé : le lot tel quel, n'importe où, ou son
 * numéro sans préfixe, au début. null = pas un n° de lot (nom de produit, saisie trop courte).
 */
export function lotPattern(query: string): string | null {
  const whole = normalizeLot(query);
  if (!whole || whole.length < 4 || !/\d/.test(whole)) return null;
  return `${whole}|^${PREFIX}${sameLotKey(whole)}`;
}
