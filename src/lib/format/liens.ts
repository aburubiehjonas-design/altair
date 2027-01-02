/** Liens d'un texte écrit par une personne : la même lecture pour la mise en page des e-mails et pour la mesure des clics. */
export const LIEN_DANS_TEXTE = /https?:\/\/[^\s<>"“”«»]+/gi;

/** Sépare un lien de la ponctuation qui le suit (« … ici : https://x.fr). »). Une parenthèse ouverte dans le lien y reste fermée. */
export function finDeLien(u: string): { url: string; rest: string } {
  const m = /[).,;:!?…'’]+$/.exec(u);
  if (!m) return { url: u, rest: "" };
  let url = u.slice(0, m.index),
    rest = m[0];
  while (rest.startsWith(")") && url.split("(").length > url.split(")").length) {
    url += ")";
    rest = rest.slice(1);
  }
  return { url, rest };
}
