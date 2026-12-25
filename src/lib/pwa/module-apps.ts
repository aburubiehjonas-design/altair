/**
 * Une application installable par module (v0.224) : sur un même téléphone ou une même tablette, chaque module
 * (HACCP, Achats, Planning, Pointeuse) peut avoir sa propre icône sur l'écran d'accueil, qui s'ouvre directement
 * sur son module. Chaque module a son manifeste (identifiant distinct, nom, page de départ) et son icône aux
 * couleurs du module (logo ALTAIR sur la teinte de la catégorie, cf. `--mod-*` de globals.css).
 *
 * Installation : ouvrir la page du module dans Safari (iPhone, iPad) ou Chrome (Android), puis « Sur l'écran
 * d'accueil » / « Ajouter à l'écran d'accueil ». L'application générale ALTAIR (`/manifest.webmanifest`) reste
 * inchangée. Règles pures, sans base.
 */
import type { Metadata } from "next";

export const MODULE_APP_CODES = ["haccp", "achats", "planning", "pointeuse", "mon-planning"] as const;
export type ModuleAppCode = (typeof MODULE_APP_CODES)[number];

export interface ModuleAppDef {
  code: ModuleAppCode;
  /** Nom complet (liste des applications, écran de lancement). */
  name: string;
  /** Nom sous l'icône : court pour ne pas être coupé (12 caractères au plus). */
  shortName: string;
  description: string;
  /** Page ouverte par l'icône (après connexion si besoin) : une page que tous les comptes du module peuvent voir. */
  startUrl: string;
  /** Début des adresses du module (« /achats » pour /achats/catalogue…), si différent de la page de départ. */
  prefix?: string;
  /** Couleur de l'icône (couleur de la catégorie du module). */
  color: string;
  /** Teinte pâle (bande de l'emblème). */
  soft: string;
}

export const MODULE_APPS: readonly ModuleAppDef[] = [
  {
    code: "haccp",
    name: "ALTAIR HACCP",
    shortName: "HACCP",
    description: "Relevés de température, réceptions, nettoyage et traçabilité.",
    startUrl: "/haccp",
    color: "#2c6e2f",
    soft: "#e2f0dc",
  },
  // Achats (v0.297) : l'icône ouvre l'accueil du module. « /achats » (tableau de bord) est réservé à l'administration ALTAIR
  // depuis v0.236 et affichait « Page introuvable » aux restaurants.
  {
    code: "achats",
    name: "ALTAIR Achats",
    shortName: "Achats",
    description: "Commandes fournisseurs, réceptions, stocks et inventaires.",
    startUrl: "/achats/accueil",
    prefix: "/achats",
    color: "#a24a07",
    soft: "#fbe8d4",
  },
  {
    code: "planning",
    name: "ALTAIR Planning",
    shortName: "Planning",
    description: "Planning de l'équipe, semaine par semaine.",
    startUrl: "/planning",
    color: "#6438b5",
    soft: "#ece5f8",
  },
  {
    code: "pointeuse",
    name: "ALTAIR Pointeuse",
    shortName: "Pointeuse",
    description: "Pointage avec signature (photo au choix), émargement.",
    startUrl: "/pointeuse",
    color: "#0b6b63",
    soft: "#dcf1ec",
  },
  // Application des salariés « Mon espace » (v0.235, v0.271 : Espace salarié réuni) : planning, absences, documents. Hors du menu (src/app/mon-planning).
  {
    code: "mon-planning",
    name: "ALTAIR Mon espace",
    shortName: "Mon espace",
    description: "Votre planning, vos absences et vos documents (contrat, fiches de paie).",
    startUrl: "/mon-planning",
    color: "#1d5fa6",
    soft: "#dfeaf7",
  },
];

/** Application de module à laquelle appartient une page (« /haccp/releves » → HACCP), sinon null. */
export function moduleAppForPath(path: string): ModuleAppDef | null {
  return (
    MODULE_APPS.find((a) => {
      const p = a.prefix ?? a.startUrl;
      return path === p || path.startsWith(`${p}/`);
    }) ?? null
  );
}

export function moduleApp(code: string): ModuleAppDef | null {
  return MODULE_APPS.find((a) => a.code === code) ?? null;
}

/** Chemin des icônes générées par `scripts/generate-module-icons.mjs`. */
export function moduleIcon(code: ModuleAppCode, kind: "192" | "512" | "maskable-512" | "apple"): string {
  return `/brand/apps/${code}-${kind === "apple" ? "apple-touch-icon" : `icon-${kind}`}.png`;
}

/** Adresse du manifeste du module (servi par `src/app/api/pwa/[code]/route.ts`). */
export function moduleManifestUrl(code: ModuleAppCode): string {
  return `/api/pwa/${code}`;
}

/** Version des icônes : à augmenter quand elles changent (les téléphones gardent l'ancienne en cache sinon). */
const ICON_VERSION = 1;

/**
 * Barre du téléphone au-dessus d'ALTAIR installé : même gris que l'en-tête (`--bg`). L'ivoire de l'ancien design y faisait
 * encore une bande beige. Les applications des stores ont leur propre réglage (`mobile/scripts/build-app.mjs`).
 */
export const FRAME_COLOR = "#f3f4f6";

/** Manifeste d'application web du module. */
export function moduleManifest(app: ModuleAppDef) {
  return {
    // Identifiant distinct de l'application générale (« / ») : Android installe chaque module comme une application à part.
    id: `/app/${app.code}`,
    name: app.name,
    short_name: app.shortName,
    description: app.description,
    lang: "fr",
    start_url: app.startUrl,
    // Portée sur tout le site : la connexion et les liens vers d'autres pages restent dans la même fenêtre.
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: FRAME_COLOR,
    theme_color: FRAME_COLOR,
    icons: [
      { src: `${moduleIcon(app.code, "192")}?v=${ICON_VERSION}`, sizes: "192x192", type: "image/png", purpose: "any" },
      { src: `${moduleIcon(app.code, "512")}?v=${ICON_VERSION}`, sizes: "512x512", type: "image/png", purpose: "any" },
      {
        src: `${moduleIcon(app.code, "maskable-512")}?v=${ICON_VERSION}`,
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}

/**
 * Métadonnées à exporter par la mise en page du module : manifeste et icône propres, nom sous l'icône sur iPhone.
 * Elles remplacent celles de l'application générale sur toutes les pages du module.
 */
export function moduleAppMetadata(code: ModuleAppCode): Metadata {
  const app = moduleApp(code)!;
  return {
    manifest: moduleManifestUrl(code),
    appleWebApp: { capable: true, title: app.shortName, statusBarStyle: "default" },
    icons: {
      icon: [{ url: `${moduleIcon(code, "192")}?v=${ICON_VERSION}`, sizes: "192x192", type: "image/png" }],
      apple: [{ url: `${moduleIcon(code, "apple")}?v=${ICON_VERSION}`, sizes: "180x180" }],
    },
  };
}
