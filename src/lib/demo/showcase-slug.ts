/**
 * Démonstrations « tout relié » du bouton « Démonstration » (src/lib/demo/demo-mode.ts) : reconnues à leur adresse.
 * Seules celles-ci affichent tous les comptes reliés ; l'organisation de démonstration de la CI (`altair-demo`,
 * scripts/seed-demo.ts) garde l'état réel des connexions, que vérifie le parcours e2e.
 */
export const SHOWCASE_SLUG_PREFIX = "altair-demo-u-";
export const isShowcaseOrganization = (o: { isDemo: boolean; slug: string } | null | undefined) => !!o?.isDemo && o.slug.startsWith(SHOWCASE_SLUG_PREFIX);
