import { pluriel } from "@/lib/format/pluriel";

const nombre = (n: number) => n.toLocaleString("fr-FR");

/**
 * Texte trop long : refusé avec le nombre de caractères à retirer. Un `maxLength` sur le champ coupe un texte collé sans rien
 * dire : la fin (une allergie, un horaire) disparaissait (tour 151).
 */
export const texteTropLong = (quoi: string, longueur: number, max: number) =>
  `${quoi} trop long : retirez ${pluriel(longueur - max, "caractère")} (${nombre(max)} au maximum).`;

/** La même phrase pour une règle zod : `z.string().max(500, tropLong("Demande", 500))`. */
export const tropLong = (quoi: string, max: number) => ({
  error: (i: { input?: unknown }) => texteTropLong(quoi, String(i.input ?? "").length, max),
});
