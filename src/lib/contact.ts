/**
 * Coordonnées (v0.461, ADR-288) : la base garde une seule forme (e-mail en minuscules, téléphone international +33612345678,
 * SIRET en chiffres seuls), imposée par le déclencheur `altair_normalize_contacts` (migration 0238). L'écran montre le
 * téléphone à la française : 06 12 34 56 78. Un numéro étranger ou non reconnu s'affiche tel qu'il est enregistré.
 */
export function formatPhone(p: string | null | undefined): string {
  if (!p) return "";
  if (/^\+33\d{9}$/.test(p)) return `0${p.slice(3)}`.replace(/(\d{2})(?=\d)/g, "$1 ");
  return p;
}

/** Même règle que le déclencheur de la base, pour comparer une saisie à une valeur enregistrée. */
export function normalizePhoneLikeDb(v: string | null | undefined): string | null {
  if (!v || !v.trim()) return null;
  const s = v.replace(/[\s.()/-]/g, "");
  if (/^0[1-9]\d{8}$/.test(s)) return `+33${s.slice(1)}`;
  if (/^\+330[1-9]\d{8}$/.test(s)) return `+33${s.slice(4)}`;
  if (/^\+[1-9]\d{7,14}$/.test(s)) return s;
  if (/^00[1-9]\d{7,14}$/.test(s)) return `+${s.slice(2)}`;
  return v.trim();
}

export function normalizeEmailLikeDb(v: string | null | undefined): string | null {
  return v && v.trim() ? v.trim().toLowerCase() : null;
}
