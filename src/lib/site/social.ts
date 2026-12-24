import type { Metadata } from "next";

/** Image de partage par défaut du site (logo, phrase et écran du téléphone, 1200 × 630, `scripts/site-partage.mjs`). */
export const DEFAULT_OG_IMAGE = {
  url: "/site/accueil-og.jpg",
  width: 1200,
  height: 630,
  alt: "ALTAIR : tout votre restaurant, un seul système",
};

type OgImage = { url: string; width: number; height: number; alt: string };

/**
 * Métadonnées complètes d'une page du site public (site 100/100, 21/12) : titre, description, adresse canonique, et
 * l'aperçu de partage (WhatsApp, Facebook, LinkedIn, X) de CETTE page. Next.js remplace l'objet `openGraph` du gabarit
 * au lieu de le fusionner : une page sans le sien reprenait le titre et l'adresse de l'accueil, une page avec le sien
 * perdait le nom du site, la langue et l'adresse. Le titre de partage est celui de l'onglet (avec « · ALTAIR »).
 */
export function sitePageMeta(p: {
  title: string;
  description: string;
  path: string;
  /** Titre complet, sans « · ALTAIR » ajouté (accueil). */
  absolute?: boolean;
  image?: OgImage;
  type?: "website" | "article";
}): Metadata {
  const full = p.absolute ? p.title : `${p.title} · ALTAIR`;
  const image = p.image ?? DEFAULT_OG_IMAGE;
  return {
    title: p.absolute ? { absolute: p.title } : p.title,
    description: p.description,
    alternates: { canonical: p.path },
    openGraph: {
      type: p.type ?? "website",
      locale: "fr_FR",
      siteName: "ALTAIR",
      url: p.path,
      title: full,
      description: p.description,
      images: [image],
    },
    twitter: { card: "summary_large_image", title: full, description: p.description, images: [image] },
  };
}
