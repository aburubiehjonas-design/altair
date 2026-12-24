/**
 * Garde l'établissement affiché dans un lien interne (« ?e= »). Sans lui, la page suivante retombe sur le premier
 * établissement ou sur le dernier choisi : on se retrouve dans un autre restaurant (C04-106). Les adresses extérieures,
 * les ancres seules, les Réglages et les liens qui nomment déjà un établissement restent tels quels.
 */
export function lienEtablissement(href: string, establishmentId: string | null | undefined): string {
  if (!establishmentId || !href.startsWith("/") || href.startsWith("//") || href.startsWith("/administration"))
    return href;
  const cut = href.indexOf("#");
  const path = cut < 0 ? href : href.slice(0, cut);
  const anchor = cut < 0 ? "" : href.slice(cut);
  if (/[?&]e=/.test(path)) return href;
  return `${path}${path.includes("?") ? "&" : "?"}e=${encodeURIComponent(establishmentId)}${anchor}`;
}
