/**
 * Modules d'une tablette de service (V2 §4) : on choisit, tablette par tablette, ce qu'elle ouvre.
 *
 * Règles (ADR provisoire « tablettes à modules ») :
 * - La tablette n'ouvre que les pages de ses modules, et seulement une fois un salarié identifié par son code.
 * - Ses droits = ceux des modules ∩ ceux du salarié identifié : une tablette ne donne jamais plus que le compte de la personne.
 * - La personne qui crée la tablette doit pouvoir gérer chacun de ses modules ; si elle perd ce droit, la tablette s'arrête.
 * - La borne de pointage reste un mode à part (sans identification, pointage seul).
 */
import type { Permission } from "@/lib/auth/permissions";

export const TABLET_MODULE_CODES = [
  "haccp", "reception", "commandes", "stocks", "inventaires", "fiches", "reservations", "groupes", "taches", "maintenance", "planning", "pointages",
] as const;
export type TabletModule = (typeof TABLET_MODULE_CODES)[number];

export interface TabletModuleDef {
  label: string;
  /** Page d'accueil du module sur la tablette. */
  href: string;
  /** Chemins ouverts (préfixes). */
  paths: readonly string[];
  /** Droits accordés au plus par ce module (toujours croisés avec ceux du salarié). */
  permissions: readonly Permission[];
  /** Droit minimal du salarié pour ouvrir ce module. */
  entry: Permission;
  /** Droit de la personne qui crée ou modifie une tablette avec ce module. */
  manage: Permission;
  hint: string;
}

export const TABLET_MODULES: Record<TabletModule, TabletModuleDef> = {
  haccp: { label: "HACCP", href: "/haccp", paths: ["/haccp"], permissions: ["haccp.view", "haccp.record"], entry: "haccp.record", manage: "haccp.manage",
    hint: "Relevés de températures, traçabilité, nettoyage, huiles, checklists HACCP." },
  reception: { label: "Réception des marchandises", href: "/haccp/receptions", paths: ["/haccp/receptions", "/achats/commandes"], permissions: ["haccp.view", "haccp.record", "purchases.view", "purchases.manage"], entry: "haccp.record", manage: "haccp.manage",
    hint: "Contrôle à réception (températures, DLC, photos) et réception des commandes, y compris livraison partielle." },
  commandes: { label: "Commandes fournisseurs", href: "/achats/commandes/du-jour", paths: ["/achats/commandes"], permissions: ["purchases.view", "purchases.manage"], entry: "purchases.view", manage: "purchases.manage",
    hint: "Commandes du jour, bons de commande, réception d'une commande (cuisine ou boissons au bar)." },
  stocks: { label: "Stocks", href: "/stocks", paths: ["/stocks"], permissions: ["stock.view", "stock.manage"], entry: "stock.view", manage: "stock.manage",
    hint: "Niveaux de stock, pertes, dates limites, transferts." },
  inventaires: { label: "Inventaires", href: "/stocks/inventaires", paths: ["/stocks/inventaires"], permissions: ["stock.view", "stock.manage"], entry: "stock.manage", manage: "stock.manage",
    hint: "Comptage d'inventaire produit par produit." },
  fiches: { label: "Fiches techniques", href: "/menus", paths: ["/menus"], permissions: ["recipes.view"], entry: "recipes.view", manage: "recipes.manage",
    hint: "Recettes, fiches de fabrication et allergènes, en lecture." },
  reservations: { label: "Réservations", href: "/reservations", paths: ["/reservations"], permissions: ["reservations.view", "reservations.manage", "floor.view", "customers.view"], entry: "reservations.view", manage: "reservations.manage",
    hint: "Agenda du jour, arrivées, nouvelles réservations." },
  groupes: { label: "Demandes de groupes", href: "/commercial", paths: ["/commercial"], permissions: ["quotes.view", "quotes.manage", "customers.view"], entry: "quotes.view", manage: "quotes.manage",
    hint: "Demandes de groupes et d'événements, suivi commercial." },
  taches: { label: "Checklists et tâches", href: "/taches", paths: ["/taches"], permissions: ["tasks.view", "tasks.do"], entry: "tasks.do", manage: "tasks.manage",
    hint: "Tâches et checklists du jour à cocher." },
  maintenance: { label: "Maintenance", href: "/maintenance", paths: ["/maintenance"], permissions: ["maintenance.view", "maintenance.report", "maintenance.manage"], entry: "maintenance.report", manage: "maintenance.manage",
    hint: "Signaler une panne, suivre les interventions." },
  planning: { label: "Planning", href: "/planning", paths: ["/planning"], permissions: ["team.view"], entry: "team.view", manage: "team.manage",
    hint: "Planning de l'équipe, en lecture." },
  pointages: { label: "Validation des pointages", href: "/pointeuse/emargement", paths: ["/pointeuse/emargement", "/pointeuse/semaine", "/pointeuse/photo", "/pointeuse/signature"], permissions: ["clock.view", "clock.manage", "team.view"], entry: "clock.manage", manage: "clock.manage",
    hint: "Émargement du jour : valider les pointages, corriger avec motif." },
};

/** Modèles proposés à la création (modifiables ensuite case par case). */
export const TABLET_PRESETS: readonly { code: string; label: string; service: string | null; modules: readonly TabletModule[] }[] = [
  { code: "cuisine", label: "Tablette cuisine", service: "Cuisine", modules: ["haccp", "commandes", "stocks", "inventaires", "fiches", "reception"] },
  { code: "bar", label: "Tablette bar", service: "Bar", modules: ["commandes", "inventaires", "stocks", "haccp"] },
  { code: "manager", label: "Tablette manager", service: "Direction", modules: ["reservations", "groupes", "taches", "maintenance", "planning", "pointages"] },
  { code: "haccp", label: "Tablette HACCP seule", service: "Cuisine", modules: ["haccp"] },
];

export const isTabletModule = (v: string): v is TabletModule => (TABLET_MODULE_CODES as readonly string[]).includes(v);

/** Modules connus, sans doublon, dans l'ordre du catalogue. */
export function cleanModules(list: readonly string[]): TabletModule[] {
  const set = new Set(list);
  return TABLET_MODULE_CODES.filter((m) => set.has(m));
}

/** Droits au plus accordés par ces modules. */
export function modulesPermissions(modules: readonly TabletModule[]): Set<Permission> {
  return new Set(modules.flatMap((m) => TABLET_MODULES[m].permissions));
}

/** Droits nécessaires pour créer ou garder une tablette avec ces modules. */
export function modulesManagePermissions(modules: readonly TabletModule[]): Permission[] {
  return [...new Set(modules.map((m) => TABLET_MODULES[m].manage))];
}

/** Le chemin appartient-il à l'un des modules ? */
export function modulesAllowPath(modules: readonly TabletModule[], path: string): boolean {
  const under = (p: string) => path === p || path.startsWith(`${p}/`);
  return modules.some((m) => TABLET_MODULES[m].paths.some(under));
}
