import type { MetadataRoute } from "next";
import { ALL_SITE_PATHS, SITE_HOME } from "@/lib/site/nav";
import { siteUrl } from "@/lib/site/url";

/** Plan du site public : l'accueil (« / ») et toutes les pages de /decouvrir. */
export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  return ALL_SITE_PATHS.map((p) => ({ url: p === SITE_HOME ? `${base}/` : `${base}${p}`, changeFrequency: "weekly", priority: p === SITE_HOME ? 1 : p.includes("/modules/") ? 0.8 : 0.6 }));
}
