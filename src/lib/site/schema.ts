/**
 * Données structurées schema.org du site public (v0.341). Aucune note, aucun avis, aucun nombre d'utilisateurs :
 * ALTAIR n'en publie pas (décision du porteur), donc aucun `aggregateRating` ni `review`.
 */
import { ALTAIR_SINCE } from "@/components/brand/origin";
import { siteUrl } from "./url";

export const ORG_ID = () => `${siteUrl()}/#organisation`;
export const SITE_ID = () => `${siteUrl()}/#site`;
export const APP_ID = () => `${siteUrl()}/#logiciel`;

export const FEATURES = [
  "Relevés de température HACCP",
  "Contrôle à réception",
  "Plan de nettoyage",
  "Traçabilité par photo d'étiquette",
  "Étiquettes de date limite",
  "Planning de la semaine",
  "Pointeuse sur tablette avec photo et signature",
  "Fiches salariés et contrats",
  "Export mensuel pour le comptable",
  "Commandes fournisseurs avec bon de commande par e-mail",
  "Réception des livraisons",
  "Inventaires",
  "Fiches techniques et coût par portion",
  "Avis Google et réseaux sociaux",
  "Suivi des avis clients",
  "Newsletter et cartes de fidélité Apple Wallet et Google Wallet",
  "Bénéfice avant et après impôt avec Pennylane",
  "Factures fournisseurs rapprochées des commandes",
  "Plusieurs sociétés et établissements",
];

/** Organisation, site et logiciel : posés sur toutes les pages publiques. */
export function siteGraph() {
  const base = siteUrl();
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": ORG_ID(),
        name: "ALTAIR",
        url: `${base}/`,
        logo: { "@type": "ImageObject", url: `${base}/brand/icon-512.png`, width: 512, height: 512 },
        foundingDate: String(ALTAIR_SINCE),
        description: "ALTAIR, logiciel gratuit de gestion de restaurant, idée originale d'un restaurateur.",
      },
      {
        "@type": "WebSite",
        "@id": SITE_ID(),
        name: "ALTAIR",
        alternateName: ["ALTAIR restaurant", "ALTAIR logiciel restaurant"],
        url: `${base}/`,
        inLanguage: "fr-FR",
        publisher: { "@id": ORG_ID() },
      },
      {
        "@type": "SoftwareApplication",
        "@id": APP_ID(),
        name: "ALTAIR",
        applicationCategory: "BusinessApplication",
        applicationSubCategory: "Logiciel de gestion de restaurant",
        operatingSystem: "Web, Android, iOS, Windows, macOS",
        inLanguage: "fr-FR",
        isAccessibleForFree: true,
        url: `${base}/`,
        image: `${base}/site/haccp-d.webp`,
        description:
          "Logiciel gratuit de gestion de restaurant : HACCP, planning, pointeuse, commandes fournisseurs, inventaires, fiches techniques et communication.",
        featureList: FEATURES,
        offers: { "@type": "Offer", price: "0", priceCurrency: "EUR", availability: "https://schema.org/InStock" },
        publisher: { "@id": ORG_ID() },
      },
    ],
  };
}

/** Fil d'Ariane : Accueil › … */
export function breadcrumb(items: { name: string; path: string }[]) {
  const base = siteUrl();
  const all = [{ name: "ALTAIR", path: "/" }, ...items];
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: all.map((it, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: it.name,
      item: `${base}${it.path}`,
    })),
  };
}

export function faqPage(items: { q: string; a: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  };
}
