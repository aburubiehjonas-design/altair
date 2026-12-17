type SwitchOption = { id: string; label: string; disabled?: boolean };
export type SwitchGroup = { label: string | null; options: SwitchOption[] };

/** Groupe du sélecteur qui liste les restaurants clients pour l'équipe ALTAIR (audit admin lot 3, v0.531). */
export const HELP_GROUP = "Aider un restaurant";
/** Au-delà de ce nombre de restaurants clients, une recherche apparaît au-dessus du sélecteur. */
export const SEARCH_FROM = 6;

/** Garde les options dont le libellé contient le texte cherché (sans accents ni majuscules) ; l'option ouverte reste. */
export function filterSwitchGroups(groups: SwitchGroup[], query: string, current: string): SwitchGroup[] {
  const norm = (s: string) =>
    s
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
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
