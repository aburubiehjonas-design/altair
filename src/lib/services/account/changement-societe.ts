/**
 * Restaurant rangé dans la mauvaise société (C07-298). Avant, il fallait le supprimer, avec ses relevés et ses commandes, puis le
 * recréer. Dès qu'un document porte le nom de l'ancienne société (contrat signé, DPAE, paie clôturée, comptabilité reliée), le
 * changement est refusé : ce n'est plus une erreur de rangement mais un changement d'employeur, qui passe par un nouveau
 * restaurant et le transfert des salariés.
 */
import { and, count, eq, inArray, isNotNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { NotFoundError } from "@/lib/errors";
import { pluriel } from "@/lib/format/pluriel";
import { StructureError } from "@/lib/services/account/structure";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { PENNYLANE_PROVIDER } from "@/lib/services/finance/pennylane-commun";

type Lecteur = Pick<DB, "select">;

/** Ce qui porte déjà le nom de la société, en mots. L'appelant a vérifié le droit et l'établissement. */
async function documentsAuNom(tx: Lecteur, organizationId: string, establishmentId: string): Promise<string[]> {
  const S = schema.signatureRequests,
    P = schema.payrollMonthClosings,
    B = schema.payslipBatches,
    K = schema.employeeContracts,
    F = schema.employees,
    I = schema.integrationConnections;
  // Une requête après l'autre : dans une transaction, elles passent par la même connexion.
  const compte = async (rows: PromiseLike<{ n: number }[]>) => (await rows)[0]?.n ?? 0;
  const signes = await compte(
    tx
      .select({ n: count() })
      .from(S)
      .where(
        and(
          eq(S.organizationId, organizationId),
          eq(S.establishmentId, establishmentId),
          inArray(S.status, ["en_attente", "signe"]),
        ),
      ),
  );
  const paies = await compte(
    tx
      .select({ n: count() })
      .from(P)
      .where(and(eq(P.organizationId, organizationId), eq(P.establishmentId, establishmentId))),
  );
  const bulletins = await compte(
    tx
      .select({ n: count() })
      .from(B)
      .where(
        and(eq(B.organizationId, organizationId), eq(B.establishmentId, establishmentId), eq(B.status, "distribue")),
      ),
  );
  const dpae = await compte(
    tx
      .select({ n: count() })
      .from(K)
      .innerJoin(F, eq(F.id, K.employeeId))
      .where(
        and(eq(K.organizationId, organizationId), eq(F.establishmentId, establishmentId), isNotNull(K.dpaeDeclaredOn)),
      ),
  );
  const pennylane = await compte(
    tx
      .select({ n: count() })
      .from(I)
      .where(
        and(
          eq(I.organizationId, organizationId),
          eq(I.establishmentId, establishmentId),
          eq(I.provider, PENNYLANE_PROVIDER),
          isNotNull(I.secretEnc),
        ),
      ),
  );
  return [
    signes ? pluriel(signes, "document signé ou à signer", "documents signés ou à signer") : null,
    dpae ? pluriel(dpae, "embauche déclarée", "embauches déclarées") : null,
    paies + bulletins ? "des mois de paie clôturés ou des bulletins distribués" : null,
    pennylane ? "un compte Pennylane relié" : null,
  ].filter((x): x is string => !!x);
}

export type ChangementSociete = { autres: { id: string; legalName: string }[]; empeche: string[] };

/** Autres sociétés possibles, et ce qui empêche le changement. Null : rien à proposer (une société, ou accès limité). */
export async function changementSociete(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<ChangementSociete | null> {
  assertPermission(ctx, "structure.manage");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  if (ctx.establishmentIds !== null) return null;
  const C = schema.companies;
  const autres = (
    await dbx
      .select({ id: C.id, legalName: C.legalName })
      .from(C)
      .where(eq(C.organizationId, ctx.organizationId))
      .orderBy(C.legalName)
  ).filter((c) => c.id !== est.companyId);
  return autres.length ? { autres, empeche: await documentsAuNom(dbx, ctx.organizationId, est.id) } : null;
}

export async function changerDeSociete(
  ctx: AccessContext,
  input: { establishmentId: string; companyId: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "structure.manage");
  if (ctx.establishmentIds !== null) throw new PermissionDeniedError("structure.manage");
  const { id } = await requireEstablishment(ctx, input.establishmentId, dbx);
  const C = schema.companies,
    E = schema.establishments;
  return dbx.transaction(async (tx) => {
    // Les sociétés d'abord, toujours dans le même ordre : deux changements croisés ne se bloquent pas.
    const societes = await tx
      .select()
      .from(C)
      .where(eq(C.organizationId, ctx.organizationId))
      .orderBy(C.id)
      .for("no key update");
    const [avant] = await tx
      .select()
      .from(E)
      .where(and(eq(E.id, id), eq(E.organizationId, ctx.organizationId)))
      .for("no key update");
    const vers = societes.find((c) => c.id === input.companyId);
    const de = societes.find((c) => c.id === avant?.companyId);
    if (!avant || !vers || !de) throw new NotFoundError("Société introuvable.");
    if (vers.id === de.id) throw new StructureError(`« ${avant.name} » est déjà dans ${vers.legalName}.`);
    const empeche = await documentsAuNom(tx, ctx.organizationId, id);
    if (empeche.length)
      throw new StructureError(`Changement refusé : ${empeche.join(", ")} au nom de ${de.legalName}. Rien n'a changé.`);
    const [e] = await tx
      .update(E)
      .set({ companyId: vers.id })
      .where(and(eq(E.id, id), eq(E.organizationId, ctx.organizationId)))
      .returning();
    // Mentions propres à ce restaurant (URSSAF, santé au travail) : rangées chez la société, elles le suivent.
    const siennes = de.hrSettings?.restaurants?.[id];
    if (siennes) {
      const { [id]: _parti, ...restants } = de.hrSettings!.restaurants!;
      const { restaurants: _r, ...reste } = de.hrSettings!;
      await tx
        .update(C)
        .set({ hrSettings: Object.keys(restants).length ? { ...reste, restaurants: restants } : reste })
        .where(eq(C.id, de.id));
      await tx
        .update(C)
        .set({ hrSettings: { ...vers.hrSettings, restaurants: { ...vers.hrSettings?.restaurants, [id]: siennes } } })
        .where(eq(C.id, vers.id));
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "establishment.company_changed",
      entityType: "establishment",
      entityId: id,
      establishmentId: id,
      before: { company: de.legalName },
      after: { company: vers.legalName },
    });
    return { establishment: e!, de: de.legalName, vers: vers.legalName };
  });
}
