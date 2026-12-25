import { META_COMPTE } from "@/lib/web/meta-compte";

/**
 * Compte à qui appartient la page affichée (« personne:société », ou « tablette:appareil »), écrit dans la page par
 * `KeepInput`. Une saisie gardée sur l'appareil faute de réseau porte ce compte : rouverte par quelqu'un d'autre, elle ne
 * part pas toute seule à son nom (audit 360°, chantier 13, tour 35).
 */
export const compteOuvert = (): string | null =>
  typeof document === "undefined"
    ? null
    : (document.querySelector<HTMLMetaElement>(`meta[name="${META_COMPTE}"]`)?.content ?? null);

/** « moi », un collègue de la même société, ou un compte d'ailleurs. Sans compte noté (saisie d'avant ce tour) : « moi ». */
export type Auteur = "moi" | "collegue" | "ailleurs";
export function auteurDe(compte: string | null | undefined, ouvert: string | null): Auteur {
  if (!compte || !ouvert || compte === ouvert) return "moi";
  const societe = (c: string) => (c.startsWith("tablette:") ? null : c.slice(c.lastIndexOf(":") + 1));
  return societe(compte) !== null && societe(compte) === societe(ouvert) ? "collegue" : "ailleurs";
}

/**
 * Le navigateur est-il toujours connecté au compte de la page ? Un autre compte a pu s'ouvrir dans un onglet voisin, ou la
 * session expirer : l'envoi automatique attend. Une tablette n'a pas de compte ouvert à comparer.
 */
export async function compteToujoursOuvert(ouvert: string | null): Promise<boolean> {
  if (!ouvert || ouvert.startsWith("tablette:")) return true;
  try {
    const r = await fetch("/api/session", { cache: "no-store" });
    return r.ok && ((await r.json()) as { owner: string | null }).owner === ouvert;
  } catch {
    return false;
  }
}
