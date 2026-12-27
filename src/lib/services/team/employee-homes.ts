/**
 * Restaurant de rattachement d'un salarié à une date donnée. La fiche ne garde que le restaurant actuel ; les mutations sont
 * relues dans le journal (`employee.transfer` : établissement avant, après, date), comme pour le registre du personnel.
 */
import { parAffichage } from "@/lib/cache/par-affichage";
import { and, asc, eq, inArray, or } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { addDays } from "@/lib/team/planning";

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
  dbx: Pick<DB, "select">,
  employeeId?: string,
): Promise<EmployeeTransfer[]> {
  const A = schema.auditLog;
  // Accueil d'Administratif : quatre calculs demandent les mêmes mutations dans une seule page (C05-144).
  const rows = await parAffichage(dbx as DB, ["mutations", organizationId, employeeId ?? ""], async () =>
    dbx
      .select({ entityId: A.entityId, before: A.before, after: A.after })
      .from(A)
      .where(
        and(
          eq(A.organizationId, organizationId),
          eq(A.action, "employee.transfer"),
          employeeId ? eq(A.entityId, employeeId) : undefined,
        ),
      )
      .orderBy(asc(A.chainSeq)),
  );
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

/** Établissements de rattachement successifs du salarié sur une plage de jours, chacun avec sa part de la plage. */
export function homesBetween(
  transfers: readonly EmployeeTransfer[],
  employee: { id: string; establishmentId: string },
  range: { from: string; to: string },
): { establishmentId: string; from: string; to: string }[] {
  const starts = transfers
    .filter((t) => t.employeeId === employee.id && t.date > range.from && t.date <= range.to)
    .map((t) => t.date);
  const days = [...new Set([range.from, ...starts])].sort();
  return days.map((from, i) => ({
    establishmentId: homeOn(transfers, employee, from),
    from,
    to: days[i + 1] ? addDays(days[i + 1]!, -1) : range.to,
  }));
}

/**
 * Fiches rattachées à l'établissement aujourd'hui ou avant une mutation, avec leur restaurant à une date (`homeAt`) : la
 * paie d'un mois passé reste chez le restaurant de l'époque (CA02-13).
 */
export async function establishmentStaff(organizationId: string, establishmentId: string, dbx: DB) {
  const E = schema.employees;
  const transfers = await employeeTransfers(organizationId, dbx);
  const left = [...new Set(transfers.filter((t) => t.from === establishmentId).map((t) => t.employeeId))];
  const employees = await dbx
    .select()
    .from(E)
    .where(
      and(
        eq(E.organizationId, organizationId),
        or(eq(E.establishmentId, establishmentId), left.length ? inArray(E.id, left) : undefined),
      ),
    );
  return {
    employees,
    homeAt: (employee: { id: string; establishmentId: string }, date: string) => homeOn(transfers, employee, date),
  };
}
