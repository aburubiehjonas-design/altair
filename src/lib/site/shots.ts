/**
 * Captures du site public en plusieurs largeurs (audit du site vitrine SV-07, v0.586) : le navigateur choisit la plus
 * petite qui suffit à l'écran. Les fichiers réduits sont produits par `node scripts/site-variantes.mjs`.
 */
export const SHOT_WIDTHS = { d: [640, 960, 1280], t: [480, 800], m: [280, 420] } as const;
const FULL = { d: 1600, t: 1200, m: 560 } as const;

/** « srcset » d'une capture /site/<nom>-<d|t|m>.webp ; undefined pour toute autre image. */
export function shotSrcSet(src: string): string | undefined {
  const m = /^(\/site\/.+)-(d|t|m)\.webp$/.exec(src);
  if (!m) return undefined;
  const [, base, kind] = m as unknown as [string, string, keyof typeof SHOT_WIDTHS];
  return [...SHOT_WIDTHS[kind].map((w) => `${base}-${kind}-${w}.webp ${w}w`), `${src} ${FULL[kind]}w`].join(", ");
}

/**
 * « sizes » d'une capture (tour 41) : chargée au défilement, elle laisse le navigateur prendre sa largeur réelle
 * (« auto »), sinon une demi-colonne téléchargeait un fichier presque deux fois trop large. Un navigateur qui ne connaît
 * pas « auto » l'ignore et lit la suite. Interdit par la norme sur une image chargée tout de suite.
 */
export function shotSizes(fallback: string, eager = false): string {
  return eager ? fallback : `auto, ${fallback}`;
}

/** Image de partage JPEG 1200 × 630 d'une capture d'ordinateur (audit SV-22) : /site/<nom>-og.jpg. */
export function shotOg(src: string, alt: string) {
  return { url: src.replace(/-d\.webp$/, "-og.jpg"), width: 1200, height: 630, alt };
}

/**
 * Captures d'ordinateur qui ont leur jumelle téléphone dans public/site (« <nom>-m.webp ») : le site les montre sur
 * téléphone à la place de la capture réduite (site 100/100). Un test vérifie que chaque fichier existe.
 */
export const PHONE_TWINS = [
  "accueil",
  "achats_catalogue",
  "administratif",
  "administratif_affichage",
  "administratif_controles",
  "administratif_securite",
  "administration",
  "equipe",
  "fiches_techniques",
  "finance",
  "finance_benefice",
  "finance_restaurants",
  "haccp",
  "haccp_nettoyage",
  "haccp_releves",
  "haccp_tracabilite",
  "haccp_visite",
  "ialtair",
  "ialtair_documents",
  "journal",
  "planning",
  "pointeuse",
  "reputation",
  "rh",
  "rh_fin_de_mois",
  "stocks_inventaires",
] as const;

/** /site/<nom>-m.webp pour une capture /site/<nom>-d.webp qui a sa jumelle téléphone ; undefined sinon. */
export function phoneVariant(src: string): string | undefined {
  const m = /^\/site\/(.+)-d\.webp$/.exec(src);
  const name = m?.[1];
  return name && (PHONE_TWINS as readonly string[]).includes(name) ? `/site/${name}-m.webp` : undefined;
}
