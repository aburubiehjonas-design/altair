import type { NextConfig } from "next";
import { removedRedirects } from "./src/lib/modules/removed";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(self)" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  // HTTPS obligatoire 2 ans, sous-domaines compris (audit sécurité S-13, v0.542) : ne vise que les sous-domaines de
  // l'adresse servie (www.altair.paris, tous en HTTPS), jamais klencio.fr ni ses autres sites. Pas de « preload ».
  ...(process.env.NODE_ENV === "production"
    ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]
    : []),
];

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  // Audit cyber v0.610 (CY-01) : ALTAIR n'utilise pas `next/image` (voir src/components/ui/img.tsx).
  // L'optimiseur d'images est coupé : /_next/image ne transforme plus aucune image, ce qui retire
  // la surface de déni de service des avis Next.js de décembre 2026 (TIFF, PNG aux proportions extrêmes).
  images: { unoptimized: true, localPatterns: [], remotePatterns: [] },
  reactStrictMode: true,
  // Suivi des erreurs (v0.806) : cartes du code du navigateur fabriquées seulement pour l'image, puis retirées de .next/static
  // par scripts/cartes-erreurs.mjs (jamais servies) ; le serveur s'en sert pour lire la pile d'une erreur.
  productionBrowserSourceMaps: process.env.ALTAIR_CARTES === "1",
  serverExternalPackages: ["@node-rs/argon2", "pg", "@napi-rs/canvas", "web-push", "unpdf", "onnxruntime-node"],
  // Détourage des photos (v0.239) : bibliothèques natives d'onnxruntime chargées à l'exécution (sans les pilotes GPU).
  outputFileTracingIncludes: {
    "/**": [
      "./node_modules/onnxruntime-node/bin/napi-v6/linux/x64/libonnxruntime.so.1",
      "./node_modules/onnxruntime-node/bin/napi-v6/linux/x64/onnxruntime_binding.node",
      // Lecture des PDF : le processus à part (src/lib/files/pdf-sandbox.ts) charge unpdf depuis un texte de programme, que
      // Next.js ne voit pas. Sans cette ligne, l'image de production part sans unpdf et aucun PDF n'est lu (C12-124).
      "./node_modules/unpdf/package.json",
      "./node_modules/unpdf/dist/**",
    ],
  },
  // Audit du code C-05 (v0.467) : rien du dépôt hors du code compilé dans le serveur autonome. public/, models/ et le journal
  // des migrations sont copiés à part par le Dockerfile ; le reste (instantanés des migrations, docs, tests…) n'a rien à faire en production.
  outputFileTracingExcludes: {
    "/**": [
      "./node_modules/onnxruntime-node/bin/napi-v6/{darwin,win32}/**",
      "./node_modules/onnxruntime-node/bin/napi-v6/linux/x64/libonnxruntime_providers_{cuda,tensorrt}.so",
      "./node_modules/onnxruntime-node/bin/napi-v6/linux/arm64/**",
      "./drizzle/**",
      "./docs/**",
      "./tests/**",
      "./loadtest/**",
      "./mobile/**",
      "./deploy/**",
      "./scripts/**",
      "./src/**",
      "./public/**",
      "./*.md",
    ],
  },
  // FIN-14 : 6 Mo (comme nginx) pour qu'un fichier de 5 Mo passe avec l'enveloppe du formulaire.
  experimental: { serverActions: { bodySizeLimit: "6mb" } },
  // Ma carte, Affichage et le Calendrier marketing retirés (v0.523, demande du porteur) : les anciennes adresses (favoris,
  // application MARKETING déjà installée, liens des Nouveautés) ouvrent « Mes fichiers ».
  async redirects() {
    return [
      ...["/ma-carte", "/affichage", "/calendrier-marketing", "/canva"].flatMap((p) => [
        { source: p, destination: "/mes-fichiers", permanent: false },
        { source: `${p}/:path*`, destination: "/mes-fichiers", permanent: false },
      ]),
      // Adresses tapées à la main ou devinées par un visiteur (audit 360°, chantier 09, tour 14) : la bonne page, pas une erreur.
      ...Object.entries({
        "/contact": "/assistance",
        "/connexion": "/login",
        "/demo": "/decouvrir/demonstration",
        "/faq": "/decouvrir/faq",
      }).map(([source, destination]) => ({ source, destination, permanent: false })),
      // Affichage obligatoire déplacé de RH vers Administratif (v0.797).
      { source: "/rh/affichages", destination: "/administratif/affichage", permanent: false },
      { source: "/rh/affichages/:path*", destination: "/administratif/affichage/:path*", permanent: false },
      // Comparateur, calculateur et pages « alternative à » retirés (v0.605, demande du porteur : aucun nom de
      // concurrent sur le site) : les anciennes adresses déjà connues de Google ouvrent l'accueil du site.
      // v0.678 : plus de promesse de gratuité sur le site (demande du porteur du 20/12) ; l'ancienne page « Solutions »
      // déjà connue de Google ouvre la nouvelle.
      {
        source: "/decouvrir/solutions/logiciel-restaurant-gratuit",
        destination: "/decouvrir/solutions/logiciel-restaurant",
        permanent: true,
      },
      // Modules masqués retirés du code (v0.739, demande du porteur du 21/12) : les anciennes adresses ouvrent l'accueil.
      ...removedRedirects("/?masque=1"),
      ...["/decouvrir/comparateur", "/decouvrir/calculateur", "/decouvrir/alternatives"].flatMap((p) => [
        { source: p, destination: "/decouvrir", permanent: true },
        { source: `${p}/:path*`, destination: "/decouvrir", permanent: true },
      ]),
    ];
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Fichier d'une facture (v0.541) : affiché dans la page de la facture d'ALTAIR même (jamais par un autre site).
      { source: "/finance/factures/:id/fichier", headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }] },
      // Images du site public et logos (v0.321) : gardés un jour par le navigateur au lieu d'être redemandés à chaque page.
      // SV-17 (v0.586) : captures du site gardées 30 jours (une capture remplacée change de nom ou attend au plus 30 jours).
      {
        source: "/site/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=2592000, stale-while-revalidate=2592000" }],
      },
      {
        source: "/brand/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }],
      },
      // Illustrations des produits et des plats (audit vitesse, tour 144) : redemandées une par une à chaque page, elles sont
      // gardées comme les logos. Seulement les fichiers livrés : `/produits/photo/…` et la photothèque ont leurs propres règles.
      ...["/produits/:file([\\w-]+\\.(?:svg|webp))", "/produits/categories/:path*"].map((source) => ({
        source,
        headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }],
      })),
      // Service worker des notifications push : toujours relu (une nouvelle version s'installe sans attendre).
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
    ];
  },
};

export default nextConfig;
