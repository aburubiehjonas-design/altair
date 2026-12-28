/**
 * Rôles par module (v0.251, demande du porteur du 07/12/2026) : à l'invitation, on donne à une personne un ou
 * plusieurs rôles, un par module (HACCP, RH & Planning, Achats), chacun en « Lecture seule » ou « Lecture et
 * modification ». La personne ne voit, ne lit et ne modifie que ces modules.
 *
 * Pas de second système de droits : le membre reçoit le rôle de base « module » (aucun droit propre) et les droits
 * de ses modules sont enregistrés comme accès ajoutés sur l'adhésion (memberships.permissions_added), exactement
 * comme les accès personnalisés du propriétaire. Le menu, les onglets et chaque page suivent ces droits réels
 * (src/lib/shell/navigation.ts). Règles pures, sans base.
 */
import { effectivePermissions, ROLE_PERMISSIONS, type Permission, type Role } from "./permissions";
import type { PackCode } from "@/lib/modules/packs";

export const MODULE_ROLE_LEVELS = ["aucun", "lecture", "modification"] as const;
export type ModuleRoleLevel = (typeof MODULE_ROLE_LEVELS)[number];

export const MODULE_ROLE_LEVEL_LABEL: Record<ModuleRoleLevel, string> = {
  aucun: "Aucun",
  lecture: "Lecture seule",
  modification: "Lecture et modification",
};

export interface ModuleRoleDef {
  code: PackCode;
  label: string;
  hint: string;
  /** Pastille de couleur du module (même teinte que dans le menu). */
  tone: "success" | "info" | "warning" | "danger";
  read: readonly Permission[];
  edit: readonly Permission[];
}

export const MODULE_ROLES: readonly ModuleRoleDef[] = [
  {
    code: "haccp",
    label: "HACCP",
    hint: "relevés, nettoyage, traçabilité",
    tone: "success",
    read: ["haccp.view"],
    edit: ["haccp.view", "haccp.record", "haccp.manage"],
  },
  {
    code: "rh",
    label: "RH & Planning",
    hint: "équipe, planning, pointeuse",
    tone: "info",
    read: ["team.view", "clock.view"],
    edit: ["team.view", "team.manage", "team.sensitive", "clock.view", "clock.manage", "clock.kiosk"],
  },
  {
    code: "achats",
    label: "Achats",
    hint: "commandes, stocks, fiches techniques",
    tone: "warning",
    read: ["purchases.view", "stock.view", "recipes.view"],
    edit: [
      "purchases.view",
      "purchases.manage",
      "purchases.cancel",
      "stock.view",
      "stock.manage",
      "recipes.view",
      "recipes.manage",
    ],
  },
  {
    code: "marketing",
    label: "Marketing",
    hint: "affiches, Google, réservations en ligne, clients, newsletter, WhatsApp",
    tone: "danger",
    read: ["marketing.view", "reservations.view", "customers.view"],
    edit: [
      "marketing.view",
      "marketing.manage",
      "reservations.view",
      "reservations.manage",
      "reservations.settings",
      "customers.view",
      "customers.manage",
    ],
  },
  {
    code: "finance",
    label: "Finance",
    hint: "Pennylane, trésorerie, bénéfice",
    tone: "info",
    // « expenses.view » (audit 360°, C08-080) : sans les charges, Mon argent, Bénéfice, Budget et cinq autres pages Finance
    // refusaient de s'ouvrir. Les membres invités avant le reçoivent aussi (`effectivePermissions`).
    read: ["finance.view", "bank.view", "sales.view", "purchases.view", "expenses.view"],
    edit: [
      "finance.view",
      "accounting.view",
      "bank.view",
      "bank.manage",
      "sales.view",
      "budget.manage",
      "purchases.view",
      "expenses.view",
    ],
  },
];

export type ModuleRoles = Partial<Record<PackCode, ModuleRoleLevel>>;

const isLevel = (v: unknown): v is ModuleRoleLevel =>
  typeof v === "string" && (MODULE_ROLE_LEVELS as readonly string[]).includes(v);

/** Ne garde que les modules connus avec un niveau autre que « aucun ». */
export function normalizeModuleRoles(input: unknown): ModuleRoles {
  const out: ModuleRoles = {};
  if (!input || typeof input !== "object") return out;
  for (const def of MODULE_ROLES) {
    const v = (input as Record<string, unknown>)[def.code];
    if (isLevel(v) && v !== "aucun") out[def.code] = v;
  }
  return out;
}

/** Droits exacts d'une combinaison de rôles par module (au moins un module requis par l'appelant). */
export function permissionsForModuleRoles(roles: ModuleRoles): Permission[] {
  const set = new Set<Permission>();
  for (const def of MODULE_ROLES) {
    const level = roles[def.code];
    if (level === "lecture") def.read.forEach((p) => set.add(p));
    if (level === "modification") def.edit.forEach((p) => set.add(p));
  }
  return [...set].sort();
}

/** Niveau de chaque module d'après les droits effectifs d'un membre « module » (affichage et formulaire). */
export function moduleRolesOf(m: {
  permissionsAdded?: readonly string[] | null;
  permissionsRemoved?: readonly string[] | null;
}): ModuleRoles {
  const perms = effectivePermissions("module", m.permissionsAdded ?? [], m.permissionsRemoved ?? []);
  const out: ModuleRoles = {};
  for (const def of MODULE_ROLES) {
    if (def.edit.every((p) => perms.has(p))) out[def.code] = "modification";
    else if (def.read.every((p) => perms.has(p))) out[def.code] = "lecture";
  }
  return out;
}

/**
 * Écart entre l'accès d'une personne et celui de son rôle, montré dans « Réglage fin ». Pour des rôles par module, `base` est
 * ce que donnent les modules affichés : le rôle « module » n'a aucun droit propre, et comparer à lui faisait passer tout
 * l'accès pour un ajout, que « Revenir aux accès du rôle » retirait en entier (C12-269).
 */
export function accessGap(
  role: Role,
  permissionsAdded: readonly string[] | null,
  permissionsRemoved: readonly string[] | null,
): { base: Permission[]; added: Permission[]; removed: Permission[] } {
  const base: Permission[] =
    role === "module"
      ? permissionsForModuleRoles(moduleRolesOf({ permissionsAdded, permissionsRemoved }))
      : [...ROLE_PERMISSIONS[role]];
  const given = new Set(base);
  const now = effectivePermissions(role, permissionsAdded ?? [], permissionsRemoved ?? []);
  return { base, added: [...now].filter((p) => !given.has(p)).sort(), removed: base.filter((p) => !now.has(p)).sort() };
}

/** « HACCP · lecture et modification », pour les listes et l'e-mail d'invitation. */
export function describeModuleRoles(
  roles: ModuleRoles,
): { code: PackCode; label: string; tone: ModuleRoleDef["tone"] }[] {
  return MODULE_ROLES.filter((d) => roles[d.code]).map((d) => ({
    code: d.code,
    tone: d.tone,
    label: `${d.label} · ${roles[d.code] === "modification" ? "lecture et modification" : "lecture"}`,
  }));
}

/** Niveau d'un module tel qu'un rôle complet le donne (audit rôles RO-03) : un rôle complet peut donner une partie des modifications. */
export type ModuleAccessLevel = "aucun" | "en_partie" | "lecture" | "modification_partielle" | "modification";
export const MODULE_ACCESS_LABEL: Record<ModuleAccessLevel, string> = {
  aucun: "Aucun",
  en_partie: "En partie",
  lecture: "Lecture seule",
  modification_partielle: "Lecture et une partie des modifications",
  modification: "Lecture et modification",
};

/**
 * Ce que des droits donnent, module par module (audit rôles RO-03, 21/12/2026) : la fiche d'accès montre ce qu'apporte un
 * rôle complet (Responsable, Comptable…) au lieu de cartes « Aucun » qui faisaient croire à un accès nul.
 */
export function moduleAccessOf(
  perms: ReadonlySet<string>,
  packs?: readonly PackCode[],
): { code: PackCode; label: string; tone: ModuleRoleDef["tone"]; level: ModuleAccessLevel }[] {
  return MODULE_ROLES.filter((d) => !packs || packs.includes(d.code)).map((d) => {
    const read = d.read.every((p) => perms.has(p));
    const editOnly = d.edit.filter((p) => !d.read.includes(p));
    const edits = editOnly.filter((p) => perms.has(p)).length;
    // « En partie » ne compte que les droits propres au module (purchases.view, partagé avec la Finance, n'y suffit pas).
    const others = new Set(MODULE_ROLES.filter((o) => o !== d).flatMap((o) => [...o.read, ...o.edit]));
    const any = [...d.read, ...d.edit].some((p) => perms.has(p) && !others.has(p));
    const level: ModuleAccessLevel =
      read && edits === editOnly.length
        ? "modification"
        : read && edits > 0
          ? "modification_partielle"
          : read
            ? "lecture"
            : any
              ? "en_partie"
              : "aucun";
    return { code: d.code, label: d.label, tone: d.tone, level };
  });
}

/**
 * Cet accès n'ouvre aucun des modules affichés du compte (C07-187) : la personne ne verrait presque rien. « Mon espace »
 * (planning, absences) vient avec RH & Planning et suffit à un salarié ; Administratif est toujours affiché.
 */
export const sansModuleAffiche = (perms: ReadonlySet<string>, packs: readonly PackCode[]): boolean =>
  moduleAccessOf(perms, packs).every((m) => m.level === "aucun") &&
  !perms.has("compliance.view") &&
  !(packs.includes("rh") && perms.has("self.view"));
