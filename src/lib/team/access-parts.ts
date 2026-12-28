/**
 * Accès salarié par cases cumulables (v0.160) : « Espace salarié », « HACCP », « RH et planning », seuls ou ensemble.
 * v0.235 : « Mon planning seulement » (application salarié) : le salarié ne voit que son propre planning publié, rien d'autre.
 * Pas de nouveau modèle de droits : un rôle de base (rh, staff ou cuisine) plus des accès ajoutés ou retirés
 * sur l'adhésion (memberships.permissions_added / permissions_removed), comme dans Administration > Membres.
 */
import {
  ROLE_PERMISSIONS,
  effectivePermissions,
  hasPermission,
  type AccessContext,
  type Permission,
  type Role,
} from "@/lib/auth/permissions";

/**
 * v0.337 (demande du porteur du 11/12/2026) : les cases suivent les modules exacts et leurs applications (HACCP, Mon planning,
 * Pointeuse, Commande, Marketing, plus RH et planning pour un responsable d'équipe). « Espace salarié » n'est plus proposé :
 * il reste reconnu pour les accès déjà ouverts (case affichée seulement s'il est déjà coché).
 */
export const ACCESS_PARTS = ["planning", "espace", "haccp", "pointeuse", "commande", "marketing", "rh"] as const;
export type AccessPart = (typeof ACCESS_PARTS)[number];
/** Cases proposées pour un nouvel accès (sans l'ancien « Espace salarié »). */
export const OFFERED_PARTS = [
  "haccp",
  "planning",
  "pointeuse",
  "commande",
  "marketing",
  "rh",
] as const satisfies readonly AccessPart[];

export const ACCESS_PART_LABEL: Record<AccessPart, { label: string; hint: string; color: string; soft: string }> = {
  haccp: {
    label: "HACCP",
    hint: "relevés de température, réceptions, nettoyage, traçabilité, étiquettes",
    color: "#2c6e2f",
    soft: "#e2f0dc",
  },
  planning: {
    label: "Mon planning",
    hint: "son planning, ses absences et ses documents (contrat, fiches de paie), rien d'autre",
    color: "#1d5fa6",
    soft: "#dfeaf7",
  },
  pointeuse: {
    label: "Pointeuse",
    hint: "ouvrir la borne de pointage et voir qui est présent aujourd'hui",
    color: "#0b6b63",
    soft: "#dcf1ec",
  },
  commande: {
    label: "Commande",
    hint: "commander aux fournisseurs, réceptionner, compter les inventaires, consulter les fiches techniques",
    color: "#a24a07",
    soft: "#fbe8d4",
  },
  marketing: {
    label: "Marketing",
    hint: "les fichiers (menus, affiches), la fiche Google et les réseaux sociaux",
    color: "#7f5a00",
    soft: "#f6ebc8",
  },
  rh: {
    label: "RH et planning",
    hint: "responsable d'équipe : fiches salariés, planning de toute l'équipe, pointeuse, documents RH",
    color: "#6438b5",
    soft: "#ece5f8",
  },
  espace: {
    label: "Espace salarié",
    hint: "ancien accès : son planning, les tâches, la caisse et les pannes (n'est plus proposé)",
    color: "#5b6472",
    soft: "#eceef1",
  },
};

/** Ce que chaque case apporte en plus du rôle de base. */
const PART_PERMISSIONS: Record<AccessPart, readonly Permission[]> = {
  planning: ["self.view"],
  espace: [
    "feedback.use",
    "self.view",
    "tasks.view",
    "tasks.do",
    "maintenance.view",
    "maintenance.report",
    "logbook.use",
    "cash.count",
  ],
  haccp: [
    "feedback.use",
    "haccp.view",
    "haccp.record",
    "tasks.view",
    "tasks.do",
    "maintenance.view",
    "maintenance.report",
    "logbook.use",
  ],
  pointeuse: ["clock.view", "clock.kiosk"],
  commande: ["purchases.view", "purchases.manage", "stock.view", "stock.manage", "recipes.view"],
  marketing: ["marketing.view", "marketing.manage"],
  rh: ROLE_PERMISSIONS.rh,
};

export const EMPLOYEE_ROLES = ["staff", "cuisine", "rh"] as const satisfies readonly Role[];
export type EmployeeRole = (typeof EMPLOYEE_ROLES)[number];
export const isEmployeeRole = (r: string): r is EmployeeRole => (EMPLOYEE_ROLES as readonly string[]).includes(r);

export function normalizeParts(input: readonly string[]): AccessPart[] {
  return ACCESS_PARTS.filter((p) => input.includes(p));
}

/** Ancien choix unique (v0.154) traduit en cases. */
export function partsOfKind(kind: EmployeeRole): AccessPart[] {
  return kind === "staff" ? ["espace", "haccp"] : kind === "cuisine" ? ["haccp"] : ["rh"];
}

/**
 * Rôle de base et droits ajoutés / retirés pour une combinaison de cases (au moins une). HACCP seul garde le rôle
 * « Compte cuisine » d'avant ; RH donne le rôle RH ; sinon « Salarié » réduit aux seuls droits des cases cochées.
 */
export function accessForParts(input: readonly string[]): {
  role: EmployeeRole;
  added: Permission[];
  removed: Permission[];
  permissions: Set<Permission>;
} {
  const parts = normalizeParts(input);
  if (!parts.length) throw new Error("Cochez au moins un accès.");
  const role: EmployeeRole = parts.includes("rh") ? "rh" : parts.every((p) => p === "haccp") ? "cuisine" : "staff";
  // Rôle « Salarié » : on part de rien (il donnerait les tâches, la caisse…), sauf l'ancien « Espace salarié » qui est ce rôle.
  const target = new Set<Permission>(role === "staff" && !parts.includes("espace") ? [] : ROLE_PERMISSIONS[role]);
  // Le rôle « Salarié » comprend l'HACCP : retiré si la case n'est pas cochée.
  if (role === "staff" && !parts.includes("haccp")) {
    target.delete("haccp.view");
    target.delete("haccp.record");
  }
  for (const p of parts) for (const perm of PART_PERMISSIONS[p]) target.add(perm);
  const base = new Set<Permission>(ROLE_PERMISSIONS[role]);
  return {
    role,
    added: [...target].filter((p) => !base.has(p)).sort(),
    removed: [...base].filter((p) => !target.has(p)).sort(),
    permissions: target,
  };
}

/** Cases cochées pour un accès existant (null : rôle de responsable, géré dans l'administration). */
export function partsOfMembership(m: {
  role: string;
  permissionsAdded?: readonly string[] | null;
  permissionsRemoved?: readonly string[] | null;
}): AccessPart[] | null {
  if (!isEmployeeRole(m.role)) return null;
  const perms = effectivePermissions(m.role, m.permissionsAdded ?? [], m.permissionsRemoved ?? []);
  const parts: AccessPart[] = [];
  if (m.role === "staff" && !perms.has("cash.count")) {
    if (perms.has("self.view")) parts.push("planning");
  } else if (
    m.role === "staff" ||
    (m.role === "rh" && perms.has("cash.count")) ||
    (m.role === "cuisine" && perms.has("self.view"))
  )
    parts.push("espace");
  if (perms.has("haccp.record")) parts.push("haccp");
  // La pointeuse est comprise dans « RH et planning » : pas de case à part pour ce rôle.
  if (m.role !== "rh" && perms.has("clock.view") && perms.has("clock.kiosk")) parts.push("pointeuse");
  if (perms.has("purchases.view")) parts.push("commande");
  if (perms.has("marketing.view")) parts.push("marketing");
  if (m.role === "rh") parts.push("rh");
  return parts;
}

/** Accès salarié tel que la fiche l'affiche : repris par le formulaire pour voir s'il a changé entre-temps (C07-072). */
export const partsFingerprint = (parts: readonly string[] | null) => (parts ? [...parts].sort().join() : "");

/** Cases que ce compte peut donner : jamais plus de droits qu'il n'en a, sinon l'enregistrement les refuse (C11-177). */
export function givableParts(ctx: AccessContext): AccessPart[] {
  return OFFERED_PARTS.filter((p) => [...accessForParts([p]).permissions].every((d) => hasPermission(ctx, d)));
}

export function describeParts(parts: readonly AccessPart[]): string {
  return parts.map((p) => ACCESS_PART_LABEL[p].label).join(" + ") || "aucun accès";
}

/** Droits effectifs d'un contexte d'accès (droits individuels, sinon ceux du rôle). */
function permsOf(ctx: AccessContext): ReadonlySet<Permission> {
  if (ctx.role === "owner") return new Set(ROLE_PERMISSIONS.owner);
  return ctx.permissions ?? new Set(ROLE_PERMISSIONS[ctx.role]);
}

/**
 * Compte « Mon planning seulement » (v0.235) : son seul droit est de voir son planning. Il n'ouvre que l'application
 * /mon-planning ; toute autre page l'y ramène.
 */
export function isPlanningOnly(ctx: AccessContext): boolean {
  const perms = permsOf(ctx);
  return perms.has("self.view") && [...perms].every((p) => p === "self.view");
}

/** Page principale de chaque case : sert à ne proposer que les modules ouverts pour l'organisation (packs). */
export const PART_HOME: Record<AccessPart, string> = {
  haccp: "/haccp",
  planning: "/mon-planning",
  pointeuse: "/pointeuse",
  commande: "/achats/accueil",
  marketing: "/marketing-aujourdhui",
  rh: "/equipe",
  espace: "/moi",
};

/**
 * Cases affichées : les modules proposés dont la page est ouverte pour l'organisation (`hidden` : règle des packs),
 * plus toute case déjà cochée (un ancien accès reste visible pour pouvoir le retirer).
 */
export function visibleParts(
  checked: readonly AccessPart[],
  hidden: (path: string) => boolean = () => false,
): AccessPart[] {
  return ACCESS_PARTS.filter(
    (p) =>
      p !== "espace" &&
      (checked.includes(p) || ((OFFERED_PARTS as readonly AccessPart[]).includes(p) && !hidden(PART_HOME[p]))),
  );
}

/**
 * v0.339 (porteur, 11/12/2026 : « enlève Espace salarié (ancien accès) ») : la case n'est plus jamais affichée. Un ancien
 * accès « Espace salarié » s'affiche comme « Mon planning » coché (ses tâches, caisse et pannes sont des modules masqués) ;
 * ses droits ne changent qu'à l'enregistrement.
 */
export function formParts(parts: readonly AccessPart[]): AccessPart[] {
  return normalizeParts(parts.map((p) => (p === "espace" ? "planning" : p)));
}
