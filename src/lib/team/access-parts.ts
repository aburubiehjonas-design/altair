/**
 * Accès salarié par cases cumulables (v0.160) : « Espace salarié », « HACCP », « RH et planning », seuls ou ensemble.
 * v0.235 : « Mon planning seulement » (application salarié) : le salarié ne voit que son propre planning publié, rien d'autre.
 * Pas de nouveau modèle de droits : un rôle de base (rh, staff ou cuisine) plus des accès ajoutés ou retirés
 * sur l'adhésion (memberships.permissions_added / permissions_removed), comme dans Administration > Membres.
 */
import { ROLE_PERMISSIONS, effectivePermissions, type AccessContext, type Permission, type Role } from "@/lib/auth/permissions";

export const ACCESS_PARTS = ["planning", "espace", "haccp", "rh"] as const;
export type AccessPart = (typeof ACCESS_PARTS)[number];

export const ACCESS_PART_LABEL: Record<AccessPart, { label: string; hint: string }> = {
  planning: { label: "Mon espace", hint: "application salarié : son planning, ses absences et ses documents (contrat, fiches de paie), rien d'autre" },
  espace: { label: "Espace salarié", hint: "Mon espace, plus le planning de l'équipe, les tâches, la caisse et les pannes" },
  haccp: { label: "HACCP", hint: "relevés de température, nettoyage, traçabilité, tâches du jour" },
  rh: { label: "RH et planning", hint: "fiches salariés, planning de l'équipe, pointeuse, documents RH" },
};

/** Ce que chaque case apporte en plus du rôle de base. */
const PART_PERMISSIONS: Record<AccessPart, readonly Permission[]> = {
  planning: ["self.view"],
  espace: ["feedback.use", "self.view", "tasks.view", "tasks.do", "maintenance.view", "maintenance.report", "logbook.use", "cash.count"],
  haccp: ["feedback.use", "haccp.view", "haccp.record", "tasks.view", "tasks.do", "maintenance.view", "maintenance.report", "logbook.use"],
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

/** Rôle de base et droits ajoutés / retirés pour une combinaison de cases (au moins une). */
export function accessForParts(input: readonly string[]): { role: EmployeeRole; added: Permission[]; removed: Permission[]; permissions: Set<Permission> } {
  const parts = normalizeParts(input);
  if (!parts.length) throw new Error("Cochez au moins un accès.");
  const role: EmployeeRole = parts.includes("rh") ? "rh" : parts.includes("espace") || parts.includes("planning") ? "staff" : "cuisine";
  // « Mon planning » sans « Espace salarié » : on part de rien (le rôle « Salarié » donnerait les tâches, la caisse…).
  const target = new Set<Permission>(role === "staff" && !parts.includes("espace") ? [] : ROLE_PERMISSIONS[role]);
  // Le rôle « Salarié » comprend l'HACCP : retiré si la case n'est pas cochée.
  if (role === "staff" && !parts.includes("haccp")) { target.delete("haccp.view"); target.delete("haccp.record"); }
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
export function partsOfMembership(m: { role: string; permissionsAdded?: readonly string[] | null; permissionsRemoved?: readonly string[] | null }): AccessPart[] | null {
  if (!isEmployeeRole(m.role)) return null;
  const perms = effectivePermissions(m.role, m.permissionsAdded ?? [], m.permissionsRemoved ?? []);
  const parts: AccessPart[] = [];
  if (m.role === "staff" && !perms.has("cash.count")) { if (perms.has("self.view")) parts.push("planning"); }
  else if (m.role === "staff" || (m.role === "rh" && perms.has("cash.count")) || (m.role === "cuisine" && perms.has("self.view"))) parts.push("espace");
  if (perms.has("haccp.record")) parts.push("haccp");
  if (m.role === "rh") parts.push("rh");
  return parts;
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
