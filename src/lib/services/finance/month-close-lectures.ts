/** Fin de mois : tout ce qui est lu pour un restaurant et un mois. Les montants ne sont lus qu'avec `sensitive`. */

import { and, asc, eq, gte, inArray, isNull, lte, or } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { monthBounds } from "@/lib/team/month-close";
import { establishmentStaff } from "@/lib/services/team/employee-homes";
import { payrollMonth } from "@/lib/services/team/payroll";
import { monthDeductions } from "@/lib/services/team/payroll-deductions";
import { transportForPayroll } from "@/lib/services/team/transport";
import { todayParis } from "@/lib/web/scope";

export async function readMonth(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  sensitive: boolean,
  dbx: DB,
) {
  const { first, last } = monthBounds(month);
  const p = await payrollMonth(ctx, establishmentId, month, dbx);
  const E = schema.employees,
    K = schema.employeeContracts;
  // Personnel de ce restaurant à la fin du mois : après une mutation, le transport d'un mois passé reste chez l'ancien (CA02-13).
  const { employees, homeAt } = await establishmentStaff(ctx.organizationId, establishmentId, dbx);
  const staff = employees.filter((e) => homeAt(e, last) === establishmentId);
  // Montants du mois rattachés à cet établissement : acomptes et saisies acceptés, primes datées du mois.
  const B = schema.payrollBonuses;
  const [ded, bonuses] = sensitive
    ? await Promise.all([
        monthDeductions(ctx, [establishmentId], month, dbx),
        dbx
          .select()
          .from(B)
          .where(
            and(
              eq(B.organizationId, ctx.organizationId),
              eq(B.establishmentId, establishmentId),
              gte(B.date, first),
              lte(B.date, last),
            ),
          )
          // Même ordre à chaque lecture : sinon une prime modifiée changeait la liste et le mois paraissait corrigé (C12-185).
          .orderBy(asc(B.date), asc(B.createdAt), asc(B.id)),
      ])
    : [new Map<string, { acompte: bigint; saisie: bigint }>(), []];
  // Un salarié muté depuis, sans heure ici ce mois-là, garde sa prime ou son acompte dans cet export (C02-054) : ces
  // montants ne sont lus que par l'établissement où ils sont rattachés, ils disparaissaient de la paie.
  const known = new Set([...staff.map((e) => e.id), ...p.rows.map((r) => r.employee.id)]);
  const movedIds = [...new Set([...ded.keys(), ...bonuses.map((b) => b.employeeId)])].filter((id) => !known.has(id));
  const moved = movedIds.length
    ? await dbx
        .select()
        .from(E)
        .where(and(eq(E.organizationId, ctx.organizationId), inArray(E.id, movedIds)))
    : [];
  const ids = [...known, ...moved.map((e) => e.id)];
  const contracts = ids.length
    ? await dbx
        .select()
        .from(K)
        .where(and(eq(K.organizationId, ctx.organizationId), inArray(K.employeeId, ids)))
        .orderBy(asc(K.startDate))
    : [];
  const byEmp = (id: string) => contracts.filter((c) => c.employeeId === id);

  const T = schema.employeeTransportAllowances,
    H = schema.employeeHealthCoverages;
  const [transports, health] =
    sensitive && ids.length
      ? await Promise.all([
          dbx
            .select()
            .from(T)
            .where(
              and(
                eq(T.organizationId, ctx.organizationId),
                inArray(T.employeeId, ids),
                lte(T.startDate, last),
                or(isNull(T.endDate), gte(T.endDate, first)),
              ),
            )
            .orderBy(asc(T.startDate), asc(T.createdAt), asc(T.id)),
          dbx
            .select()
            .from(H)
            .where(
              and(
                eq(H.organizationId, ctx.organizationId),
                inArray(H.employeeId, ids),
                lte(H.startDate, last),
                or(isNull(H.endDate), gte(H.endDate, first)),
              ),
            )
            .orderBy(asc(H.startDate), asc(H.createdAt), asc(H.id)),
        ])
      : [[], []];

  // Navigo et transports (audit RH 20/12) : montant calculé à partir des seuls titres vérifiés, rattaché à l'établissement
  // du salarié (un seul remboursement s'il travaille ailleurs).
  // Seulement pendant son contrat : un Navigo annuel continuait d'être remboursé après le départ (C02-100). Une fiche sans aucun
  // contrat saisi garde son titre : le contrôle « sans contrat » la signale déjà.
  const paidIds = new Set(p.rows.map((r) => r.employee.id));
  const inMonth = (id: string) => {
    const own = byEmp(id);
    if (!own.length || own.some((c) => c.startDate <= last && (!c.endDate || c.endDate >= first))) return true;
    // Embauché après la fin du mois, présent ici pour la seule fin de sa première semaine : son titre part le mois
    // suivant (C02-119).
    return paidIds.has(id) && !own.some((c) => c.startDate > last);
  };
  const homeIds = staff.map((e) => e.id).filter(inMonth);
  const passText = sensitive
    ? await transportForPayroll(
        ctx.organizationId,
        homeIds.map((id) => ({
          id,
          weeklyHours:
            byEmp(id)
              .filter((c) => c.startDate <= last && (!c.endDate || c.endDate >= first))
              .at(-1)?.weeklyHours ?? null,
        })),
        month,
        todayParis(),
        dbx,
      )
    : new Map<string, { text: string; status: string }>();
  return { first, last, p, staff, ded, bonuses, moved, ids, contracts, byEmp, transports, health, homeIds, passText };
}
export type MonthData = Awaited<ReturnType<typeof readMonth>>;
