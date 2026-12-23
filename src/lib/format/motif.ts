/** Un motif se lit en une ou deux phrases ; au-delà, c'est un collage par erreur. */
export const MOTIF_MAX = 500;

/**
 * Motif tapé pour une annulation, un rejet, une réouverture… (audit du 23/12, tour 41). Sans limite, un texte de 30 000
 * caractères collé par erreur s'affichait en entier dans les listes et les registres. La coupure se voit (« … »).
 */
export function motifSaisi(raw: string): string {
  const s = raw.trim();
  return s.length <= MOTIF_MAX ? s : `${s.slice(0, MOTIF_MAX - 1).trimEnd()}…`;
}
