import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site/url";

/**
 * Seul le site public est ouvert aux moteurs de recherche (décision du porteur, 10/12/2026). L'application, ses pages
 * de connexion et ses liens à jeton restent fermés (et portent en plus « noindex » dans leur en-tête).
 */
/**
 * Ce que les moteurs peuvent lire. « /sitemap.xml » doit y figurer : « Disallow: / » le bloquait et Google Search Console
 * répondait « Impossible de récupérer le sitemap » (v0.316). « /_next/static/ » (styles, scripts, polices) et
 * « /_next/image » sont ouverts pour que Google affiche les pages publiques comme un visiteur ; ils ne contiennent
 * aucune donnée de l'application.
 */
export const ROBOTS_ALLOW = [
  "/$",
  "/decouvrir",
  "/sitemap.xml",
  "/llms.txt",
  "/site/",
  "/brand/",
  "/_next/static/",
  "/_next/image",
  "/restaurant/",
];

export default function robots(): MetadataRoute.Robots {
  // Pages publiques des restaurants mises en ligne (v0.383) : leur propre plan, lu en base à chaque demande.
  return {
    rules: [{ userAgent: "*", allow: ROBOTS_ALLOW, disallow: ["/"] }],
    sitemap: [`${siteUrl()}/sitemap.xml`, `${siteUrl()}/restaurant/sitemap.xml`],
  };
}
