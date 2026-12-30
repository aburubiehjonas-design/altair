import type { Permission } from "@/lib/auth/permissions";

/**
 * Page « Réglages des modules » (audit Réglages RG-09b, lot 2, 17/12/2026) : une carte par module ouvert, avec les liens
 * vers ses réglages existants. Rien ne déménage : chaque page garde son adresse, et les tablettes restent une page par
 * module (choix du porteur, v0.202).
 */
export type ModuleSettingsLink = { href: string; label: string; hint: string; permission: Permission };
export type ModuleSettingsCard = {
  module: string;
  label: string;
  tone: "haccp" | "achats" | "rh" | "marketing" | "finance";
  links: readonly ModuleSettingsLink[];
};

export const MODULE_SETTINGS: readonly ModuleSettingsCard[] = [
  {
    module: "haccp",
    label: "HACCP",
    tone: "haccp",
    links: [
      {
        href: "/haccp/heures",
        label: "Heures et jours",
        hint: "Heures des relevés, jours d'ouverture, rappels",
        permission: "haccp.manage",
      },
      {
        href: "/haccp/equipements",
        label: "Équipements",
        hint: "Frigos, congélateurs et leurs températures",
        permission: "haccp.view",
      },
      {
        href: "/haccp/parametres",
        label: "Paramètres HACCP",
        hint: "Nettoyage, listes d'ouverture et de fermeture, durées de conservation",
        permission: "haccp.view",
      },
      {
        href: "/haccp/appareils",
        label: "Tablettes et téléphones",
        hint: "Relier une tablette HACCP",
        permission: "haccp.manage",
      },
    ],
  },
  {
    module: "achats",
    label: "Achats",
    tone: "achats",
    links: [
      {
        href: "/achats/reglages",
        label: "Seuils d'achat",
        hint: "Hausse des prix signalée, écart accepté à la livraison",
        permission: "purchases.view",
      },
      {
        href: "/achats/appareils",
        label: "Tablettes et téléphones",
        hint: "Relier une tablette Achats",
        permission: "purchases.manage",
      },
    ],
  },
  {
    module: "planning",
    label: "Planning",
    tone: "rh",
    links: [
      {
        href: "/planning/modeles",
        label: "Horaires types",
        hint: "Horaires prêts à poser, absences en favori",
        permission: "team.view",
      },
    ],
  },
  {
    module: "pointeuse",
    label: "Pointeuse",
    tone: "rh",
    links: [
      {
        href: "/pointeuse/reglages",
        label: "Réglages de la borne",
        hint: "Photo à la borne, pointage par QR code",
        permission: "clock.manage",
      },
      {
        href: "/pointeuse/appareils",
        label: "Tablettes et téléphones",
        hint: "Relier une borne de pointage",
        permission: "clock.manage",
      },
    ],
  },
  {
    // Marketing (v0.569, demande du porteur du 18/12/2026) : les réglages se font ici, plus dans le sous-menu Google.
    module: "reputation",
    label: "Marketing",
    tone: "marketing",
    links: [
      {
        href: "/reputation/reponses",
        label: "Réponses aux avis",
        hint: "Une réponse par note, personnalisée et publiée 1 h après l'avis",
        permission: "reviews.view",
      },
      {
        href: "/reputation/actualites/reglages",
        label: "Actualités Google : rythme et publication",
        hint: "Publications sur votre fiche Google",
        permission: "reviews.view",
      },
    ],
  },
  {
    // Audit 360° C07-013 (23/12/2026) : ces deux pages de réglages n'étaient atteintes que depuis leur module.
    module: "rh",
    label: "RH",
    tone: "rh",
    links: [
      {
        href: "/rh/trames",
        label: "Trames de contrat",
        hint: "Vos modèles de CDI, CDD et extras",
        permission: "team.view",
      },
    ],
  },
  {
    module: "ventes",
    label: "Ventes",
    tone: "finance",
    links: [
      {
        href: "/ventes/reglages",
        label: "Familles et services",
        hint: "Familles de produits, midi et soir",
        permission: "sales.view",
      },
    ],
  },
];

/** Cartes des modules ouverts au compte, avec les seuls liens permis ; un module sans lien permis n'a pas de carte. */
export function moduleSettingsFor(
  visible: (slug: string) => boolean,
  can: (p: Permission) => boolean,
): ModuleSettingsCard[] {
  return MODULE_SETTINGS.filter((c) => visible(c.module))
    .map((c) => ({ ...c, links: c.links.filter((l) => can(l.permission)) }))
    .filter((c) => c.links.length > 0);
}
