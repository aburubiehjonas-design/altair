import type { Metadata } from "next";
import { headers } from "next/headers";
import { SiteFooter } from "@/components/site/footer";
import { SiteHeader } from "@/components/site/header";
import { SiteMotion } from "@/components/site/motion";
import { siteSignupOpen } from "@/lib/site/signup";
import { siteUrl } from "@/lib/site/url";
import { JsonLd } from "@/components/site/json-ld";
import { siteGraph } from "@/lib/site/schema";
import "./site.css";

/**
 * Site public ALTAIR (v0.310). Ouvert à Google à la demande du porteur (10/12/2026) : ces pages, et elles seules,
 * lèvent le « noindex » posé par la mise en page racine. L'application reste hors des moteurs de recherche.
 */
export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: {
    default: "ALTAIR, logiciel de restaurant gratuit : HACCP, planning, pointeuse, achats",
    template: "%s · ALTAIR",
  },
  description:
    "ALTAIR réunit l'HACCP, le planning, la pointeuse, les achats, les stocks et la communication de votre restaurant dans un seul logiciel gratuit, sans abonnement, sur ordinateur, tablette et téléphone.",
  keywords: [
    "ALTAIR restaurant",
    "ALTAIR logiciel restaurant",
    "ALTAIR HACCP",
    "logiciel restaurant gratuit",
    "logiciel de gestion restaurant",
    "logiciel HACCP gratuit",
    "planning restaurant gratuit",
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
    title: "ALTAIR, logiciel de restaurant gratuit : HACCP, planning, pointeuse, achats",
    description:
      "L'HACCP, le planning, la pointeuse, les achats et la communication de votre restaurant dans un seul logiciel gratuit.",
    images: [{ url: "/site/haccp-d.webp", width: 1600, height: 1000, alt: "Le tableau de bord HACCP d'ALTAIR" }],
  },
  twitter: { card: "summary_large_image" },
};

export default async function SiteLayout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const signupOpen = await siteSignupOpen();
  return (
    <div className="site min-h-dvh overflow-x-clip bg-canvas text-fg">
      {/* Signale que le script tourne : les apparitions au défilement ne masquent rien sans lui. Filet (audit ChatGPT
          WEB-08, v0.563) : si le code de la page n'a pas démarré après 4 s, tout est affiché. */}
      <script
        nonce={nonce}
        dangerouslySetInnerHTML={{
          __html:
            "document.documentElement.classList.add('site-js');setTimeout(function(){if(!document.documentElement.classList.contains('site-motion'))document.querySelectorAll('[data-reveal]').forEach(function(e){e.classList.add('is-in')})},4000)",
        }}
      />
      <JsonLd data={siteGraph()} />
      <a
        href="#contenu"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[90] focus:rounded-full focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-night-3"
      >
        Aller au contenu
      </a>
      <SiteHeader signupOpen={signupOpen} />
      <main id="contenu">{children}</main>
      <SiteFooter signupOpen={signupOpen} />
      <SiteMotion />
    </div>
  );
}
