import { and, eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertEstablishment, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { listEstablishments } from "./structure";

/** Vérifie qu'un établissement appartient au tenant ET au périmètre de l'utilisateur. */
export async function requireEstablishment(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertEstablishment(ctx, establishmentId);
  const [e] = await dbx.select().from(schema.establishments)
    .where(and(eq(schema.establishments.id, establishmentId), eq(schema.establishments.organizationId, ctx.organizationId)));
  if (!e) throw new PermissionDeniedError("establishment");
  return e;
}

/** « all » = tous les établissements accessibles (mode groupe). */
export async function resolveEstablishmentScope(ctx: AccessContext, selection: string | "all", dbx: DB = defaultDb): Promise<string[]> {
  if (selection === "all") return (await listEstablishments(ctx, dbx)).map((r) => r.e.id);
  await requireEstablishment(ctx, selection, dbx);
  return [selection];
}
