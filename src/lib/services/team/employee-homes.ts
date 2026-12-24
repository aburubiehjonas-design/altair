/**
 * Restaurant de rattachement d'un salarié à une date donnée. La fiche ne garde que le restaurant actuel ; les mutations sont
 * relues dans le journal (`employee.transfer` : établissement avant, après, date), comme pour le registre du personnel.
 */
import { and, asc, eq } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";

export interface EmployeeTransfer {
  employeeId: string;
  from: string;
  to: string;
  /** Premier jour dans le nouvel établissement. */ date: string;
}

/**
 * Mutations de l'organisation (ou d'un seul salarié), dans l'ordre où elles ont été enregistrées. L'appelant a vérifié les
 * droits.
 */
export async function employeeTransfers(
  organizationId: string,
  dbx: DB,
  employeeId?: string,
): Promise<EmployeeTransfer[]> {
  const A = schema.auditLog;
  const rows = await dbx
    .select({ entityId: A.entityId, before: A.before, after: A.after })
    .from(A)
    .where(
      and(
        eq(A.organizationId, organizationId),
        eq(A.action, "employee.transfer"),
        employeeId ? eq(A.entityId, employeeId) : undefined,
      ),
    )
    .orderBy(asc(A.chainSeq));
  return rows.flatMap((m) => {
    const from = (m.before as { establishmentId?: string } | null)?.establishmentId;
    const a = m.after as { establishmentId?: string; date?: string } | null;
    return from && a?.establishmentId && a.date && m.entityId
      ? [{ employeeId: m.entityId, from, to: a.establishmentId, date: a.date }]
      : [];
  });
}

/** Établissement du salarié ce jour-là : celui d'avant la première mutation postérieure, sinon l'actuel. */
export function homeOn(
  transfers: readonly EmployeeTransfer[],
  employee: { id: string; establishmentId: string },
  date: string,
): string {
  const own = transfers.filter((t) => t.employeeId === employee.id).sort((a, b) => a.date.localeCompare(b.date));
  return own.find((t) => t.date > date)?.from ?? employee.establishmentId;
}
