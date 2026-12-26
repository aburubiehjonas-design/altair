/**
 * Garde le restaurant affiché par l'accueil dans l'adresse d'un lien (C08-185). Un accueil ouvert par « /?e=… » (résultat
 * de recherche, page Groupe) n'est pas le choix retenu dans l'en-tête : sans « e », la page suivante montrait un autre
 * restaurant. Un lien qui nomme déjà son restaurant n'est pas changé.
 */
export function avecLieu(href: string, establishment: string | null | undefined): string {
  if (!establishment || !href.startsWith("/")) return href;
  const [beforeHash = "", ...hash] = href.split("#");
  const [path, query = ""] = beforeHash.split("?");
  const params = new URLSearchParams(query);
  if (params.has("e")) return href;
  const anchor = hash.length ? `#${hash.join("#")}` : "";
  return `${path}?${query ? `${query}&` : ""}e=${encodeURIComponent(establishment)}${anchor}`;
}

/** Restaurant qu'une tuile de « Aujourd'hui » doit ouvrir quand l'accueil les additionne tous. */
export type TilePlace = {
  id: string;
  /** Son nom, seulement s'il est le seul concerné : la tuile ne laisse pas croire que les autres vont bien. */
  name: string | null;
};

/**
 * Parmi plusieurs restaurants, celui où il y a le plus à régler ; à défaut, le premier où il se passe quelque chose. Rien
 * si l'accueil n'en lit qu'un, ou si aucun n'a rien ce jour.
 */
export function busiestPlace(
  places: readonly { id: string; name: string; problems: number; activity: number }[],
): TilePlace | undefined {
  if (places.length < 2) return undefined;
  const concerned = places.filter((p) => p.problems > 0);
  const pool = concerned.length ? concerned : places.filter((p) => p.activity > 0);
  const size = (p: (typeof places)[number]) => (concerned.length ? p.problems : p.activity);
  const best = pool.reduce<(typeof places)[number] | undefined>((a, p) => (!a || size(p) > size(a) ? p : a), undefined);
  return best && { id: best.id, name: concerned.length === 1 ? best.name : null };
}
