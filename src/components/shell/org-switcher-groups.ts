type SwitchOption = { id: string; label: string; disabled?: boolean };
/** `more` : le serveur n'a envoyé que les premiers restaurants, les autres se trouvent par la recherche. */
export type SwitchGroup = { label: string | null; options: SwitchOption[]; more?: boolean };

/** Groupe du sélecteur qui liste les restaurants clients pour l'équipe ALTAIR (audit admin lot 3, v0.532). */
export const HELP_GROUP = "Aider un restaurant";
/** Au-delà de ce nombre de restaurants clients, une recherche apparaît au-dessus du sélecteur. */
export const SEARCH_FROM = 6;
/** Restaurants clients envoyés avec chaque page ; les 2 000 d'une grande plateforme pesaient 300 Ko sur toutes les pages. */
export const SWITCH_LIMIT = 60;

/** Garde les options dont le libellé contient le texte cherché (sans accents ni majuscules) ; l'option ouverte reste. */
export function filterSwitchGroups(groups: SwitchGroup[], query: string, current: string): SwitchGroup[] {
  const norm = (s: string) =>
    s
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[’‘ʼ]/g, "'")
      .replace(/\s+/g, " ")
      .toLowerCase();
  const q = norm(query.trim());
  if (!q) return groups;
  return groups
    .map((g) => ({
      ...g,
      options:
        g.label === HELP_GROUP ? g.options.filter((o) => o.id === current || norm(o.label).includes(q)) : g.options,
    }))
    .filter((g) => g.options.length);
}
