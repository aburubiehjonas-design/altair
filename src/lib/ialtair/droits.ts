import { hasPermission, type AccessContext, type Permission } from "@/lib/auth/permissions";

/** IA.LTAIR lit ce que la personne lit déjà : il s'ouvre à qui a au moins un de ces droits. */
export const DROITS_LECTURE: readonly Permission[] = [
  "finance.view",
  "sales.view",
  "bank.view",
  "purchases.view",
  "stock.view",
  "recipes.view",
  "team.view",
  "haccp.view",
  "reviews.view",
  "compliance.view",
];
export const peutDemander = (ctx: Pick<AccessContext, "role" | "permissions">): boolean =>
  DROITS_LECTURE.some((p) => hasPermission(ctx, p));
