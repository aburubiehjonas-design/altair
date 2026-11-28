/**
 * RBAC ALTAIR — rôles et permissions (SECURITY.md §3).
 * Les permissions sont vérifiées côté serveur à chaque action ; l'interface
 * ne fait que masquer ce qui est interdit.
 */
export const ROLES = ["owner", "admin", "director", "manager", "accountant", "chef", "staff", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  owner: "Propriétaire",
  admin: "Administrateur",
  director: "Directeur",
  manager: "Gérant",
  accountant: "Comptable",
  chef: "Chef de cuisine",
  staff: "Employé",
  viewer: "Lecture seule",
};

export const PERMISSIONS = [
  "dashboard.view",
  "finance.view",
  "sales.view",
  "sales.import",
  "expenses.view",
  "expenses.create",
  "expenses.delete",
  "purchases.view",
  "purchases.manage",
  "purchases.cancel",
  "stock.view",
  "stock.manage",
  "recipes.view",
  "recipes.manage",
  "connect.view",
  "connect.manage",
  "structure.view",
  "structure.manage",
  "members.manage",
  "audit.view",
  "team.view",
  "team.manage",
  "team.sensitive",
  /** Espace salarié : son planning publié, son profil, ses documents, ses demandes d'absence. */
  "self.view",
  /** Messagerie d'équipe. */
  "messages.use",
  /** HACCP : consulter les relevés et le tableau de bord. */
  "haccp.view",
  /** HACCP : faire les relevés et contrôles (cuisinier, sur téléphone). */
  "haccp.record",
  /** HACCP : équipements, plages de température, annulation d'un relevé. */
  "haccp.manage",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ALL: readonly Permission[] = PERMISSIONS;

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  owner: ALL,
  admin: ALL,
  director: ["self.view", "messages.use", "haccp.view", "haccp.record", "haccp.manage", "team.view", "team.manage", "team.sensitive", "stock.view", "stock.manage", "recipes.view", "recipes.manage", "dashboard.view", "finance.view", "sales.view", "sales.import", "expenses.view", "expenses.create", "expenses.delete", "purchases.view", "purchases.manage", "purchases.cancel", "connect.view", "structure.view", "audit.view"],
  manager: ["self.view", "messages.use", "haccp.view", "haccp.record", "haccp.manage", "team.view", "team.manage", "stock.view", "stock.manage", "recipes.view", "recipes.manage", "dashboard.view", "finance.view", "sales.view", "sales.import", "expenses.view", "expenses.create", "purchases.view", "purchases.manage", "connect.view", "structure.view"],
  accountant: ["self.view", "messages.use", "haccp.view", "team.view", "team.sensitive", "stock.view", "recipes.view", "dashboard.view", "finance.view", "sales.view", "sales.import", "expenses.view", "expenses.create", "expenses.delete", "purchases.view", "purchases.manage", "purchases.cancel", "structure.view", "audit.view"],
  chef: ["self.view", "messages.use", "haccp.view", "haccp.record", "haccp.manage", "team.view", "stock.view", "stock.manage", "recipes.view", "recipes.manage", "dashboard.view", "expenses.view", "purchases.view", "purchases.manage"],
  staff: ["self.view", "messages.use", "haccp.view", "haccp.record"],
  viewer: ["self.view", "messages.use", "haccp.view", "stock.view", "recipes.view", "dashboard.view", "finance.view", "sales.view", "expenses.view", "purchases.view", "structure.view"],
};

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export class PermissionDeniedError extends Error {
  constructor(public readonly permission: Permission | "establishment") {
    super(permission === "establishment" ? "Accès refusé à cet établissement." : `Permission requise : ${permission}`);
    this.name = "PermissionDeniedError";
  }
}

export interface AccessContext {
  userId: string;
  organizationId: string;
  role: Role;
  /** null = accès à tous les établissements de l'organisation */
  establishmentIds: readonly string[] | null;
}

export function assertPermission(ctx: AccessContext, permission: Permission): void {
  if (!hasPermission(ctx.role, permission)) throw new PermissionDeniedError(permission);
}

export function canAccessEstablishment(ctx: AccessContext, establishmentId: string): boolean {
  return ctx.establishmentIds === null || ctx.establishmentIds.includes(establishmentId);
}

export function assertEstablishment(ctx: AccessContext, establishmentId: string): void {
  if (!canAccessEstablishment(ctx, establishmentId)) throw new PermissionDeniedError("establishment");
}
