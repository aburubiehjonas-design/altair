import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { Inter } from "next/font/google";
import { themeInitScript } from "@/components/shell/theme-toggle";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], display: "swap" });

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
export const viewport: Viewport = { themeColor: "#05070d", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Nonce CSP posé par src/proxy.ts ; sa lecture rend toutes les pages dynamiques (nonce unique par requête).
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="fr" data-theme="dark" suppressHydrationWarning>
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className={inter.className}>{children}</body>
    </html>
  );
}
