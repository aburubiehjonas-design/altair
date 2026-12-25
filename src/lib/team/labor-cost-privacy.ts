import { canReadPayroll, hasPermission, type AccessContext } from "@/lib/auth/permissions";

/**
 * Coût du travail lisible, par jour comme en total : la paie ou la finance (chantier 13, C13-008, C13-112). Un total de
 * semaine ou de mois suit la même règle qu'un jour, quel que soit le nombre de personnes.
 */
export const seesLaborCost = (ctx: AccessContext): boolean => canReadPayroll(ctx) || hasPermission(ctx, "finance.view");
