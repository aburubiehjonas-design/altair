/**
 * Changer de restaurant garde ce qu'on regardait : la période, l'onglet et le filtre. Tout le reste est oublié, exprès :
 * une fiche, un salarié ou un panneau ouvert appartiennent au restaurant qu'on quitte, et un numéro de page à sa liste.
 */
const GARDES = new Set(
  (
    "annee mois semaine jour date debut fin periode from to maille d h m w " +
    "vue v voir f filtre etat statut cat famille motif t org tout archives"
  ).split(" "),
);
/** « p » est une période dans ces rubriques, un numéro de page ailleurs. */
const P_PERIODE = /^\/(administratif\/controles|rh|finance)(\/|$)/;
/** Valeur courte et simple : un identifiant (fiche d'un autre restaurant) n'est jamais repris. */
const VALEUR = /^[\p{L}\p{N}_ .:-]{1,40}$/u;
const IDENTIFIANT = /^[0-9a-f]{8}-[0-9a-f]{4}-/i;

export function vueGardee(path: string, params: Iterable<[string, string]>): [string, string][] {
  const vus = new Set<string>();
  return [...params].filter(([k, v]) => {
    if (vus.has(k) || !(GARDES.has(k) || (k === "p" && P_PERIODE.test(path)))) return false;
    if (!VALEUR.test(v) || IDENTIFIANT.test(v)) return false;
    vus.add(k);
    return true;
  });
}

/** `href` (« /rh/absences?e=… ») complété par ce qu'on regardait, si le lien reste sur la même page. */
export function avecVue(href: string, path: string, params: Iterable<[string, string]>): string {
  const [vers = "", q = ""] = href.split("?");
  if (vers !== path) return href;
  const suite = new URLSearchParams(q);
  for (const [k, v] of vueGardee(path, params)) if (!suite.has(k)) suite.set(k, v);
  return suite.size ? `${vers}?${suite}` : vers;
}
