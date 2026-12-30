import { fichierPerduScript } from "@/lib/web/fichier-perdu";
import { grandTexteScript } from "@/lib/web/grand-texte";
import { hauteurEcranScript } from "@/lib/web/hauteur-ecran";
import { barreEtatScript } from "@/lib/web/barre-etat";
import { vieuxNavigateurScript } from "@/lib/web/vieux-navigateur";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { FRAME_COLOR } from "@/lib/pwa/module-apps";
import type { Metadata, Viewport } from "next";
import { cookies, headers } from "next/headers";
import { themeInitScript, vieillesTeintesScript } from "@/components/shell/theme-toggle";
import { saisiePrecoceScript } from "@/lib/web/saisie-precoce";
import { toucherPrecoceScript } from "@/lib/web/toucher-precoce";
import { NoZoom } from "@/components/shell/no-zoom";
import { ConfirmHost } from "@/components/ui/confirm-dialog";
import { FileWeightGuard } from "@/components/ui/file-weight-guard";
import { ToastHost } from "@/components/ui/toast";
import { VitalsReporter } from "@/components/pwa/vitals-reporter";
import { MiseAJourAuto } from "@/components/pwa/mise-a-jour-auto";
import { BRAND } from "@/lib/brand";
import { siteUrl } from "@/lib/site/url";
import type { CSSProperties } from "react";
import { FAMILLES_INTER } from "./polices";

// `--font-inter` posée sur <html> (là où --font-sans est calculée), jamais la classe d'une police : elle remplaçait toute la liste
// des polices de secours, et un appareil sans Arial (Android) affichait la première page avec une police à empattements (chantier 10).
const police = { "--font-inter": FAMILLES_INTER } as CSSProperties;
// Une seule famille (refonte du 20/12/2026) : Inter pour les titres, le texte et les chiffres tabulaires ; le mot « ALTAIR » reste dessiné par le logo.

// La CSS de l'application (globals.css) n'est plus importée ici (optimisation du site vitrine, v0.686) : chaque espace l'importe dans sa propre mise
// en page, et le site public (/decouvrir) charge sa feuille allégée (decouvrir/site-tailwind.css). Voir tests/unit/site-css.test.ts.

export const metadata: Metadata = {
  // Sans elle, les pages hors de /decouvrir annonçaient leur image de partage en « http://localhost:3000/… » (tour 48).
  metadataBase: new URL(siteUrl()),
  title: { default: `${BRAND.name} — ${BRAND.title}`, template: `%s · ${BRAND.name}` },
  description: BRAND.tagline,
  applicationName: BRAND.name,
  manifest: "/manifest.webmanifest",
  // Installation sur l'écran d'accueil (iPhone : Safari > Partager > « Sur l'écran d'accueil »).
  appleWebApp: { capable: true, title: BRAND.name, statusBarStyle: "default" },
  icons: {
    icon: [
      { url: "/brand/icon-192.png?v=5", sizes: "192x192", type: "image/png" },
      { url: "/brand/altair-app-icon.svg?v=5", type: "image/svg+xml" },
    ],
    apple: [{ url: "/brand/apple-touch-icon.png?v=5", sizes: "180x180" }],
  },
  formatDetection: { telephone: false },
  robots: { index: false, follow: false },
};
/**
 * Zoom (UX-14, audit UX v0.462, accord de Jonas du 15/12/2026, revient sur la décision du 07/12) : le pincement est rendu
 * au site et au navigateur (WCAG 1.4.4). Il reste bloqué, comme une application, seulement sur les tablettes appairées
 * (HACCP, pointeuse, commande) et dans les applications des stores, où le geste gêne le travail au doigt.
 */
async function zoomLocked(): Promise<boolean> {
  // Audit ChatGPT WEB-06 (v0.563) : le zoom est rendu dans les applications des stores (téléphone personnel, WCAG 1.4.4).
  // Il reste bloqué sur une tablette appairée partagée (cuisine, borne), contre les pincements involontaires.
  const c = await cookies();
  // Témoin d'appairage d'un module (altair_tablet_haccp, _achats, _pointeuse…) ou ancien témoin unique.
  return c.getAll().some(({ name }) => /^(__Host-)?altair_tablet(_|$)/.test(name));
}

export async function generateViewport(): Promise<Viewport> {
  const base: Viewport = { themeColor: FRAME_COLOR, width: "device-width", initialScale: 1, viewportFit: "cover" };
  return (await zoomLocked()) ? { ...base, maximumScale: 1, userScalable: false } : base;
}

/**
 * Taille du texte de l'iPhone dans les applis des stores (AP2-15, audit applis v0.705, lot 3) : WKWebView ignore le réglage
 * « Taille du texte » d'iOS. La police système « -apple-system-body » le suit (17 px au réglage par défaut) : on mesure
 * sa taille et on règle la taille de base de la page en proportion (16 px × taille / 17), entre 90 % et 160 %.
 */
const iosTextSizeScript = `(function(){try{var s=document.createElement("span");s.style.font="-apple-system-body";s.style.position="absolute";s.style.visibility="hidden";s.textContent="A";if(!s.style.font)return;document.documentElement.appendChild(s);var px=parseFloat(getComputedStyle(s).fontSize);s.remove();if(px>0){var k=Math.min(1.6,Math.max(0.9,px/17));if(Math.abs(k-1)>0.02)document.documentElement.style.fontSize=(16*k).toFixed(2)+"px";}}catch(e){}})();`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Nonce CSP posé par src/proxy.ts ; sa lecture rend toutes les pages dynamiques (nonce unique par requête).
  const h = await headers();
  const nonce = h.get("x-nonce") ?? undefined;
  const locked = await zoomLocked();
  const ua = h.get("user-agent") ?? "";
  // Applis iPhone des stores seulement (le zoom, lui, reste réglé par le témoin de tablette appairée, WEB-06).
  const storeApp = !!storeAppFromUserAgent(ua);
  const iosApp = storeApp && /iPhone|iPad|iPod/.test(ua);
  return (
    <html lang="fr" data-theme="light" style={police} suppressHydrationWarning>
      <head>
        {/* En premier : un fichier de la page perdu en route est redemandé (C12-395). */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: fichierPerduScript }} />
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{ __html: vieuxNavigateurScript + themeInitScript + vieillesTeintesScript }}
        />
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: saisiePrecoceScript }} />
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: toucherPrecoceScript }} />
        {storeApp && <script nonce={nonce} dangerouslySetInnerHTML={{ __html: barreEtatScript }} />}
        {iosApp && <script nonce={nonce} dangerouslySetInnerHTML={{ __html: iosTextSizeScript }} />}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: grandTexteScript + hauteurEcranScript }} />
      </head>
      <body>
        {locked && <NoZoom />}
        {children}
        <ConfirmHost />
        <ToastHost />
        <FileWeightGuard />
        <VitalsReporter />
        <MiseAJourAuto />
      </body>
    </html>
  );
}
