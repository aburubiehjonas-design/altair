import type { MetadataRoute } from "next";
import { ALL_SITE_PATHS, SITE_HOME } from "@/lib/site/nav";
import { siteUrl } from "@/lib/site/url";
import { CURRENT_RELEASE } from "@/lib/releases";

/** Date de la version en ligne : le site public change à chaque version. */
const LAST_MODIFIED = CURRENT_RELEASE.date;

/** Plan du site public : l'accueil (« / ») et toutes les pages de /decouvrir. */
export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  return ALL_SITE_PATHS.map((p) => ({
    url: p === SITE_HOME ? `${base}/` : `${base}${p}`,
    lastModified: LAST_MODIFIED,
    changeFrequency: "weekly",
    priority:
      p === SITE_HOME
        ? 1
        : p.includes("/modules/") || p.includes("/solutions/") || p.includes("/alternatives/")
          ? 0.8
          : 0.6,
  }));
}
