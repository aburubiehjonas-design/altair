import { MODULES, type SiteModule } from "./catalog";

/**
 * Ce que les explorateurs montrent d'un module. Les données viennent de la page (composant serveur) : le catalogue
 * complet (textes SEO, FAQ, sécurité…) ne part plus dans le JavaScript du navigateur (optimisation du site vitrine, v0.663).
 */
export type ExplorerModule = Pick<SiteModule, "slug" | "name" | "color" | "soft" | "icon" | "tagline" | "intro"> & {
  features: SiteModule["features"];
  shots: { desktop: SiteModule["shots"]["desktop"] };
};
export type RoleModule = Pick<SiteModule, "slug" | "name" | "color" | "soft" | "icon">;

/** Données d'un module pour l'explorateur (4 fonctions affichées, la capture d'ordinateur). */
export function explorerModule(m: SiteModule): ExplorerModule {
  const { slug, name, color, soft, icon, tagline, intro } = m;
  return {
    slug,
    name,
    color,
    soft,
    icon,
    tagline,
    intro,
    features: m.features.slice(0, 4),
    shots: { desktop: m.shots.desktop },
  };
}
export function roleModule(m: SiteModule): RoleModule {
  const { slug, name, color, soft, icon } = m;
  return { slug, name, color, soft, icon };
}

export const explorerModules = (): ExplorerModule[] => MODULES.map(explorerModule);
export const roleModules = (): RoleModule[] => MODULES.map(roleModule);
