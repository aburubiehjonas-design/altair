import type { MetadataRoute } from "next";
import { ALL_SITE_PATHS, SITE_HOME } from "@/lib/site/nav";
import { siteUrl } from "@/lib/site/url";

import { CONSEILS, conseilPath } from "@/lib/site/conseils";

/* SITE-13 : pas de date de mise à jour commune à toutes les pages (Google n'en tient plus compte si elle ne suit pas un
   vrai changement de la page). Les conseils portent la date de leur dernière vérification, affichée sur la page. */
const VERIFIES = new Map(CONSEILS.map((c) => [conseilPath(c.slug), c.checkedOn]));

/** Plan du site public : l'accueil (« / ») et toutes les pages de /decouvrir. */
export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  return ALL_SITE_PATHS.map((p) => ({
    url: p === SITE_HOME ? `${base}/` : `${base}${p}`,
    ...(VERIFIES.has(p) && { lastModified: VERIFIES.get(p) }),
    changeFrequency: "weekly",
    priority:
      p === SITE_HOME
        ? 1
        : p.includes("/modules/") || p.includes("/solutions/") || p.includes("/conseils/")
          ? 0.8
          : 0.6,
  }));
}
