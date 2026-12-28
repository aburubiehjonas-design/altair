/** Résultat : bornes du mois, date de Paris et dernier import des ventes, partagés. */
import { parAffichage } from "@/lib/cache/par-affichage";
import { max, and, eq, inArray } from "drizzle-orm";
import { type DB, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { type Period, addDays } from "@/lib/finance";

export async function lastSalesImport(ctx: AccessContext, establishmentIds: string[], dbx: DB): Promise<string | null> {
  return parAffichage(dbx, ["dernier import", ctx.organizationId, ...establishmentIds], () =>
    lastSalesImportUncached(ctx, establishmentIds, dbx),
  );
}
async function lastSalesImportUncached(ctx: AccessContext, establishmentIds: string[], dbx: DB) {
  const [last] = establishmentIds.length
    ? await dbx
        .select({ at: max(schema.salesImportBatches.createdAt) })
        .from(schema.salesImportBatches)
        .where(
          and(
            eq(schema.salesImportBatches.organizationId, ctx.organizationId),
            inArray(schema.salesImportBatches.establishmentId, establishmentIds),
          ),
        )
    : [];
  return last?.at ? new Date(last.at).toISOString() : null;
}

/** Mois (AAAA-MM) : premier et dernier jour. */
export function monthBounds(month: string): Period {
  return { from: `${month}-01`, to: addDays(`${addDays(`${month}-28`, 4).slice(0, 7)}-01`, -1) };
}
export const parisToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
