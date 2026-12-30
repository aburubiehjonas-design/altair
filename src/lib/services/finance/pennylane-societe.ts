import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { writeAudit } from "@/lib/services/core/audit";
import { PENNYLANE_PROVIDER } from "@/lib/services/finance/pennylane-commun";

/** Ce qu'une déconnexion laisse au journal pour reconnaître la même société, ou une autre, à la liaison suivante. */
export interface TraceDeconnexion {
  establishmentId: string;
  companyId: string | null;
  /** Biens du registre inscrits depuis une facture Pennylane : bien et identifiant de la facture chez Pennylane. */
  assets?: { id: string; externalId: string }[];
}
/** Déconnexions de Pennylane de ce restaurant, au journal. */
export const deconnexions = (organizationId: string, establishmentId: string) => {
  const A = schema.auditLog;
  return and(
    eq(A.organizationId, organizationId),
    eq(A.action, "pennylane.disconnect"),
    sql`${A.after}->>'establishmentId' = ${establishmentId}`,
    sql`${A.after}->>'companyId' is not null`,
  );
};

/** Moment où une AUTRE société Pennylane a été déliée de ce restaurant, ou null : ce qui date d'avant ne vaut plus. */
export async function autreSocieteJusqua(
  organizationId: string,
  establishmentId: string,
  dbx: Pick<DB, "select">,
): Promise<Date | null> {
  const [A, IC] = [schema.auditLog, schema.integrationConnections];
  const [c] = await dbx
    .select({ id: sql<string | null>`${IC.publicConfig}->>'companyId'` })
    .from(IC)
    .where(
      and(
        eq(IC.organizationId, organizationId),
        eq(IC.provider, PENNYLANE_PROVIDER),
        eq(IC.establishmentId, establishmentId),
      ),
    );
  if (!c?.id) return null;
  const [d] = await dbx
    .select({ at: A.createdAt })
    .from(A)
    .where(and(deconnexions(organizationId, establishmentId), sql`${A.after}->>'companyId' <> ${c.id}`))
    .orderBy(desc(A.createdAt))
    .limit(1);
  return d?.at ?? null;
}

/** Biens du registre rattachés à une facture Pennylane de ce restaurant, avec l'identifiant de la facture chez Pennylane. */
export async function biensRattaches(tx: Pick<DB, "select">, organizationId: string, establishmentId: string) {
  const [F, R] = [schema.fixedAssets, schema.pennylaneRecords];
  return tx
    .select({ id: F.id, externalId: R.externalId })
    .from(F)
    .innerJoin(R, eq(R.id, F.pennylaneRecordId))
    .where(and(eq(F.organizationId, organizationId), eq(R.establishmentId, establishmentId)));
}

/**
 * Même société reliée de nouveau (C07-213) : ses factures reviennent sous un autre identifiant, et un bien du registre
 * restait sans la sienne. La machine était alors comptée deux fois, en charge du jour et en amortissement. Le bien retrouve
 * sa facture, comme avant la déconnexion.
 */
export async function rattacherBiens(
  organizationId: string,
  establishmentId: string,
  companyId: string | null,
  userId: string | null,
  dbx: DB,
): Promise<number> {
  if (!companyId) return 0;
  const [A, F, R] = [schema.auditLog, schema.fixedAssets, schema.pennylaneRecords];
  const traces = await dbx
    .select({ after: A.after })
    .from(A)
    .where(
      and(
        deconnexions(organizationId, establishmentId),
        sql`${A.after}->>'companyId' = ${companyId}`,
        sql`jsonb_array_length(coalesce(${A.after}->'assets', '[]'::jsonb)) > 0`,
      ),
    )
    .orderBy(desc(A.createdAt))
    .limit(20);
  const facture = new Map<string, string>();
  for (const t of traces)
    for (const a of (t.after as TraceDeconnexion).assets ?? []) if (!facture.has(a.id)) facture.set(a.id, a.externalId);
  if (!facture.size) return 0;
  const libres = await dbx
    .select({ id: F.id })
    .from(F)
    .where(
      and(
        eq(F.organizationId, organizationId),
        eq(F.establishmentId, establishmentId),
        inArray(F.id, [...facture.keys()]),
        isNull(F.pennylaneRecordId),
        isNull(F.purchaseInvoiceId),
      ),
    );
  return dbx.transaction(async (tx) => {
    const rendus: string[] = [];
    for (const b of libres) {
      const [r] = await tx
        .select({ id: R.id })
        .from(R)
        .where(
          and(
            eq(R.organizationId, organizationId),
            eq(R.establishmentId, establishmentId),
            eq(R.kind, "supplier_invoice"),
            eq(R.externalId, facture.get(b.id)!),
            // Facture donnée entre-temps à un autre bien : une pièce ne sort des charges qu'une fois.
            sql`not exists (select 1 from ${F} f where f.pennylane_record_id = ${R.id})`,
          ),
        );
      if (!r) continue;
      const done = await tx
        .update(F)
        .set({ pennylaneRecordId: r.id, updatedAt: new Date() })
        .where(and(eq(F.id, b.id), isNull(F.pennylaneRecordId), isNull(F.purchaseInvoiceId)))
        .returning({ id: F.id });
      rendus.push(...done.map((d) => d.id));
    }
    if (rendus.length)
      await writeAudit(tx, {
        organizationId,
        userId,
        action: "pennylane.assets_relinked",
        entityType: "establishment",
        entityId: establishmentId,
        after: { establishmentId, companyId, assets: rendus },
      });
    return rendus.length;
  });
}
