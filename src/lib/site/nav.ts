/** Plan du site public (v0.310) : une seule source pour le menu, le pied de page, le plan du site et les tests de liens. */
import { MODULES } from "./catalog";
import { CONSEILS, conseilPath } from "./conseils";

export { CONTACT, SITE_HOME, GUIDE_LINKS, PAGES, type NavLink } from "./nav-links";
import { SITE_HOME, GUIDE_LINKS, PAGES, shownPages, type NavLink } from "./nav-links";

export const MODULE_LINKS: NavLink[] = MODULES.map((m) => ({
  href: `/decouvrir/modules/${m.slug}`,
  label: m.name,
  hint: m.tagline,
}));

/** Toutes les pages publiques (plan du site, test des liens). */
export const ALL_SITE_PATHS: string[] = [
  SITE_HOME,
  ...shownPages(Object.values(PAGES)).map((p) => p.href),
  ...MODULE_LINKS.map((m) => m.href),
  ...GUIDE_LINKS.map((g) => g.href),
  ...CONSEILS.map((c) => conseilPath(c.slug)),
];
