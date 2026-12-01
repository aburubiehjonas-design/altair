import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { Instrument_Serif, Inter, Plus_Jakarta_Sans } from "next/font/google";
import { themeInitScript } from "@/components/shell/theme-toggle";
import "./globals.css";

// Typographies libres (SIL Open Font License), servies par l'application elle-même (aucun appel à un tiers à l'affichage).
const inter = Inter({ subsets: ["latin"], display: "swap", variable: "--font-inter" });
const jakarta = Plus_Jakarta_Sans({ subsets: ["latin"], display: "swap", variable: "--font-jakarta", weight: ["500", "600", "700", "800"] });
const instrument = Instrument_Serif({ subsets: ["latin"], display: "swap", variable: "--font-instrument", weight: "400", style: ["normal", "italic"] });

export const metadata: Metadata = {
  title: { default: "ALTAIR — Restaurant Operating System", template: "%s · ALTAIR" },
  description: "Tout voir. Tout comprendre. Tout anticiper.",
  applicationName: "ALTAIR",
  manifest: "/manifest.webmanifest",
  // Installation sur l'écran d'accueil (iPhone : Safari > Partager > « Sur l'écran d'accueil »).
  appleWebApp: { capable: true, title: "ALTAIR", statusBarStyle: "black" },
  icons: {
    icon: [{ url: "/brand/icon-192.png", sizes: "192x192", type: "image/png" }, { url: "/brand/altair-app-icon.svg", type: "image/svg+xml" }],
    apple: [{ url: "/brand/apple-touch-icon.png", sizes: "180x180" }],
  },
  formatDetection: { telephone: false },
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { themeColor: "#0b1024", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Nonce CSP posé par src/proxy.ts ; sa lecture rend toutes les pages dynamiques (nonce unique par requête).
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="fr" data-theme="dark" data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className={`${inter.variable} ${jakarta.variable} ${instrument.variable} ${inter.className}`}>{children}</body>
    </html>
  );
}
