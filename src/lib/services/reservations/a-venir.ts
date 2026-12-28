import { and, eq, gt, gte, inArray } from "drizzle-orm";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { todayParis } from "@/lib/web/scope";

/** Tables déjà prises, dont l'heure n'est pas passée : dites avant de masquer Marketing, où elles se suivent (CA07-01). */
export async function reservationsAVenir(ctx: AccessContext, now = new Date(), dbx: DB = defaultDb): Promise<number> {
  assertPermission(ctx, "structure.manage");
  if (ctx.establishmentIds?.length === 0) return 0;
  return tablesAVenir(ctx.organizationId, ctx.establishmentIds, now, dbx);
}

/** Le même compte, sans contrôle de droit : l'appelant l'a fait (fiche d'un client dans l'Administration ALTAIR, C14-276). */
export async function tablesAVenir(
  organizationId: string,
  establishmentIds: readonly string[] | null = null,
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<number> {
  const R = schema.reservations;
  return dbx.$count(
    R,
    and(
      eq(R.organizationId, organizationId),
      establishmentIds ? inArray(R.establishmentId, [...establishmentIds]) : undefined,
      gte(R.day, todayParis(now)),
      gt(R.startsAt, now),
      inArray(R.status, ["en_attente", "confirmee"]),
    ),
  );
}
