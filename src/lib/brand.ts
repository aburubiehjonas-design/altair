/**
 * Identité de la marque en un seul endroit (lot C « rachat », v0.672) : nom, adresse officielle, phrase, éditeur et
 * fichiers du logo. Les écrans centraux (titres des pages, adresse du site, copyright) lisent ces valeurs.
 *
 * Changer de nom (marque « ALTAIR » déjà déposée pour des logiciels par d'autres sociétés, audit de rachat du 20/12) :
 *   1. `pnpm marque:renommer NOUVEAU`            : liste, sans rien modifier, chaque fichier et le nombre de mentions ;
 *   2. `pnpm marque:renommer NOUVEAU --appliquer` : remplace le mot « ALTAIR » (et « ALTAÏR ») dans les textes ;
 *   3. modifier ce fichier (nom, adresse) puis remplacer les fichiers de `BRAND_FILES` par le nouveau logo ;
 *   4. `pnpm typecheck && pnpm test`, puis relire le site, les e-mails et les fiches des stores.
 * Les identifiants techniques (`altair_*` en base, témoins, `AltairApp/` des applis, variables `ALTAIR_*`) ne changent
 * pas : ils ne se voient pas et les changer casserait les comptes, les appareils appairés et les applis installées.
 */
export const BRAND = {
  /** Nom affiché partout. */
  name: "ALTAIR",
  /** Phrase sous le nom. */
  tagline: "Tout voir. Tout comprendre. Tout anticiper.",
  /** Description courte (titre par défaut des pages). */
  title: "Gestion du restaurant",
  /** Adresse officielle du site et des applications. */
  domain: "altair.paris",
  /** Société éditrice (détail juridique : src/lib/site/legal.ts). */
  publisher: "AJM",
  /** Année d'origine de la marque (idée du porteur, 2021 : voir src/components/brand/origin.ts). */
  since: 2021,
} as const;

export const BRAND_URL = `https://${BRAND.domain}`;

/** Fichiers du logo et des icônes à remplacer lors d'un changement de nom (dans `public/`). */
export const BRAND_FILES = [
  "public/brand/altair-logo.svg",
  "public/brand/altair-wordmark.svg",
  "public/brand/altair-mark.svg",
  "public/brand/altair-app-icon.svg",
  "public/brand/altair-logo-email.png",
  "public/brand/apple-touch-icon.png",
  "public/brand/icon-192.png",
  "public/brand/icon-512.png",
  "public/brand/icon-maskable-512.png",
  "public/manifest.webmanifest",
] as const;
