import type { Metadata } from "next";
import { headers } from "next/headers";
import { SiteFooter } from "@/components/site/footer";
import { SiteHeader } from "@/components/site/header";
import { SiteMotion } from "@/components/site/motion";
import { signupAvailability } from "@/lib/services/signup";
import { siteUrl } from "@/lib/site/url";
import "./site.css";

/**
 * Site public ALTAIR (v0.310). Ouvert à Google à la demande du porteur (10/12/2026) : ces pages, et elles seules,
 * lèvent le « noindex » posé par la mise en page racine. L'application reste hors des moteurs de recherche.
 */
export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: { default: "ALTAIR — Tout votre restaurant. Un seul système. 0 €, à vie.", template: "%s · ALTAIR" },
  description: "ALTAIR réunit l'HACCP, le planning, la pointeuse, les achats, les stocks et la communication de votre restaurant dans un seul logiciel gratuit, sans abonnement, sur ordinateur, tablette et téléphone.",
  keywords: ["logiciel restaurant gratuit", "logiciel HACCP gratuit", "planning restaurant gratuit", "pointeuse restaurant", "gestion des stocks restaurant", "commandes fournisseurs", "fiches techniques", "ALTAIR"],
  robots: { index: true, follow: true },
  // Balise de vérification Google Search Console fournie par le porteur (10/12/2026). Valeur publique, pas un secret.
  verification: { google: "Olm8kMPRwORjKMYzd2WNXpEaLp2RrclNl-7MdP4WDTQ" },
  alternates: { canonical: "/" },
  openGraph: { type: "website", locale: "fr_FR", siteName: "ALTAIR", title: "ALTAIR — Tout votre restaurant. Un seul système. 0 €, à vie.", description: "L'HACCP, le planning, la pointeuse, les achats et la communication de votre restaurant dans un seul logiciel gratuit.", images: [{ url: "/site/haccp-d.webp", width: 1600, height: 1000, alt: "Le tableau de bord HACCP d'ALTAIR" }] },
  twitter: { card: "summary_large_image" },
};

export default async function SiteLayout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const signupOpen = (await signupAvailability()).open;
  const jsonLd = {
    "@context": "https://schema.org", "@type": "SoftwareApplication", name: "ALTAIR", applicationCategory: "BusinessApplication", operatingSystem: "Web",
    description: "Logiciel gratuit de gestion de restaurant : HACCP, planning, pointeuse, achats, stocks, fiches techniques et communication.",
    offers: { "@type": "Offer", price: "0", priceCurrency: "EUR" }, url: siteUrl(),
  };
  return (
    <div className="site min-h-dvh overflow-x-clip bg-canvas text-fg">
      {/* Signale que le script tourne : les apparitions au défilement ne masquent rien sans lui. */}
      <script nonce={nonce} dangerouslySetInnerHTML={{ __html: "document.documentElement.classList.add('site-js')" }} />
      <script nonce={nonce} type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <a href="#contenu" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[90] focus:rounded-full focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-[#0b2147]">Aller au contenu</a>
      <SiteHeader signupOpen={signupOpen} />
      <main id="contenu">{children}</main>
      <SiteFooter signupOpen={signupOpen} />
      <SiteMotion />
    </div>
  );
}
