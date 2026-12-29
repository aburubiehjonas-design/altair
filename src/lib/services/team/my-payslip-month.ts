/**
 * Appli Planning, tour 203 : le mois du salarié face à son bulletin. Sa fiche de paie si elle est arrivée, et ce qui a été
 * envoyé au cabinet pour lui. L'envoi réunit toute l'équipe avec les montants : seule sa ligne sort de la base, sans eux.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireOwnEstablishment } from "@/lib/services/core/scope";
import { myEmployee } from "@/lib/services/team/my-employee";
import { hoursMoved, sentLines, type SentValues } from "@/lib/team/paie-envoyee";
import type { MyMonthHours } from "@/lib/services/team/my-counters";

export async function myPayslipMonth(ctx: AccessContext, month: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "self.view");
  const me = await myEmployee(ctx, dbx);
  if (!me) return null;
  await requireOwnEstablishment(ctx, me, dbx);
  const F = schema.employeeFiles,
    C = schema.payrollMonthClosings;
  const [file] = await dbx
    .select({ id: F.id })
    .from(F)
    .where(
      and(
        eq(F.organizationId, ctx.organizationId),
        eq(F.employeeId, me.id),
        eq(F.category, "bulletin"),
        eq(F.period, month),
        eq(F.visibleToEmployee, true),
      ),
    )
    // Un bulletin rectificatif remplace le précédent.
    .orderBy(desc(F.createdAt))
    .limit(1);
  const versions = await dbx
    .selectDistinctOn([C.establishmentId], {
      est: C.establishmentId,
      at: C.sentAt,
      values: sql<SentValues | null>`(select x->'values' from jsonb_array_elements(${C.snapshot}) x where x->>'employeeId' = ${me.id} limit 1)`,
    })
    .from(C)
    .where(and(eq(C.organizationId, ctx.organizationId), eq(C.month, month)))
    .orderBy(C.establishmentId, desc(C.version));
  const sent = versions.flatMap((v) => (v.values ? [{ est: v.est, at: v.at, values: v.values }] : []));
  return { fileId: file?.id ?? null, sent };
}

/** Ce que Mes heures affiche ; null s'il n'y a ni bulletin ni envoi ce mois-là. */
export function payslipCard(
  slip: Awaited<ReturnType<typeof myPayslipMonth>>,
  m: Pick<MyMonthHours, "pay" | "unpublished">,
  today: string,
) {
  if (!slip || (!slip.fileId && !slip.sent.length)) return null;
  const values = slip.sent.map((s) => s.values);
  const at = slip.sent.map((s) => s.at).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
  // Comparable seulement quand tout est là : semaines finies et publiées, et chaque restaurant a envoyé sa part.
  const comparable =
    m.pay.to < today && m.unpublished === 0 && m.pay.places.every((p) => slip.sent.some((s) => s.est === p));
  return {
    fileId: slip.fileId,
    sentAt: at,
    lines: sentLines(values),
    moved: comparable && hoursMoved(values, m.pay.minutes) ? m.pay.minutes : null,
  };
}
