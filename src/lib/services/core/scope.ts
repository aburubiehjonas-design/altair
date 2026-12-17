import { and, eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertEstablishment, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { listEstablishments } from "@/lib/services/account/structure";
import { cache } from "react";

/**
 * Lecture de l'établissement mémorisée pour l'affichage en cours (v0.232) : une page HACCP la demandait jusqu'à 24 fois.
 * Seulement hors transaction (base par défaut) ; hors rendu React, aucun effet (chaque appel lit la base).
 */
const establishmentRow = cache(async (organizationId: string, establishmentId: string) => {
  const [e] = await defaultDb
    .select()
    .from(schema.establishments)
    .where(
      and(eq(schema.establishments.id, establishmentId), eq(schema.establishments.organizationId, organizationId)),
    );
  return e ?? null;
});

/** Vérifie qu'un établissement appartient au tenant ET au périmètre de l'utilisateur. */
export async function requireEstablishment(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertEstablishment(ctx, establishmentId);
  const e =
    dbx === defaultDb
      ? await establishmentRow(ctx.organizationId, establishmentId)
      : (
          await dbx
            .select()
            .from(schema.establishments)
            .where(
              and(
                eq(schema.establishments.id, establishmentId),
                eq(schema.establishments.organizationId, ctx.organizationId),
              ),
            )
        )[0];
  if (!e) throw new PermissionDeniedError("establishment");
  return e;
}

/** « all » = tous les établissements accessibles (mode groupe). */
export async function resolveEstablishmentScope(
  ctx: AccessContext,
  selection: string | "all",
  dbx: DB = defaultDb,
): Promise<string[]> {
  if (selection === "all") return (await listEstablishments(ctx, dbx)).map((r) => r.e.id);
  await requireEstablishment(ctx, selection, dbx);
  return [selection];
}
