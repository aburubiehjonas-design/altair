import { and, eq, gte, inArray } from "drizzle-orm";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { todayParis } from "@/lib/web/scope";

/** Tables déjà prises, d'aujourd'hui à plus tard : dites avant de masquer Marketing, où elles se suivent (CA07-01). */
export async function reservationsAVenir(ctx: AccessContext, now = new Date(), dbx: DB = defaultDb): Promise<number> {
  assertPermission(ctx, "structure.manage");
  const R = schema.reservations;
  if (ctx.establishmentIds?.length === 0) return 0;
  return dbx.$count(
    R,
    and(
      eq(R.organizationId, ctx.organizationId),
      ctx.establishmentIds ? inArray(R.establishmentId, [...ctx.establishmentIds]) : undefined,
      gte(R.day, todayParis(now)),
      inArray(R.status, ["en_attente", "confirmee"]),
    ),
  );
}
