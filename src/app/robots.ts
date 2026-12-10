import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site/url";

/**
 * Seul le site public est ouvert aux moteurs de recherche (décision du porteur, 10/12/2026). L'application, ses pages
 * de connexion et ses liens à jeton restent fermés (et portent en plus « noindex » dans leur en-tête).
 */
export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: "*", allow: ["/$", "/decouvrir", "/site/", "/brand/"], disallow: ["/"] }], sitemap: `${siteUrl()}/sitemap.xml` };
}
