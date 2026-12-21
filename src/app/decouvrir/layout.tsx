import type { Metadata } from "next";
import { SiteFooter } from "@/components/site/footer";
import { SiteHeader } from "@/components/site/header";
import { SiteMotion } from "@/components/site/motion";
import { siteSignupOpen } from "@/lib/site/signup";
import { publicSocials } from "@/lib/services/platform/promotion";
import { siteUrl } from "@/lib/site/url";
import { JsonLd } from "@/components/site/json-ld";
import { siteGraph } from "@/lib/site/schema";
import { COMING_SOON, MODULES } from "@/lib/site/catalog";
import "./site-tailwind.css";
import "./site.css";

/**
 * Site public ALTAIR (v0.310). Ouvert à Google à la demande du porteur (10/12/2026) : ces pages, et elles seules,
 * lèvent le « noindex » posé par la mise en page racine. L'application reste hors des moteurs de recherche.
 */
export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: {
    default: "ALTAIR, logiciel de restaurant tout-en-un : HACCP, planning",
    template: "%s · ALTAIR",
  },
  description:
    "HACCP, planning, pointeuse, achats, stocks, marketing et finances de votre restaurant dans un seul logiciel, sur ordinateur, tablette et téléphone.",
  keywords: [
    "ALTAIR restaurant",
    "ALTAIR logiciel restaurant",
    "ALTAIR HACCP",
    "logiciel restaurant tout-en-un",
    "logiciel de gestion restaurant",
    "logiciel HACCP restaurant",
    "planning restaurant",
    "pointeuse restaurant",
    "gestion des stocks restaurant",
    "commandes fournisseurs",
    "fiches techniques",
    "ALTAIR",
  ],
  robots: { index: true, follow: true },
  // Balise de vérification Google Search Console fournie par le porteur (10/12/2026). Valeur publique, pas un secret.
  verification: { google: "Olm8kMPRwORjKMYzd2WNXpEaLp2RrclNl-7MdP4WDTQ" },
  // Pas de « canonical » ici : chaque page déclare la sienne (une valeur héritée « / » ferait ignorer les sous-pages).
  openGraph: {
    type: "website",
    locale: "fr_FR",
    siteName: "ALTAIR",
    url: "/",
    title: "ALTAIR, logiciel de restaurant tout-en-un : HACCP, planning, achats",
    description:
      "L'HACCP, le planning, la pointeuse, les achats et la communication de votre restaurant dans un seul logiciel.",
    images: [{ url: "/site/haccp-og.jpg", width: 1200, height: 630, alt: "Le tableau de bord HACCP d'ALTAIR" }],
  },
  twitter: { card: "summary_large_image" },
};

export default async function SiteLayout({ children }: { children: React.ReactNode }) {
  const [signupOpen, socials] = await Promise.all([siteSignupOpen(), publicSocials()]);
  return (
    <div className="site min-h-dvh overflow-x-clip bg-canvas text-fg">
      <JsonLd data={siteGraph(socials.map((n) => n.url))} />
      <a
        href="#contenu"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[90] focus:rounded-full focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-night-3"
      >
        Aller au contenu
      </a>
      <SiteHeader
        signupOpen={signupOpen}
        modules={MODULES.map(({ slug, name, color, icon, tagline }) => ({ slug, name, color, icon, tagline }))}
        comingSoon={COMING_SOON.map(({ name }) => ({ name }))}
      />
      <main id="contenu">{children}</main>
      <SiteFooter signupOpen={signupOpen} socials={socials} />
      <SiteMotion />
    </div>
  );
}
