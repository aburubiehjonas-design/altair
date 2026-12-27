import { hasPermission, type AccessContext } from "@/lib/auth/permissions";

/** Droit de donner un dossier à un contrôleur : gérer la conformité ou l'équipe (rôle RH). */
export const canGive = (ctx: AccessContext) =>
  hasPermission(ctx, "compliance.view") &&
  (hasPermission(ctx, "compliance.manage") || hasPermission(ctx, "team.manage"));
