/** Clientèle : lecture d'une fiche et périmètre des établissements, partagés. */
import { type SQL, sql, and, eq } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";

export class CustomerError extends DomainError {}
export const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/**
 * Client d'un des restaurants de la personne : une réservation, ou une carte de fidélité (C04-332). Inscrit par le QR du
 * comptoir sans jamais réserver, il manquait à la liste d'un responsable, et sa fiche ouverte depuis Fidélité n'existait pas.
 * Undefined : accès à toute l'organisation.
 */
export function clientDici(ctx: AccessContext): SQL | undefined {
  if (ctx.establishmentIds === null) return undefined;
  if (!ctx.establishmentIds.length) return sql`false`;
  const ici = sql.join(
    ctx.establishmentIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  // Écrit en toutes lettres : sans jointure, Drizzle écrit la colonne seule et la comparerait à celle de la sous-requête.
  const id = sql.raw(`"customers"."id"`);
  return sql`(exists (select 1 from ${schema.reservations} "ici_r" where "ici_r"."customer_id" = ${id} and "ici_r"."establishment_id" in (${ici}))
    or exists (select 1 from ${schema.loyaltyCards} "ici_c" where "ici_c"."customer_id" = ${id} and "ici_c"."establishment_id" in (${ici})))`;
}

export async function loadCustomer(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new CustomerError("Client introuvable.", { code: "introuvable" });
  const c = schema.customers;
  const [row] = await dbx
    .select()
    .from(c)
    .where(and(eq(c.id, id), eq(c.organizationId, ctx.organizationId), clientDici(ctx)));
  if (!row) throw new CustomerError("Client introuvable.", { code: "introuvable" });
  return row;
}

export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
