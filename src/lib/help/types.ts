/**
 * Centre d'aide (audit 360° du 23/12/2026, chantier 17) : types communs aux guides pas à pas et au lexique.
 * Règle : l'aide ne décrit que ce qui existe. Chaque mot entre « » dans une étape est un vrai libellé de l'écran,
 * et chaque lien une vraie page (`tests/unit/help-guides.test.ts`).
 */
import type { Permission } from "@/lib/auth/permissions";

export const HELP_AREAS = [
  { code: "depart", label: "Premiers pas" },
  { code: "haccp", label: "HACCP" },
  { code: "rh", label: "RH et planning" },
  { code: "achats", label: "Achats et stocks" },
  { code: "finance", label: "Finance" },
  { code: "marketing", label: "Marketing" },
  { code: "administratif", label: "Administratif" },
  { code: "reglages", label: "Réglages et appareils" },
  { code: "salarie", label: "Mon espace (salarié)" },
] as const;
export type HelpArea = (typeof HELP_AREAS)[number]["code"];

export type HelpGuide = {
  slug: string;
  area: HelpArea;
  title: string;
  /** Étapes courtes, dans l'ordre. Un libellé de l'écran est toujours entre « ». */
  steps: readonly string[];
  /** Le piège ou la bonne nouvelle à connaître, en une phrase. */
  tip?: string;
  /** Page où l'on fait le geste, et son nom sur le bouton « Ouvrir ». */
  href: string;
  open: string;
  /** Droits nécessaires pour ouvrir la page ET faire le geste : le guide ne s'affiche pas sans eux. */
  needs: readonly Permission[];
  /** Le bouton n'existe que dans ce cas : plusieurs restaurants, ou équipe gérée dans HACCP faute de module RH. */
  when?: "plusieurs-restaurants" | "equipe-dans-haccp";
  /** Mots du métier qui ne sont pas dans le titre (recherche). */
  words: readonly string[];
  /** Autres pages où ce guide est proposé dans « Aide sur cette page » (avec `href`). */
  pages?: readonly string[];
};

export const GLOSSARY_THEMES = [
  { code: "ecran", label: "Les mots de l'écran" },
  { code: "chiffres", label: "Les chiffres" },
  { code: "achats", label: "Les achats et le stock" },
  { code: "hygiene", label: "L'hygiène" },
  { code: "equipe", label: "L'équipe, les papiers et les appareils" },
] as const;

export type GlossaryTerm = {
  slug: string;
  theme: (typeof GLOSSARY_THEMES)[number]["code"];
  term: string;
  /** Une ou deux phrases sans jargon. */
  text: string;
  /** Calcul exact utilisé par ALTAIR, s'il y en a un. */
  formula?: string;
  words: readonly string[];
  /** Pages où ce mot apparaît. */
  pages?: readonly string[];
};
