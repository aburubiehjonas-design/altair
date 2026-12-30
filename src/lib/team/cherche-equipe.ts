import { motsTapes, sansAccent } from "@/lib/format/sans-accent";

/** Règle CSS qui masque les lignes dont le nom ne contient pas tous les mots tapés ; vide = rien n'est masqué. */
export function regleRecherche(tape: string): string {
  // Lettres, chiffres, tiret et apostrophe seulement : rien de tapé ne peut sortir du sélecteur.
  const mots = motsTapes(tape.slice(0, 60))
    .map((m) => sansAccent(m).replace(/[^\p{L}\p{N}'-]/gu, ""))
    .filter(Boolean);
  if (!mots.length) return "";
  const garde = mots.map((m) => `[data-nom*="${m}"]`).join("");
  // Deux règles à part : un ancien téléphone sans « :has » garde la première, il lui reste seulement les titres d'équipe.
  return `[data-phone-day] section li:not(${garde}){display:none}[data-phone-day] section:not(:has(li${garde})){display:none}`;
}
