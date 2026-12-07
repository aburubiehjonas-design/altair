import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { Inter, Outfit } from "next/font/google";
import { themeInitScript } from "@/components/shell/theme-toggle";
import { NoZoom } from "@/components/shell/no-zoom";
import "./globals.css";

// Typographies libres (SIL Open Font License), servies par l'application elle-même (aucun appel à un tiers à l'affichage).
const inter = Inter({ subsets: ["latin"], display: "swap", variable: "--font-inter" });
// Outfit (titres, menu, boutons) : géométrique et arrondie, dans l'esprit du mot « ALTAIR » du logo ; Inter (texte et chiffres tabulaires).
const outfit = Outfit({ subsets: ["latin"], display: "swap", variable: "--font-outfit", weight: ["400", "500", "600", "700", "800"] });

export const metadata: Metadata = {
  title: { default: "ALTAIR — Restaurant Operating System", template: "%s · ALTAIR" },
  description: "Tout voir. Tout comprendre. Tout anticiper.",
  applicationName: "ALTAIR",
  manifest: "/manifest.webmanifest",
  // Installation sur l'écran d'accueil (iPhone : Safari > Partager > « Sur l'écran d'accueil »).
  appleWebApp: { capable: true, title: "ALTAIR", statusBarStyle: "default" },
  icons: {
    icon: [{ url: "/brand/icon-192.png?v=5", sizes: "192x192", type: "image/png" }, { url: "/brand/altair-app-icon.svg?v=5", type: "image/svg+xml" }],
    apple: [{ url: "/brand/apple-touch-icon.png?v=5", sizes: "180x180" }],
  },
  formatDetection: { telephone: false },
  robots: { index: false, follow: false },
};
// Zoom impossible sur téléphone et tablette (v0.258, demande de Jonas) : échelle fixe, complétée par <NoZoom /> pour Safari.
export const viewport: Viewport = { themeColor: "#f4f0e6", width: "device-width", initialScale: 1, maximumScale: 1, userScalable: false, viewportFit: "cover" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Nonce CSP posé par src/proxy.ts ; sa lecture rend toutes les pages dynamiques (nonce unique par requête).
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="fr" data-theme="light" suppressHydrationWarning>
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className={`${inter.variable} ${outfit.variable} ${inter.className}`}><NoZoom />{children}</body>
    </html>
  );
}
